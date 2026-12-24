import type { Clock } from "@agboss/core";
import { minutes, seconds } from "@agboss/core/units";
import type { GitHubComment } from "./github-comment.js";
import type { GitHubReadPort } from "./github-read-port.js";
import { issueKeyOf, type GitHubIssueRef } from "./issue-ref.js";
import { SaidNotes } from "./said-notes.js";

/** GitHub delivers a comment within seconds. One that is older (or newer than now: the clocks differ) may be a redelivery. */
const FRESH_FOR = seconds(10);
/** GitHub lists what changed after a time: a little earlier than the comment was written, not to miss it. */
const MARGIN = minutes(1);

const keyOf = (issue: GitHubIssueRef, commentId: number): string =>
  `${issueKeyOf(issue)} ${String(commentId)}`;

/**
 * Whether a delivered comment still stands. Somebody may send a failed delivery again hours later, and it holds the
 * comment as it was: its writer may have deleted or changed it since, so GitHub is asked for it again.
 */
export class StandingComment {
  /** The comments whose delivery failed here: the next delivery of one is a redelivery for sure. */
  readonly #failed = new SaidNotes();

  constructor(
    private readonly reader: Pick<GitHubReadPort, "listComments">,
    private readonly clock: Pick<Clock, "now">,
  ) {}

  /** Its delivery failed: the next one is looked at, however soon it comes. */
  failed(issue: GitHubIssueRef, commentId: number): void {
    this.#failed.add(keyOf(issue, commentId));
  }

  /** `false`: gone, or not as it was delivered. Throws when GitHub does not say. */
  async holds(issue: GitHubIssueRef, delivered: GitHubComment): Promise<boolean> {
    const writtenAt = new Date(delivered.createdAt).getTime();
    const isFresh = Math.abs(this.clock.now().getTime() - writtenAt) <= FRESH_FOR;
    if (isFresh && !this.#failed.has(keyOf(issue, delivered.id))) return true;
    const since = new Date(writtenAt - MARGIN);
    const { comments } = await this.reader.listComments({ issue, since });
    const found = comments.find((one) => one.id === delivered.id);
    return found?.body === delivered.body && found.updatedAt === found.createdAt;
  }
}
