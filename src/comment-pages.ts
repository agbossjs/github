import { parseComment, type GitHubComment } from "./github-comment.js";
import { GitHubApiError } from "./github-api-error.js";

/** Comments one page holds (GitHub's maximum) and how many pages a listing reads: 1000 comments, else the call fails closed. */
export const PAGE_SIZE = 100;
export const MAX_PAGES = 10;

export interface CachedPage {
  readonly etag: string;
  readonly comments: readonly GitHubComment[];
}

/** The comments of one page of GitHub's answer; an item that is no comment of the shape the channel reads is a failure, never skipped. */
export function commentsOfPage(json: unknown): readonly GitHubComment[] {
  if (!Array.isArray(json)) throw new GitHubApiError("GitHub's comment list was not a list", 200);
  return json.map((raw: unknown) => {
    const comment = parseComment(raw);
    if (comment === undefined)
      throw new GitHubApiError("a GitHub comment was not what was expected", 200);
    return comment;
  });
}
