import { Port } from "@agboss/core";
import type { GitHubComment } from "./github-comment.js";
import type { GitHubIssueRef } from "./issue-ref.js";
import type { GitHubTeamRef } from "./team.js";

/** What one listing of an issue's comments asks. */
export interface ListCommentsRequest {
  readonly issue: GitHubIssueRef;
  /** Only comments updated at or after this time (GitHub's `since`). */
  readonly since?: Date;
  readonly signal?: AbortSignal;
}

/** Whether one person is of one team. */
export interface TeamMemberRequest extends GitHubTeamRef {
  readonly login: string;
  readonly signal?: AbortSignal;
}

export interface CommentListing {
  /** The comments, oldest first. */
  readonly comments: readonly GitHubComment[];
  /** Whether GitHub answered `304 Not Modified` to every page: nothing changed since the last listing, and it cost no rate-limit point. */
  readonly isUnchanged: boolean;
}

/**
 * What a channel's `poll` may do: read. `effect: "reads"`, so the core's read-only guard around `poll` lets it through;
 * the port has no way to write.
 */
@Port({ effect: "reads" })
export abstract class GitHubReadPort {
  abstract listComments(request: ListCommentsRequest): Promise<CommentListing>;

  /** Whether GitHub lists the person as an active member of the team now; throws when it does not say (no permission, a limit, a failure). */
  abstract isTeamMember(request: TeamMemberRequest): Promise<boolean>;
}
