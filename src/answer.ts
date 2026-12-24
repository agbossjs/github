import type { GitHubAnswerRules, GitHubCommand } from "./answer-rules.js";
import { isOwnComment, isPauseId } from "./marker.js";
import type { GitHubComment } from "./github-comment.js";
import { quotedAsks } from "./quoted-ask.js";
import { splitComment, withoutMention } from "./typed-text.js";

/** A comment whose typed text is longer than this answers nothing: a command is a line, a reply a few sentences. */
export const MAX_COMMENT_LENGTH = 8000;

/** What a comment says to a pause: a decision (a slash command), or a person's free text. */
export type GitHubAnswer =
  | { readonly kind: "decision"; readonly decision: unknown }
  | { readonly kind: "reply"; readonly reply: string };

/** A comment read as an answer, with the pause its command names (`/approve <pauseId> why`). */
export interface ReadComment {
  readonly answer: GitHubAnswer;
  /** The pause the person named; absent: the card nearest above the comment is meant. */
  readonly pauseId?: string;
  /** The asks whose cards the comment quotes: one that is not the nearest card's makes it unclear which is meant. */
  readonly quoted: readonly string[];
}

/** What the typed text says, and the pause its command names. */
type TypedAnswer = Pick<ReadComment, "answer" | "pauseId">;

/** A command opens the typed text (blank lines before it are no matter): `/approve` or `/reject`, then the rest of its line. */
const COMMAND = /^(?:[ \t]*\n)*\/(approve|reject)(?:[ \t]([^\n]*))?(?:\n|$)/u;
/** `/answer <pauseId>`, then the answer in words, to the end of the text. */
const ANSWER = /^\s*\/answer[ \t]+([0-9a-f]{32})\s+(\S[^]*)$/u;

function commandOf(
  body: string,
): { command: GitHubCommand; pauseId: string | undefined } | undefined {
  const found = COMMAND.exec(body);
  if (found === null) return undefined;
  const verb = found[1] === "approve" ? "approve" : "reject";
  const words = (found[2] ?? "").trim().split(/\s+/u);
  const [first] = words;
  // no first word is the text "undefined", which is no pause id
  const pauseId = isPauseId(String(first)) ? first : undefined;
  const note = (pauseId === undefined ? words : words.slice(1)).join(" ");
  return { command: { verb, ...(note === "" ? {} : { note }) }, pauseId };
}

/**
 * What a comment says, or `undefined` when it answers nothing: a comment of the channel itself, or one whose typed text
 * is blank, too long, or free text where replies are not accepted. Only what the person typed is read: quotes, code
 * blocks and the leading mention of the bot (`botLogin`) are left out first. A command's decision is `rules.decide`'s;
 * any other text is a reply as the person wrote it, and so is the text of `/answer <pauseId>`, which is a command and
 * taken where other replies are not.
 */
export function readComment(
  { body }: Pick<GitHubComment, "body">,
  rules: GitHubAnswerRules,
  botLogin?: string,
): ReadComment | undefined {
  if (isOwnComment(body)) return undefined;
  const { typed, quoted } = splitComment(body);
  const text = withoutMention(typed, botLogin);
  if (text.trim() === "" || text.length > MAX_COMMENT_LENGTH) return undefined;
  const read = readTyped(text, rules);
  return read && { ...read, quoted: quotedAsks(quoted) };
}

/** The typed text as a command, or as a reply where replies are accepted. */
function readTyped(text: string, rules: GitHubAnswerRules): TypedAnswer | undefined {
  const read = commandOf(text);
  if (read !== undefined)
    return {
      answer: { kind: "decision", decision: rules.decide(read.command) },
      pauseId: read.pauseId,
    };
  const [, pauseId, reply] = ANSWER.exec(text) ?? [];
  if (reply !== undefined) return { answer: { kind: "reply", reply: reply.trim() }, pauseId };
  return rules.acceptReplies ? { answer: { kind: "reply", reply: text.trim() } } : undefined;
}
