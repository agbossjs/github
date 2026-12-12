import { ChannelOutcome, type ChannelPollOutcome, type PauseOutputOf } from "@agboss/core";
import { actorOf } from "./actor.js";
import type { GitHubAnswerRules } from "./answer-rules.js";
import { parseExternalRef } from "./external-ref.js";
import type { GitHubReadPort } from "./github-read-port.js";
import { pauseIdOfCard } from "./marker.js";
import { offeredOf, candidatesOf } from "./poll-candidates.js";

/** What `poll` is asked, as far as the poller reads it. */
export interface PollRequest {
  readonly pauseId: string;
  readonly externalRef?: string;
  readonly askedAt: Date;
  readonly attempt: number;
  readonly signal: AbortSignal;
}

/**
 * One poll of a pause's thread (NAT-free mode): reads the comments since the pause was asked — conditionally, so an
 * unchanged thread is a `304` — and offers the pause the comment that answers it, with the author as the verified actor.
 * It only reads. Nothing is kept between polls: the `externalRef` the core stores is the cursor, and the same thread
 * read by any instance, after any restart, offers the same comment.
 */
export async function pollThread<TTarget>(
  reader: GitHubReadPort,
  ask: PollRequest,
  rules: GitHubAnswerRules,
): Promise<ChannelPollOutcome<TTarget>> {
  const waiting = ChannelOutcome.awaitReply(
    ask.externalRef === undefined ? undefined : { externalRef: ask.externalRef },
  );
  const ref = parseExternalRef(ask.externalRef);
  if (ref === undefined) return waiting;
  const { comments } = await reader.listComments({
    issue: ref.issue,
    since: ask.askedAt,
    signal: ask.signal,
  });
  const card = comments.find((comment) => comment.id === ref.commentId);
  if (card === undefined || pauseIdOfCard(card.body) !== ask.pauseId) return waiting;
  const offered = offeredOf(
    candidatesOf(comments, { id: card.id, pauseId: ask.pauseId }, rules),
    ask.attempt,
  );
  if (offered === undefined) return waiting;
  const actor = actorOf(offered.comment.login);
  const { answer } = offered;
  return answer.kind === "decision"
    ? ChannelOutcome.decided(answer.decision as PauseOutputOf<TTarget>, { actor })
    : ChannelOutcome.replied(answer.reply, { actor });
}
