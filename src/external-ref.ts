import { isRepositoryName, issueKeyOf, type GitHubIssueRef } from "./issue-ref.js";

/**
 * The reference a pause keeps of its card (`externalRef`): `<owner>/<repo>#<issue>:comment:<commentId>`. It is the
 * durable cursor of the NAT-free mode: the poller needs nothing else to find the card and the comments after it, on
 * any instance, after any restart.
 */
export interface GitHubExternalRef {
  readonly issue: GitHubIssueRef;
  readonly commentId: number;
}

/** The pattern is made per call: a module-level constant is a static mutant, which Stryker does not attribute to a test. */
const patternOf = (): RegExp => /^([^/\s#:]+)\/([^/\s#:]+)#(\d{1,12}):comment:(\d{1,15})$/u;

export const externalRefOf = (issue: GitHubIssueRef, commentId: number): string =>
  `${issueKeyOf(issue)}:comment:${String(commentId)}`;

/** What `externalRefOf` made; `undefined` for any other text (a reference of another channel, or none). */
export function parseExternalRef(text: string | undefined): GitHubExternalRef | undefined {
  // no text is "undefined", which is no reference
  const found = patternOf().exec(String(text));
  if (found === null) return undefined;
  const [owner, repo, number, commentId] = found.slice(1) as [string, string, string, string];
  if (!isRepositoryName(owner, repo) || Number(number) < 1) return undefined;
  return { issue: { owner, repo, number: Number(number) }, commentId: Number(commentId) };
}

/** The prefix every reference of a card on `issue` starts with. */
export const refPrefixOf = (issue: GitHubIssueRef): string => `${issueKeyOf(issue)}:comment:`;
