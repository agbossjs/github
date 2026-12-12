import type { GitHubAnswerRules, GitHubCommand } from "./answer-rules.js";
import { isPauseId } from "./marker.js";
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

const COMMAND = /^\/(approve|reject)(?:[ \t]+(.*))?$/u;

/** The first line that is not blank. */
const firstLineOf = (body: string): string =>
  body.split("\n").find((line) => line.trim() !== "") ?? "";

function commandOf(line: string): { command: GitHubCommand; pauseId?: string } | undefined {
  const found = COMMAND.exec(line.trim());
  if (found === null) return undefined;
  const verb = found[1] === "approve" ? "approve" : "reject";
  const [first = "", ...rest] = (found[2] ?? "").trim().split(/\s+/u);
  const named = isPauseId(first);
  const note = (named ? rest : [first, ...rest]).join(" ").trim();
  return {
    command: { verb, ...(note === "" ? {} : { note }) },
    ...(named ? { pauseId: first } : {}),
  };
}

/**
 * What a comment says, or `undefined` when it answers nothing: too long, blank, or free text where replies are not
 * accepted. A command's decision is `rules.decide`'s; any other text is a reply as the person wrote it.
 */
export function readComment(
  comment: Pick<GitHubComment, "body">,
  rules: GitHubAnswerRules,
): ReadComment | undefined {
  const { body } = comment;
  if (body.length > MAX_COMMENT_LENGTH || body.trim() === "") return undefined;
  const read = commandOf(firstLineOf(body));
  if (read !== undefined)
    return {
      answer: { kind: "decision", decision: rules.decide(read.command) },
      ...(read.pauseId === undefined ? {} : { pauseId: read.pauseId }),
    };
  return rules.acceptReplies ? { answer: { kind: "reply", reply: body.trim() } } : undefined;
}
