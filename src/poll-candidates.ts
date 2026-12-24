import type { GitHubAnswer } from "./answer.js";
import { readComment } from "./answer.js";
import type { GitHubAnswerRules } from "./answer-rules.js";
import { isLostCard } from "./card-thread.js";
import { isHeard } from "./eligibility.js";
import type { GitHubComment } from "./github-comment.js";
import { pauseIdOfCard } from "./marker.js";

/** A comment a poll may offer as the pause's answer. */
export interface PollCandidate {
  readonly comment: GitHubComment;
  readonly answer: GitHubAnswer;
}

/**
 * The comments after a pause's card that answer it, in the order they are offered. A comment belongs to the pause
 * of the nearest card above it written by the card's own author (another card of ours starts the next pause's
 * thread), unless a command names its pause (`/approve <id>`) and is nobody's when it quotes another card. Whoever else wrote is read only if the rules hear
 * them. Commands come first, oldest first; a free-text reply, if any, only as the newest of them — so a long
 * conversation costs the interpreter one reading per poll, not one per comment.
 */
export function candidatesOf(
  comments: readonly GitHubComment[],
  card: { readonly id: number; readonly pauseId: string },
  rules: GitHubAnswerRules,
): readonly PollCandidate[] {
  const own = comments.find((comment) => comment.id === card.id);
  if (own === undefined || pauseIdOfCard(own.body) !== card.pauseId) return [];
  const found: PollCandidate[] = [];
  let positional: string | undefined = card.pauseId;
  const ordered = [...comments].sort((a, b) => a.id - b.id);
  for (const comment of ordered.slice(ordered.findIndex((one) => one.id === card.id) + 1)) {
    if (comment.login === own.login) {
      // below a card that somebody edited, nobody can say which request a comment is for
      if (isLostCard(comment)) positional = undefined;
      else positional = pauseIdOfCard(comment.body) ?? positional;
      continue;
    }
    const answer = answerOf(comment, { positional, pauseId: card.pauseId }, rules, own.login);
    if (answer !== undefined) found.push({ comment, answer });
  }
  return inOfferOrder(found);
}

/** What `comment` says to the pause `pauseId`, when it is heard and meant for it; `botLogin` wrote the card. */
function answerOf(
  comment: GitHubComment,
  { positional, pauseId }: { readonly positional: string | undefined; readonly pauseId: string },
  rules: GitHubAnswerRules,
  botLogin: string,
): GitHubAnswer | undefined {
  const read = isHeard(comment, rules) ? readComment(comment, rules, botLogin) : undefined;
  if (read === undefined) return undefined;
  const isPositional =
    positional === pauseId && read.quoted.every((quotedId) => quotedId === pauseId);
  const isMeant = read.pauseId === undefined ? isPositional : read.pauseId === pauseId;
  return isMeant ? read.answer : undefined;
}

/** Commands, oldest first; then the newest free-text reply, if any. */
function inOfferOrder(found: readonly PollCandidate[]): readonly PollCandidate[] {
  const decisions = found.filter((one) => one.answer.kind === "decision");
  const reply = found.filter((one) => one.answer.kind === "reply").at(-1);
  return reply === undefined ? decisions : [...decisions, reply];
}

/**
 * The one candidate this poll offers: the list in turn, by the poll's number. A comment the core refuses (a person who
 * may not answer) stays in the list, so it must not be the only thing ever offered — the next poll offers the next
 * comment, and a refused one can delay the answer, never hide it. Deterministic from stored state, so any instance
 * that claims the poll picks the same.
 */
export function offeredOf(
  candidates: readonly PollCandidate[],
  attempt: number,
): PollCandidate | undefined {
  return candidates[(Math.max(attempt, 1) - 1) % candidates.length];
}
