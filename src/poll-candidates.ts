import { isTooLong, isUsable, readComment, type GitHubAnswer, type ReadComment } from "./answer.js";
import type { GitHubAnswerRules } from "./answer-rules.js";
import { isClosed } from "./card.js";
import { isByAnswerer, isEdited, isHeard, isLostCard } from "./eligibility.js";
import type { GitHubComment } from "./github-comment.js";
import { pauseIdOfCard } from "./marker.js";

/** A comment a poll may offer as the pause's answer. */
export interface PollCandidate {
  readonly comment: GitHubComment;
  readonly answer: GitHubAnswer;
  /** Its command names the pause; else it is the pause's by its place on the thread alone. */
  readonly isNamed: boolean;
}

/** What a poll finds on the thread. */
export interface PollReading {
  readonly candidates: readonly PollCandidate[];
  /** All that `candidates` are chosen from, in the order of the thread. */
  readonly standing: readonly PollCandidate[];
  /** Somebody's answer is not offered, since they then wrote a comment that cannot be taken, and nothing usable after it. */
  readonly isAnswerTakenBack: boolean;
  /** The body of the pause's card, when found on the thread. */
  readonly cardBody: string;
}

/**
 * The comments after a pause's card that answer it, in the order they are offered. A comment belongs to the pause
 * of the nearest card above it written by the card's own author (another card of ours starts the next pause's
 * thread), unless a command names its pause (`/approve <id>`) and is nobody's when it quotes another card. Whoever else wrote is read only if the rules hear
 * them. Commands come first, oldest first; a free-text reply, if any, only as the newest of them — so a long
 * conversation costs the interpreter one reading per poll, not one per comment. A comment the core refused
 * (`refused`, the pause's `refusedCandidateIds`, #1569) is not a candidate: it is dropped before the newest reply is
 * picked, so a refused reply never hides an older one by another author that may be answered; but it still supersedes
 * what its own author said before it: that person's earlier comments are not offered (a replaced answer is not applied).
 * So does a comment that cannot be taken (something stands below the answer, it is in a code block, too long or edited): it
 * may correct what its author said before, and any doubt means that nothing is offered.
 */
export function readingOf(
  comments: readonly GitHubComment[],
  card: { readonly id: number; readonly pauseId: string },
  rules: GitHubAnswerRules,
  refused: ReadonlySet<string> = NONE_REFUSED,
): PollReading {
  const own = comments.find((comment) => comment.id === card.id);
  if (own === undefined || pauseIdOfCard(own.body) !== card.pauseId) return NOTHING;
  const found: PollCandidate[] = [];
  const answered = new Set<string>();
  const takenBack = new Set<string>();
  let positional: string | undefined = card.pauseId;
  const ordered = [...comments].sort((a, b) => a.id - b.id);
  for (const comment of ordered.slice(ordered.findIndex((one) => one.id === card.id) + 1)) {
    if (comment.login === own.login) {
      positional = pauseBelow(comment, positional);
      continue;
    }
    if (refused.has(candidateIdOf(comment))) {
      // refused, it still is what this person said last: what they said before is superseded
      dropAuthor(found, comment.login);
      continue;
    }
    const read = readFor(comment, { positional, pauseId: card.pauseId }, rules, own.login);
    if (read === undefined) continue;
    recordRead(found, answered, takenBack, comment, read);
  }
  return {
    candidates: inOfferOrder(found),
    standing: found,
    isAnswerTakenBack: takenBack.size > 0,
    cardBody: own.body,
  };
}

function recordRead(
  found: PollCandidate[],
  answered: Set<string>,
  takenBack: Set<string>,
  comment: GitHubComment,
  read: ReadComment | typeof UNREAD,
): void {
  const picked = read === UNREAD ? undefined : pickedOf(comment, read);
  if (picked !== undefined) {
    found.push(picked);
    answered.add(comment.login);
    takenBack.delete(comment.login);
    return;
  }
  // "amount: 12", then "no wait" with a quote below it: what this person wants is not clear any more
  dropAuthor(found, comment.login);
  if (answered.has(comment.login)) takenBack.add(comment.login);
}

function dropAuthor(found: PollCandidate[], login: string): void {
  for (let i = found.length - 1; i >= 0; i -= 1)
    if (found[i]?.comment.login === login) found.splice(i, 1);
}

const pickedOf = (comment: GitHubComment, read: ReadComment): PollCandidate | undefined =>
  isEdited(comment) || !isUsable(read.answer)
    ? undefined
    : { comment, answer: read.answer, isNamed: read.pauseId !== undefined };

/** `reading` without the comments that name no request: another request may be meant by them. */
export const namedOnly = (reading: PollReading): PollReading => ({
  ...reading,
  candidates: inOfferOrder(reading.standing.filter((one) => one.isNamed)),
});

/** The candidates of `readingOf`. */
export const candidatesOf = (...thread: Parameters<typeof readingOf>): readonly PollCandidate[] =>
  readingOf(...thread).candidates;

const NOTHING: PollReading = {
  candidates: [],
  standing: [],
  isAnswerTakenBack: false,
  cardBody: "",
};

/** The pause that comments below this one of the channel are for; below a card that somebody edited, nobody can say. */
const pauseBelow = (comment: GitHubComment, before: string | undefined): string | undefined =>
  isLostCard(comment) ? undefined : (pauseIdOfCard(comment.body) ?? before);

const NONE_REFUSED: ReadonlySet<string> = new Set();

/**
 * The id the core keeps of a candidate it refused (#1569): the comment's id as text — 1..256 printable ASCII, never
 * the author or the words.
 */
export const candidateIdOf = (comment: GitHubComment): string => String(comment.id);

/** It says nothing now, and may have taken back what its author said before: it was edited, or is too long to be read. */
// Stryker disable next-line StringLiteral: internal sentinel compared only by ===; any string distinct from ReadComment behaves identically
const UNREAD = "unread";

/**
 * Whether a command that names no request stands below a newer card of ours that is closed: it is for that one or for the
 * pause of `card`, and is offered for neither.
 */
export function hasCommandBelowClosed(
  comments: readonly GitHubComment[],
  card: { readonly id: number; readonly pauseId: string },
  rules: GitHubAnswerRules,
): boolean {
  const botLogin = comments.find((one) => one.id === card.id)?.login;
  const newer = comments.filter((one) => one.id > card.id).sort((a, b) => a.id - b.id);
  let isBelowClosed = false;
  for (const comment of newer) {
    const named = comment.login === botLogin ? pauseIdOfCard(comment.body) : undefined;
    if (named !== undefined) isBelowClosed = named !== card.pauseId && isClosed(comment.body);
    else if (isBelowClosed && isBareCommand(comment, rules, botLogin)) return true;
  }
  return false;
}

function isBareCommand(
  comment: GitHubComment,
  rules: GitHubAnswerRules,
  botLogin: string | undefined,
): boolean {
  const read = isHeard(comment, rules) ? readComment(comment, rules, botLogin) : undefined;
  if (read === undefined || read.pauseId !== undefined) return false;
  return read.quoted.length === 0 && read.answer.kind === "decision";
}

/** What `comment` says to the pause `pauseId`, when its author is heard and it is meant for it; `botLogin` wrote the card. */
function readFor(
  comment: GitHubComment,
  { positional, pauseId }: { readonly positional: string | undefined; readonly pauseId: string },
  rules: GitHubAnswerRules,
  botLogin: string,
): ReadComment | typeof UNREAD | undefined {
  if (!isByAnswerer(comment, rules)) return undefined;
  const read = readComment(comment, rules, botLogin);
  if (read === undefined)
    return positional === pauseId && (isEdited(comment) || isTooLong(comment)) ? UNREAD : undefined;
  const isPositional =
    positional === pauseId && read.quoted.every((quotedId) => quotedId === pauseId);
  const isMeant = read.pauseId === undefined ? isPositional : read.pauseId === pauseId;
  return isMeant ? read : undefined;
}

/** Commands, oldest first; then the newest free-text reply, if any. */
function inOfferOrder(found: readonly PollCandidate[]): readonly PollCandidate[] {
  const decisions = found.filter((one) => one.answer.kind === "decision");
  const reply = found.filter((one) => one.answer.kind === "reply").at(-1);
  return reply === undefined ? decisions : [...decisions, reply];
}

/**
 * The one candidate this poll offers: the list in turn, by the poll's number. A comment the core refused is already out
 * of the list (`candidatesOf`'s `refused`), but the core remembers only the newest 64 refusals and a refusal can be
 * lost, so a candidate that stays in the list must not be the only thing ever offered — the next poll offers the next
 * comment, and a refused one can delay the answer, never hide it. Deterministic from stored state, so any instance
 * that claims the poll picks the same.
 */
export function offeredOf(
  candidates: readonly PollCandidate[],
  attempt: number,
): PollCandidate | undefined {
  return candidates[(Math.max(attempt, 1) - 1) % candidates.length];
}
