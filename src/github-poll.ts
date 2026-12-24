import { ChannelOutcome, type ChannelPollOutcome, type PauseOutputOf } from "@agboss/core";
import type { GitHubAnswerRules } from "./answer-rules.js";
import { parseExternalRef } from "./external-ref.js";
import type { GitHubReadPort } from "./github-read-port.js";
import { membershipOf } from "./membership.js";
import { teamsNamedIn } from "./mentions.js";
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
  const waiting = ChannelOutcome.awaitReply({ externalRef: ask.externalRef });
  const ref = parseExternalRef(ask.externalRef);
  if (ref === undefined) return waiting;
  const { comments } = await reader.listComments({
    issue: ref.issue,
    since: ask.askedAt,
    signal: ask.signal,
  });
  const offered = offeredOf(
    candidatesOf(comments, { id: ref.commentId, pauseId: ask.pauseId }, rules),
    ask.attempt,
  );
  if (offered === undefined) return waiting;
  // a poll is not told whom the pause is for: the card says which teams to ask GitHub about
  const card = comments.find((comment) => comment.id === ref.commentId);
  const lookup = { reader, signal: ask.signal };
  const teams = teamsNamedIn(card?.body ?? "");
  const { actor } = await membershipOf(lookup, offered.comment.login, teams);
  const { answer } = offered;
  return answer.kind === "decision"
    ? ChannelOutcome.decided(answer.decision as PauseOutputOf<TTarget>, { actor })
    : ChannelOutcome.replied(answer.reply, { actor });
}
