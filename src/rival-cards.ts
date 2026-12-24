import { closedAtOf, hasCardLines, isClosed } from "./card.js";
import { isLostCard } from "./eligibility.js";
import type { GitHubComment } from "./github-comment.js";
import { pauseIdOfCard } from "./marker.js";

/** The newest open request above a comment: its card, and when it was asked (the application's clock). */
export interface AskedCard {
  readonly id: number;
  readonly askedAt: Date;
}

/**
 * Whether a comment that names no request may be meant for another request than `card`: one of the same account whose card is above
 * the comment and that was still open when `card`'s was asked. Somebody may have read that one while `card` was posted.
 */
export function hasRival(
  comments: readonly GitHubComment[],
  card: AskedCard,
  commentId: number,
): boolean {
  const own = comments.find((one) => one.id === card.id);
  if (own === undefined) return false;
  const pauseId = pauseIdOfCard(own.body);
  return comments.some(
    (one) =>
      one.login === own.login &&
      one.id < commentId &&
      one.id !== own.id &&
      isOtherCard(one, pauseId) &&
      !isClosedBefore(one, own, card.askedAt),
  );
}

/** A card of another request, or one that somebody edited so that it does not say whose it is; any other comment of the account is none. */
const isOtherCard = (comment: GitHubComment, pauseId: string | undefined): boolean => {
  const named = pauseIdOfCard(comment.body);
  return named === undefined
    ? isLostCard(comment) && hasCardLines(comment.body)
    : named !== pauseId;
};

/** Whether the request of `card` had closed before `own` was asked; a card that does not say when it closed: before its last edit. */
function isClosedBefore(card: GitHubComment, own: GitHubComment, askedAt: Date): boolean {
  const closedAt = closedAtOf(card.body);
  if (closedAt !== undefined) return closedAt < askedAt.getTime();
  return isClosed(card.body) && Date.parse(card.updatedAt) < Date.parse(own.createdAt);
}
