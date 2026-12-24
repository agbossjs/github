import { createHash } from "node:crypto";
import type { RateLimitRepository } from "@agboss/core";
import { days } from "@agboss/core/units";
import { issueKeyOf, type GitHubIssueRef } from "./issue-ref.js";

/** GitHub delivers a comment again for three days; after that no delivery of it comes. */
const REMEMBERED_FOR = days(7);

/**
 * Binds a comment to the one pause it answers, in the store the application's instances share (`RateLimitRepository`): the
 * same comment, delivered again to another instance or after a restart, never answers a second pause. The pause's id is the
 * right to answer it, so a digest of it is kept.
 */
export class CommentBinding {
  constructor(private readonly limits: RateLimitRepository) {}

  /** Whether the comment may answer `pauseId`: `false` once it was bound to another pause. A store that is down throws. */
  async bind(issue: GitHubIssueRef, commentId: number, pauseId: string): Promise<boolean> {
    const comment = `github:comment:${issueKeyOf(issue).toLowerCase()}:${String(commentId)}`;
    const own = `${comment}:${createHash("sha256").update(pauseId).digest("hex").slice(0, 32)}`;
    if (!(await this.#isFree(comment, own))) return false;
    await this.limits.addToWindow(own, 1, REMEMBERED_FOR);
    await this.limits.addToWindow(comment, 1, REMEMBERED_FOR);
    return this.#isFree(comment, own);
  }

  /** Whether every count under `comment` is one of `own`. */
  async #isFree(comment: string, own: string): Promise<boolean> {
    const all = await this.limits.addToWindow(comment, 0, REMEMBERED_FOR);
    // a delivery counts under its own key first and reads it last: two for one pause never take each other for another's
    const mine = await this.limits.addToWindow(own, 0, REMEMBERED_FOR);
    // a count the store does not tell is NaN here, and NaN is below nothing: the comment is not free
    return Number(all) <= Number(mine);
  }
}
