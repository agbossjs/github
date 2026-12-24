import { PauseClosedReason } from "@agboss/core";
import {
  channelRefusalOf,
  ChannelRefusalReason,
  type ChannelRefusal,
} from "@agboss/core/channel-transport";
import { fenced } from "./fence.js";

/** What became of an answer, and what the person is told of it (nothing: the card says it). */
export interface Verdict {
  readonly status: number;
  readonly result: string;
  readonly text?: string;
}

/** The refusals no redelivery changes. */
type RefusedForGood = Exclude<ChannelRefusalReason, ChannelRefusalReason.NotPossibleNow>;

/** The word for a person who may not answer. */
export const REFUSED = "refused";

/** The word of each refusal, for the log and the metric. All are acknowledged: a redelivery would change none. */
const RESULT: Readonly<Record<RefusedForGood, string>> = {
  [ChannelRefusalReason.Closed]: "closed",
  [ChannelRefusalReason.UnknownPause]: "closed",
  [ChannelRefusalReason.WrongPerson]: REFUSED,
  [ChannelRefusalReason.InvalidValue]: "not-taken",
  [ChannelRefusalReason.NotUnderstood]: "uninterpretable",
  [ChannelRefusalReason.OnHold]: "on-hold",
  [ChannelRefusalReason.LimitReached]: "limit-reached",
};

/** What the person is told of each refusal the core gives for good. */
const TEXT: Readonly<Record<RefusedForGood, string>> = {
  [ChannelRefusalReason.Closed]: "This request is closed.",
  [ChannelRefusalReason.UnknownPause]: "This request is closed.",
  [ChannelRefusalReason.WrongPerson]: "You may not answer this request.",
  [ChannelRefusalReason.InvalidValue]: "This request does not take that answer.",
  [ChannelRefusalReason.NotUnderstood]: "I could not read that as an answer.",
  [ChannelRefusalReason.OnHold]: "This request is on hold. Please answer again later.",
  [ChannelRefusalReason.LimitReached]:
    "Your answer was not recorded: this run has reached one of its limits.",
};

/** Refused, but GitHub did not say whether the person is of the team the request is for. */
export const UNCHECKED: Verdict = {
  status: 200,
  result: "unchecked",
  text: "I could not check whether you may answer this request, so nothing was recorded. Please comment again.",
};

/** GitHub sends a failed delivery again only when somebody asks it to, so the person is asked to. */
const NOT_RECORDED = "This was not recorded. Please comment again.";
const NOT_NOW =
  "Your answer cannot be taken right now and was not recorded. Please comment again in a few minutes.";

/** What the person is told of an answer that failed: another instance may take it (`mayPass`), or a fault of ours. */
export const lostTextOf = (error: unknown): string =>
  channelRefusalOf(error)?.mayPass === true ? NOT_NOW : NOT_RECORDED;

/** A repeat of an answer that was recorded, or another person's that came later: neither is taken. */
const ANSWERED: Verdict = {
  status: 200,
  result: "already-answered",
  text: "This request was already answered. This comment changed nothing.",
};

function textOf(reason: RefusedForGood, expected: ChannelRefusal["expected"]): string {
  return expected === undefined
    ? TEXT[reason]
    : `${TEXT[reason]} Please write:\n\n${fenced(expected)}`;
}

/**
 * The core's refusal of an answer that no redelivery can mend; `undefined` for a failure that one may (a 500), and for an
 * answer another instance may take: it is never acknowledged.
 */
export function refusalOf(error: unknown): Verdict | undefined {
  const refusal = channelRefusalOf(error);
  if (refusal === undefined || refusal.reason === ChannelRefusalReason.NotPossibleNow)
    return undefined;
  if (refusal.closedAs === PauseClosedReason.Answered) return ANSWERED;
  const { reason, expected } = refusal;
  return { status: 200, result: RESULT[reason], text: textOf(reason, expected) };
}
