/**
 * GitHub answered a call with an error status, or its answer was unusable. The message names the call's kind and the
 * status, never a URL's query, a header, a token or GitHub's body (an error is logged and sent to people; none of that may be in it).
 */
export class GitHubApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** How long GitHub asked to wait (`Retry-After`, or the rate limit's reset), when it did. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "GitHubApiError";
  }
}
