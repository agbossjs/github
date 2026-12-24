import type { GitHubExternalRef } from "./external-ref.js";
import type { GitHubComment } from "./github-comment.js";
import type { GitHubReadPort } from "./github-read-port.js";
import type { GitHubWritePort } from "./github-write-port.js";
import type { GitHubIssueRef } from "./issue-ref.js";
import { updatedCard, type CardUpdate } from "./card.js";
import { isCardOfAnother } from "./other-cards.js";
import { hasDelivery, isRememberable, pauseIdOfCard, withDelivery } from "./marker.js";

/**
 * Edits a pause's card once per notice. A notice names its card by the pause's `externalRef` (the comment `send`
 * posted), so any instance finds it and a restart loses nothing; `send` itself finds its own card by its marker (the
 * earliest comment that opens with it: a copy pasted later by anyone never shadows the real one).
 */
export class CardEditor {
  constructor(
    private readonly reader: GitHubReadPort,
    private readonly writer: GitHubWritePort,
  ) {}

  /** The card of `pauseId` on `issue`, when it was posted already, and whether another request has a card there. */
  async look(
    issue: GitHubIssueRef,
    pauseId: string,
  ): Promise<{ readonly own: GitHubComment | undefined; readonly isBelowAnother: boolean }> {
    const { comments } = await this.reader.listComments({ issue });
    return {
      own: comments.find((comment) => pauseIdOfCard(comment.body) === pauseId),
      isBelowAnother: comments.some((comment) => isCardOfAnother(comment, pauseId)),
    };
  }

  /** The card of `pauseId` on `issue`; `undefined` when none was posted (or it was deleted). */
  async find(
    issue: GitHubIssueRef,
    pauseId: string,
    signal?: AbortSignal,
  ): Promise<GitHubComment | undefined> {
    const { comments } = await this.reader.listComments({
      issue,
      ...(signal === undefined ? {} : { signal }),
    });
    return comments.find((comment) => pauseIdOfCard(comment.body) === pauseId);
  }

  /**
   * Applies `update` to the card the pause's `externalRef` names, once per `deliveryId`: a card that remembers the
   * delivery is left alone, and so is a card the update would not change. Nothing is written when the comment is gone
   * or is not this pause's card (a ref is never trusted to point at a comment the channel did not write for it).
   */
  async apply(
    request: { ref: GitHubExternalRef; pauseId: string; deliveryId?: string },
    update: CardUpdate,
    signal?: AbortSignal,
  ): Promise<void> {
    const { ref, pauseId, deliveryId } = request;
    const { comments } = await this.reader.listComments({
      issue: ref.issue,
      ...(signal === undefined ? {} : { signal }),
    });
    const card = comments.find((comment) => comment.id === ref.commentId);
    if (card === undefined || pauseIdOfCard(card.body) !== pauseId) return;
    await this.#write(ref, card, deliveryId, update, signal);
  }

  /** Applies `update` to the earliest card of `pauseId` on `issue` (by its marker): what `send` does for the pause it replaces. */
  async applyFound(
    issue: GitHubIssueRef,
    pauseId: string,
    update: CardUpdate,
    signal?: AbortSignal,
  ): Promise<void> {
    const card = await this.find(issue, pauseId, signal);
    if (card !== undefined)
      await this.#write({ issue, commentId: card.id }, card, undefined, update, signal);
  }

  async #write(
    ref: GitHubExternalRef,
    card: GitHubComment,
    deliveryId: string | undefined,
    update: CardUpdate,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    const isKept = deliveryId !== undefined && isRememberable(deliveryId);
    if (isKept && hasDelivery(card.body, deliveryId)) return;
    const changed = updatedCard(card.body, update);
    const body = isKept ? withDelivery(changed, deliveryId) : changed;
    if (body === card.body) return;
    await this.writer.updateComment(ref.issue, ref.commentId, body, signal);
  }
}
