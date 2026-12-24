import type { GitHubAnswerRules, GitHubCommand } from "./answer-rules.js";
import { isOwnComment, isPauseId } from "./marker.js";
import type { GitHubComment } from "./github-comment.js";

/** A comment longer than this answers nothing: a command is a line, a reply a few sentences. */
export const MAX_COMMENT_LENGTH = 8000;

/** What a comment says to a pause: a decision (a slash command), or a person's free text. */
export type GitHubAnswer =
  | { readonly kind: "decision"; readonly decision: unknown }
  | { readonly kind: "reply"; readonly reply: string };

/** A comment read as an answer, with the pause it names when it names one (`/approve <pauseId> why`). */
export interface ReadComment {
  readonly answer: GitHubAnswer;
  /** The pause the command was addressed to; absent: the card above the comment is meant. */
  readonly pauseId?: string;
}

/** A command opens the comment (blank lines before it are no matter): `/approve` or `/reject`, then the rest of its line. */
const COMMAND = /^(?:[ \t]*\n)*\/(approve|reject)(?:[ \t]([^\n]*))?(?:\n|$)/u;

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
 * What a comment says, or `undefined` when it answers nothing: too long, blank, a comment of the channel itself, or free text where replies are not
 * accepted. A command's decision is `rules.decide`'s; any other text is a reply as the person wrote it.
 */
export function readComment(
  comment: Pick<GitHubComment, "body">,
  rules: GitHubAnswerRules,
): ReadComment | undefined {
  // GitHub's web form ends its lines with CR LF
  const body = comment.body.replaceAll("\r\n", "\n");
  if (body.length > MAX_COMMENT_LENGTH || body.trim() === "" || isOwnComment(body))
    return undefined;
  const read = commandOf(body);
  if (read !== undefined)
    return {
      answer: { kind: "decision", decision: rules.decide(read.command) },
      pauseId: read.pauseId,
    };
  return rules.acceptReplies ? { answer: { kind: "reply", reply: body.trim() } } : undefined;
}
