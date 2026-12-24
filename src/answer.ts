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
  /** The asks the comment quotes, or names where it chooses none: one that is not the nearest card's makes it unclear which is meant. */
  readonly quoted: readonly string[];
  /** It opens with a command, so it is meant for a request. */
  readonly isCommand: boolean;
}

/** A command opens the typed text (blank lines before it are no matter): `/approve` or `/reject`, then what follows it. */
const COMMAND = /^(?:[ \t]*\n)*\/(approve|reject)(?!\S)([^]*)$/u;
/** `/answer <pauseId>`, then the answer in words, to the end of the text. */
const ANSWER = /^\s*\/answer[ \t]+([0-9a-f]{32})\s+(\S[^]*)$/u;
/** What a command does not have after its verb: another line, or another command. */
const MORE = /[\n\r\v\f\u2028\u2029]|(?<!\S)\/(?:approve|reject)\b/u;
/** What reads like a pause id: with a few characters lost or added, or in capitals (the id of a commit has 40). */
const ID_LIKE = /\b[0-9a-f]{24,39}\b/giu;

/** The typed text read as `/approve` or `/reject`. */
interface TypedCommand {
  /** Absent: more was typed than the command and its reason, and it may take the command back. */
  readonly command?: GitHubCommand;
  readonly pauseId?: string;
  /** The ids among its words: they choose no request, and may say that another is meant. */
  readonly named: readonly string[];
}

function commandOf(text: string): TypedCommand | undefined {
  const [, verb, after = ""] = COMMAND.exec(text) ?? [];
  if (verb === undefined) return undefined;
  const words = after.trim().split(/\s+/u);
  const [first = ""] = words;
  const isNamed = isPauseId(first);
  const note = (isNamed ? words.slice(1) : words).join(" ");
  const command: GitHubCommand = {
    verb: verb === "approve" ? "approve" : "reject",
    ...(note === "" ? {} : { note }),
  };
  return {
    ...(MORE.test(after.trimEnd()) ? {} : { command }),
    ...(isNamed ? { pauseId: first } : {}),
    named: [...note.matchAll(ID_LIKE)].map((found) => found[0].toLowerCase()),
  };
}

/**
 * What a comment says, or `undefined` when it answers nothing: a comment of the channel itself, or one whose typed text
 * is blank, too long, or free text where replies are not accepted. Only what the person typed is read: quotes, code
 * blocks and the leading mention of the bot (`botLogin`) are left out first. A command that is the whole text is a decision,
 * `rules.decide`'s. One with more text after its line ("/approve", then "no wait") is never one: the core gets all of it, in
 * words. Any other text is a reply as the person wrote it, and so is the text of `/answer <pauseId>`; both commands are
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
  return read && { ...read, quoted: [...quotedAsks(quoted), ...read.quoted] };
}

/** The typed text as a command, or as a reply where replies are accepted. */
function readTyped(text: string, rules: GitHubAnswerRules): ReadComment | undefined {
  const words = { kind: "reply", reply: text.trim() } as const;
  const read = commandOf(text);
  if (read !== undefined) {
    const { command, pauseId, named } = read;
    return {
      answer: command === undefined ? words : { kind: "decision", decision: rules.decide(command) },
      ...(pauseId === undefined ? {} : { pauseId }),
      quoted: named,
      isCommand: true,
    };
  }
  const [, pauseId, reply] = ANSWER.exec(text) ?? [];
  if (pauseId !== undefined && reply !== undefined)
    return {
      answer: { kind: "reply", reply: reply.trim() },
      pauseId,
      quoted: [],
      isCommand: true,
    };
  return rules.acceptReplies ? { answer: words, quoted: [], isCommand: false } : undefined;
}

/** Whether these words open with a command that more text follows: the person may be told how a command is written. */
export const isMixedCommand = (answer: GitHubAnswer): boolean =>
  answer.kind === "reply" && COMMAND.test(answer.reply);
