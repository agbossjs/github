import { isRepositoryName, type GitHubIssueRef } from "./issue-ref.js";
import { parseComment, type GitHubComment } from "./github-comment.js";

/** The one event the channel reads: a comment written on an Issue or a Pull Request. */
export interface IssueCommentEvent {
  readonly action: string;
  readonly issue: GitHubIssueRef;
  readonly comment: GitHubComment;
  /** Who acted, from the payload's own `sender` (never the comment's or the repository's fields). */
  readonly sender: { readonly login: string; readonly type: string };
}

type Json = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The thread a payload names: its repository (name and owner) and issue number; `undefined` when any is not what GitHub sends. */
function issueOf(payload: Json): GitHubIssueRef | undefined {
  const { issue, repository } = payload;
  if (!isRecord(issue) || !isRecord(repository)) return undefined;
  const { number } = issue;
  const { name, owner } = repository;
  const login = isRecord(owner) ? owner.login : undefined;
  if (typeof name !== "string" || typeof login !== "string" || !isRepositoryName(login, name))
    return undefined;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1) return undefined;
  return { owner: login, repo: name, number };
}

/** The `issue_comment` event of a payload; `undefined` when it is not shaped as GitHub shapes it (the webhook answers 400). */
export function parseIssueCommentEvent(payload: unknown): IssueCommentEvent | undefined {
  if (!isRecord(payload) || typeof payload.action !== "string") return undefined;
  const issue = issueOf(payload);
  const comment = parseComment(payload.comment);
  const { sender } = payload;
  const login = isRecord(sender) ? sender.login : undefined;
  const type = isRecord(sender) ? sender.type : undefined;
  if (issue === undefined || comment === undefined) return undefined;
  if (typeof login !== "string" || login === "" || typeof type !== "string") return undefined;
  return { action: payload.action, issue, comment, sender: { login, type } };
}
