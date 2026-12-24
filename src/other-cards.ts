import { hasCardLines } from "./card.js";
import { isLostCard } from "./eligibility.js";
import type { GitHubComment } from "./github-comment.js";
import { pauseIdOfCard } from "./marker.js";

/**
 * Whether another request's card stands above the card `cardId`, by the same account, open or closed. Then a comment that names
 * no request answers none: somebody may have written it for the other one, and no record can tell.
 */
export function isBelowAnother(comments: readonly GitHubComment[], cardId: number): boolean {
  const own = comments.find((one) => one.id === cardId);
  if (own === undefined) return true; // deleted since: what stood above it is not known
  const pauseId = pauseIdOfCard(own.body);
  return comments.some(
    (one) => one.login === own.login && one.id < own.id && isCardOfAnother(one, pauseId),
  );
}

/** A card of another request, or one that somebody edited so that it does not say whose it is; any other comment is none. */
export const isCardOfAnother = (comment: GitHubComment, pauseId: string | undefined): boolean => {
  const named = pauseIdOfCard(comment.body);
  return named === undefined
    ? isLostCard(comment) && hasCardLines(comment.body)
    : named !== pauseId;
};
