import { GitHubApiError } from "./github-api-error.js";
import type { GitHubReadPort } from "./github-read-port.js";
import type { GitHubIssueRef } from "./issue-ref.js";
import { pauseIdOfCard } from "./marker.js";

/** A card as the thread shows it: where it is, and the pause its first line names. */
export interface ShownCard {
  readonly commentId: number;
  readonly pauseId: string;
}

/** The thread cannot be read whole, so its nearest card is not known. */
export const UNREADABLE = "unreadable";

/**
 * The nearest card above a comment on its thread, whatever became of its pause; `undefined`: there is none. The thread is
 * where a person sees which request their words are for: the application alone knows only of the open ones, and would give a
 * comment that was meant for a closed request to an older one. What a comment says of itself proves nothing: the caller
 * compares the card with the one the pause recorded. `since`: only what was written from then on is read.
 */
export async function nearestCard(
  reader: Pick<GitHubReadPort, "listComments">,
  { issue, commentId }: { readonly issue: GitHubIssueRef; readonly commentId: number },
  since: Date | undefined,
): Promise<ShownCard | typeof UNREADABLE | undefined> {
  const above = await commentsAbove(reader, issue, commentId, since);
  if (above === UNREADABLE) return UNREADABLE;
  return above.reduce<ShownCard | undefined>((nearest, { id, body }) => {
    const pauseId = pauseIdOfCard(body);
    if (pauseId === undefined || id < (nearest?.commentId ?? 0)) return nearest;
    return { commentId: id, pauseId };
  }, undefined);
}

async function commentsAbove(
  reader: Pick<GitHubReadPort, "listComments">,
  issue: GitHubIssueRef,
  commentId: number,
  since: Date | undefined,
) {
  try {
    const { comments } = await reader.listComments({
      issue,
      ...(since === undefined ? {} : { since }),
    });
    return comments.filter((one) => one.id < commentId);
  } catch (error) {
    // GitHub answered, and what it answered cannot be read (too many comments): asking again changes nothing
    if (error instanceof GitHubApiError && error.status === 200) return UNREADABLE;
    throw error;
  }
}
