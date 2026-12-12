import type { GitHubComment } from "./github-comment.js";
import type { GitHubReadPort } from "./github-read-port.js";
import type { GitHubWritePort } from "./github-write-port.js";
import type { GitHubIssueRef } from "./issue-ref.js";
import { updatedCard, type CardUpdate } from "./card.js";
import { hasDelivery, isRememberable, pauseIdOfCard, withDelivery } from "./marker.js";

/**
 * Finds a pause's card on its thread and edits it once per notice. The card is found by its marker (the earliest
 * comment that opens with it: a copy pasted later by anyone never shadows the real one), so no instance needs to
 * remember where a card is, and a restart loses nothing.
 */
export class CardEditor {
  constructor(
    private readonly reader: GitHubReadPort,
    private readonly writer: GitHubWritePort,
  ) {}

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
   * Applies `update` to the card, once per `deliveryId`: a card that remembers the delivery is left alone, and so is
   * a card the update would not change. Nothing is written for a pause with no card.
   */
  async apply(
    request: { issue: GitHubIssueRef; pauseId: string; deliveryId?: string },
    update: CardUpdate,
    signal?: AbortSignal,
  ): Promise<void> {
    const { issue, pauseId, deliveryId } = request;
    const card = await this.find(issue, pauseId, signal);
    if (card === undefined) return;
    const isKept = deliveryId !== undefined && isRememberable(deliveryId);
    if (isKept && hasDelivery(card.body, deliveryId)) return;
    const changed = updatedCard(card.body, update);
    const body = isKept ? withDelivery(changed, deliveryId) : changed;
    if (body === card.body) return;
    await this.writer.updateComment(issue, card.id, body, signal);
  }
}
