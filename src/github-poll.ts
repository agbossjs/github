import { ChannelOutcome, type ChannelPollOutcome, type PauseOutputOf } from "@agboss/core";
import type { GitHubAnswerRules } from "./answer-rules.js";
import { parseExternalRef } from "./external-ref.js";
import type { GitHubReadPort } from "./github-read-port.js";
import { membershipOf } from "./membership.js";
import { teamsNamedIn } from "./mentions.js";
import { candidateIdOf, offeredOf, readingOf } from "./poll-candidates.js";

/** What `poll` is asked, as far as the poller reads it. */
export interface PollRequest {
  readonly pauseId: string;
  readonly externalRef?: string;
  readonly askedAt: Date;
  readonly attempt: number;
  /** The candidates of earlier polls the core refused (#1569), oldest first. */
  readonly refusedCandidateIds: readonly string[];
  readonly signal: AbortSignal;
}

/**
 * One poll of a pause's thread (NAT-free mode): reads the comments since the pause was asked — conditionally, so an
 * unchanged thread is a `304` — and offers the pause the comment that answers it, with the author as the verified actor.
 * It only reads. Nothing is kept between polls: the `externalRef` the core stores is the cursor, the candidates the core
 * refused (`refusedCandidateIds`, #1569) are skipped, and the same thread read by any instance, after any restart,
 * offers the same comment. Each outcome names its comment (`candidateId`), so a refusal is remembered. `onTakenBack` hears, at
 * every poll, of an answer that its author's later comment took back: a poll tells no person.
 */
export async function pollThread<TTarget>(
  reader: GitHubReadPort,
  ask: PollRequest,
  rules: GitHubAnswerRules,
  onTakenBack?: () => void,
): Promise<ChannelPollOutcome<TTarget>> {
  const waiting = ChannelOutcome.awaitReply({ externalRef: ask.externalRef });
  const ref = parseExternalRef(ask.externalRef);
  if (ref === undefined) return waiting;
  const { comments } = await reader.listComments({
    issue: ref.issue,
    since: ask.askedAt,
    signal: ask.signal,
  });
  const { candidates, isAnswerTakenBack } = readingOf(
    comments,
    { id: ref.commentId, pauseId: ask.pauseId },
    rules,
    new Set(ask.refusedCandidateIds),
  );
  if (isAnswerTakenBack) onTakenBack?.();
  const offered = offeredOf(candidates, ask.attempt);
  if (offered === undefined) return waiting;
  // a poll is not told whom the pause is for: the card says which teams to ask GitHub about
  const card = comments.find((comment) => comment.id === ref.commentId);
  const lookup = { reader, signal: ask.signal };
  const teams = teamsNamedIn(card?.body ?? "");
  const { actor, isUnchecked } = await membershipOf(lookup, offered.comment.login, teams);
  const { answer } = offered;
  // a refusal of somebody GitHub did not vouch for says nothing yet: with no id the core forgets it, and asks again
  const found = isUnchecked ? { actor } : { actor, candidateId: candidateIdOf(offered.comment) };
  return answer.kind === "decision"
    ? ChannelOutcome.decided(answer.decision as PauseOutputOf<TTarget>, found)
    : ChannelOutcome.replied(answer.reply, found);
}
