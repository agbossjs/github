/**
 * Where a pause's card lives: one Issue or Pull Request (a pull request is an issue to GitHub's comments API).
 * Owner and repository are checked to GitHub's own name rules before they are put in a URL: whatever a channel's
 * `issueOf` returns, a path never leaves its `/repos/{owner}/{repo}/issues/{number}` shape.
 */
export interface GitHubIssueRef {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/u;
const REPO = /^[A-Za-z0-9._-]{1,100}$/u;

/** The reference as `owner/repo#number`: what an `externalRef` and a log line call the thread. */
export const issueKeyOf = (issue: GitHubIssueRef): string =>
  `${issue.owner}/${issue.repo}#${String(issue.number)}`;

/** Whether `owner` and `repo` are names GitHub could have given (`.` and `..` are no repository). */
export const isRepositoryName = (owner: string, repo: string): boolean =>
  OWNER.test(owner) && REPO.test(repo) && repo !== "." && repo !== "..";

/** The reference itself, or a `TypeError` naming what is wrong (never a value that reached a URL unchecked). */
export function checkedIssueRef(issue: GitHubIssueRef): GitHubIssueRef {
  if (!isRepositoryName(issue.owner, issue.repo))
    throw new TypeError("a GitHub issue reference needs a valid owner and repository name");
  if (!Number.isSafeInteger(issue.number) || issue.number < 1)
    throw new TypeError("a GitHub issue reference needs a positive issue number");
  return { owner: issue.owner, repo: issue.repo, number: issue.number };
}
