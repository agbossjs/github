import { PauseClosedReason } from "@agboss/core";
import { ChannelRefusalReason, type ChannelRefusal } from "@agboss/core/channel-transport";
import { fenced } from "./fence.js";

/** What became of an answer, and what the person is told of it (nothing: the card says it). */
export interface Verdict {
  readonly status: number;
  readonly result: string;
  readonly text?: string;
}

/** The word for a person who may not answer. */
export const REFUSED = "refused";
/** The word for an answer that failed for as long as it may: nobody knows whether it was recorded. */
export const UNCONFIRMED = "unconfirmed";

/** The word of each refusal, for the log and the metric. All are acknowledged. */
const RESULT: Readonly<Record<ChannelRefusalReason, string>> = {
  [ChannelRefusalReason.Closed]: "closed",
  [ChannelRefusalReason.UnknownPause]: "closed",
  [ChannelRefusalReason.WrongPerson]: REFUSED,
  [ChannelRefusalReason.InvalidValue]: "not-taken",
  [ChannelRefusalReason.NotUnderstood]: "uninterpretable",
  [ChannelRefusalReason.OnHold]: "on-hold",
  [ChannelRefusalReason.LimitReached]: "limit-reached",
  [ChannelRefusalReason.NotPossibleNow]: UNCONFIRMED,
};

/** What the person is told of each refusal of the core. */
const TEXT: Readonly<Record<ChannelRefusalReason, string>> = {
  [ChannelRefusalReason.Closed]: "This request is closed.",
  [ChannelRefusalReason.UnknownPause]: "This request is closed.",
  [ChannelRefusalReason.WrongPerson]: "You may not answer this request.",
  [ChannelRefusalReason.InvalidValue]: "This request does not take that answer.",
  [ChannelRefusalReason.NotUnderstood]: "I could not read that as an answer.",
  [ChannelRefusalReason.OnHold]: "This request is on hold. Please answer again later.",
  [ChannelRefusalReason.LimitReached]:
    "Your answer was not recorded: this run has reached one of its limits.",
  // it may be recorded all the same, so this never says that it was not
  [ChannelRefusalReason.NotPossibleNow]:
    "We could not confirm your answer. Look at the card before you answer again.",
};

/** Refused, but GitHub did not say whether the person is of the team the request is for. */
export const UNCHECKED: Verdict = {
  status: 200,
  result: "unchecked",
  text: "I could not check whether you may answer this request, so nothing was recorded. Please comment again.",
};

/**
 * A repeat of an answer that was recorded, or another person's that came later. It may be the very answer that counts, whose first
 * delivery failed after it was recorded, and anybody may read it: it says neither that this one changed nothing nor who answered.
 */
const ANSWERED: Verdict = {
  status: 200,
  result: "already-answered",
  text: "This request was already answered.",
};

function textOf(reason: ChannelRefusalReason, expected: ChannelRefusal["expected"]): string {
  return expected === undefined
    ? TEXT[reason]
    : `${TEXT[reason]} Please write:\n\n${fenced(expected)}`;
}

/** What the core's refusal means for the delivery and the person; one that `mayPass` is no end yet (`FailedAnswers`). */
export function verdictOf({ reason, closedAs, expected }: ChannelRefusal): Verdict {
  if (closedAs === PauseClosedReason.Answered) return ANSWERED;
  return { status: 200, result: RESULT[reason], text: textOf(reason, expected) };
}
