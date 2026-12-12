import { Port } from "@agboss/core";
import type { GitHubIssueRef } from "./issue-ref.js";

/** What `send` and the notices may do: write to GitHub. */
@Port({ effect: "writes-external" })
export abstract class GitHubWritePort {
  /** Posts a comment; its id. */
  abstract createComment(
    issue: GitHubIssueRef,
    body: string,
    signal?: AbortSignal,
  ): Promise<{ readonly id: number }>;

  /** Replaces the body of a comment this app wrote. */
  abstract updateComment(
    issue: GitHubIssueRef,
    commentId: number,
    body: string,
    signal?: AbortSignal,
  ): Promise<void>;
}
