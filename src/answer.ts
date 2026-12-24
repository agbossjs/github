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

/**
 * An answer that cannot be taken, for its writer is unclear or was not read: `more-below`, something stands beside the
 * command or below the words, and may take them back; `only-code`, all there is stands in a code block.
 */
export interface UnusableAnswer {
  readonly kind: "more-below" | "only-code";
}

/** Whether the comment says one thing, which the core may be given. */
export const isUsable = (answer: GitHubAnswer | UnusableAnswer): answer is GitHubAnswer =>
  answer.kind === "decision" || answer.kind === "reply";

/** A comment read as an answer, with the pause its command names (`/approve <pauseId> why`). */
export interface ReadComment {
  readonly answer: GitHubAnswer | UnusableAnswer;
  /** The pause the person named; absent: the card nearest above the comment is meant. */
  readonly pauseId?: string;
  /** The asks the comment quotes, or names where it chooses none: one that is not the nearest card's makes it unclear which is meant. */
  readonly quoted: readonly string[];
  /** It opens with a command, so it is meant for a request. */
  readonly isCommand: boolean;
}

/** A command opens the typed text (blank lines before it are no matter): `/approve` or `/reject`, then what follows it. */
const COMMAND = /^(?:[ \t]*\n)*\/(approve|reject)(?!\S)([^]*)/u;
/** `/answer <pauseId>`, then the answer in words, to the end of the text. */
const ANSWER = /^\s*\/answer[ \t]+([0-9a-f]{32})\s+(\S[^]*)/u;
/** The same with no words of its own. */
const BARE_ANSWER = /^\s*\/answer[ \t]+([0-9a-f]{32})\s*$/u;
/** What a command does not have after its verb: another line, or another command. */
const MORE = new RegExp("[\\n\\r\\v\\f\\u2028\\u2029]|(?<!\\S)/(?:approve|reject)\\b");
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
  const match = COMMAND.exec(text);
  if (match === null) return undefined;
  // Stryker disable next-line StringLiteral: COMMAND's group 1 always matches when COMMAND matches
  const [, verb = ""] = match;
  // Stryker disable next-line StringLiteral: COMMAND's group 2 ([^]*) always matches when COMMAND matches
  const [, , after = ""] = match;
  const words = after.trim().split(/\s+/u);
  // Stryker disable next-line StringLiteral: split() always returns at least one element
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

/** Whether a person typed more than is read: it answers nothing, and what it says is not known. */
export const isTooLong = ({ body }: Pick<GitHubComment, "body">): boolean =>
  splitComment(body).typed.length > MAX_COMMENT_LENGTH;

/**
 * What a comment says, or `undefined` when it answers nothing: a comment of the channel itself, or one whose typed text
 * is blank, too long, or free text where replies are not accepted. Only what the person typed is read: the quotes and code
 * blocks above it and the leading mention of the bot (`botLogin`) are left out. A command that is the whole text is a
 * decision, `rules.decide`'s; any other text is a reply as the person wrote it, and so is the text of
 * `/answer <pauseId>`; both commands are taken where other replies are not. With anything below it, a command answers
 * nothing ("/approve", then "no wait"), and neither do words with a quote or a code block below them: `more-below`.
 */
export function readComment(
  { body }: Pick<GitHubComment, "body">,
  rules: GitHubAnswerRules,
  botLogin?: string,
): ReadComment | undefined {
  if (isOwnComment(body)) return undefined;
  const { typed, quoted, above, hasCode } = splitComment(body);
  const text = withoutMention(typed, botLogin);
  if (text.length > MAX_COMMENT_LENGTH) return undefined;
  const read = hasCode ? readCodeOnly(text, rules) : undefined;
  const isMixed = withoutMention(above, botLogin).trim() !== "";
  const found = read ?? readTyped(text, rules, isMixed);
  return found && { ...found, quoted: [...quotedAsks(quoted), ...found.quoted] };
}

/** A comment that has nothing but a code block, or a code block for the request it names. */
function readCodeOnly(text: string, rules: GitHubAnswerRules): ReadComment | undefined {
  const answer = { kind: "only-code" } as const;
  const match = BARE_ANSWER.exec(text);
  if (match !== null) return { answer, pauseId: match[1], quoted: [], isCommand: true };
  return text.trim() === "" && rules.acceptReplies
    ? { answer, quoted: [], isCommand: false }
    : undefined;
}

/** The typed text as a command, or as a reply where replies are accepted; `isMixed`: something cited stands below it. */
function readTyped(
  text: string,
  rules: GitHubAnswerRules,
  isMixed: boolean,
): ReadComment | undefined {
  const more = { kind: "more-below" } as const;
  const reply = (words: string) => (isMixed ? more : ({ kind: "reply", reply: words } as const));
  const read = commandOf(text);
  if (read !== undefined) {
    const { command, pauseId, named } = read;
    return {
      answer:
        command === undefined || isMixed
          ? more
          : { kind: "decision", decision: rules.decide(command) },
      ...(pauseId === undefined ? {} : { pauseId }),
      quoted: named,
      isCommand: true,
    };
  }
  const match = ANSWER.exec(text);
  if (match !== null) {
    // Stryker disable next-line StringLiteral: ANSWER's group 2 (\S[^]*) always matches when ANSWER matches
    const [, pauseId, words = ""] = match;
    return { answer: reply(words.trim()), pauseId, quoted: [], isCommand: true };
  }
  if (text.trim() === "" || !rules.acceptReplies) return undefined;
  return { answer: reply(text.trim()), quoted: [], isCommand: false };
}
