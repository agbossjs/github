import { GitHubApiError } from "./github-api-error.js";
import type { GitHubComment } from "./github-comment.js";
import type { GitHubReadPort } from "./github-read-port.js";
import type { GitHubIssueRef } from "./issue-ref.js";
import { isOwnComment, pauseIdOfCard } from "./marker.js";

/** Which request is meant cannot be told: nothing is answered. */
export const UNCLEAR = "unclear";

/** Where a comment is on GitHub. */
export interface CommentPlace {
  readonly issue: GitHubIssueRef;
  readonly commentId: number;
}

/** A pause and the comment that is its card, as the application recorded it when the card was sent. */
export interface RecordedCard<P> {
  readonly commentId: number;
  readonly pause: P;
}

/** The recorded card of a pause by its id, open or closed; `undefined`: no such pause, or its card is not on this thread. */
type CardOf<P> = (pauseId: string) => Promise<RecordedCard<P> | undefined>;

/** How many comments that claim to be cards are looked up for one comment; more is a flood. */
const MAX_CLAIMS = 20;

/** Whether a comment was changed after it was written. */
const isEdited = ({ createdAt, updatedAt }: GitHubComment): boolean => createdAt !== updatedAt;

/** Whether a comment of the channel's own account may have been a card that somebody edited: it says nothing of a pause any more. */
export const isLostCard = (comment: GitHubComment): boolean =>
  isEdited(comment) && !isOwnComment(comment.body);

/**
 * The pause of the nearest card above a comment, open or closed; `undefined`: none. The thread is where a person sees which
 * request their words are for: the application alone lists only the open ones, and would give a comment that was meant for
 * a closed request to an older one. Anybody can write a comment that looks like a card, so one is a card only when the
 * pause it names recorded that very comment; what anybody else writes is passed over. `UNCLEAR`: the thread cannot be read
 * whole, the open card is not on it, or a comment of the account that wrote the open card is no card we know.
 */
export async function nearestCard<P>(
  reader: Pick<GitHubReadPort, "listComments">,
  { issue, commentId }: CommentPlace,
  open: (RecordedCard<P> & { readonly since: Date }) | undefined,
  cardOf: CardOf<P>,
): Promise<P | typeof UNCLEAR | undefined> {
  const comments = await commentsOf(reader, issue, open?.since);
  const card = comments?.find((one) => one.id === open?.commentId);
  if (comments === undefined || (open !== undefined && card === undefined)) return UNCLEAR;
  const between = comments
    .filter((one) => one.id > (open?.commentId ?? 0) && one.id < commentId)
    .sort((a, b) => b.id - a.id);
  return (await nearestOf(between, card, cardOf)) ?? open?.pause;
}

/** The pause of the first of `comments` that is a card; `channelCard`: one that the channel's account wrote for sure. */
async function nearestOf<P>(
  comments: readonly GitHubComment[],
  channelCard: GitHubComment | undefined,
  cardOf: CardOf<P>,
): Promise<P | typeof UNCLEAR | undefined> {
  let claims = 0;
  for (const comment of comments) {
    const isChannels = comment.login === channelCard?.login;
    const claimed = pauseIdOfCard(comment.body);
    if (claimed === undefined) {
      if (isChannels && isLostCard(comment)) return UNCLEAR;
      continue;
    }
    claims += 1;
    if (claims > MAX_CLAIMS) return UNCLEAR;
    const recorded = await cardOf(claimed);
    if (recorded?.commentId === comment.id) return recorded.pause;
    if (isChannels) return UNCLEAR;
  }
  return undefined;
}

async function commentsOf(
  reader: Pick<GitHubReadPort, "listComments">,
  issue: GitHubIssueRef,
  since: Date | undefined,
): Promise<readonly GitHubComment[] | undefined> {
  try {
    const request = { issue, ...(since === undefined ? {} : { since }) };
    return (await reader.listComments(request)).comments;
  } catch (error) {
    // GitHub answered, and what it answered cannot be read (too many comments): asking again changes nothing
    if (error instanceof GitHubApiError && error.status === 200) return undefined;
    throw error;
  }
}
