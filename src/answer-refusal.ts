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

/** The word of each refusal, for the log and the metric. All are acknowledged: a redelivery would change none. */
const RESULT: Readonly<Record<ChannelRefusalReason, string>> = {
  [ChannelRefusalReason.Closed]: "closed",
  [ChannelRefusalReason.UnknownPause]: "closed",
  [ChannelRefusalReason.WrongPerson]: "refused",
  [ChannelRefusalReason.InvalidValue]: "not-taken",
  [ChannelRefusalReason.NotUnderstood]: "uninterpretable",
  [ChannelRefusalReason.OnHold]: "on-hold",
  [ChannelRefusalReason.LimitReached]: "limit-reached",
};

/** What the person is told of each refusal the core gives for good. */
const TEXT: Readonly<Record<ChannelRefusalReason, string>> = {
  [ChannelRefusalReason.Closed]: "This request is closed.",
  [ChannelRefusalReason.UnknownPause]: "This request is closed.",
  [ChannelRefusalReason.WrongPerson]: "You may not answer this request.",
  [ChannelRefusalReason.InvalidValue]: "This request does not take that answer.",
  [ChannelRefusalReason.NotUnderstood]: "I could not read that as an answer.",
  [ChannelRefusalReason.OnHold]: "This request is on hold. Please answer again later.",
  [ChannelRefusalReason.LimitReached]:
    "Your answer was not recorded: this run has reached one of its limits.",
};

/** A repeat of an answer that was recorded, or another person's that came later: neither is taken. */
const ANSWERED: Verdict = {
  status: 200,
  result: "already-answered",
  text: "This request was already answered. This comment changed nothing.",
};

function textOf({ reason, expected }: ChannelRefusal): string {
  return expected === undefined
    ? TEXT[reason]
    : `${TEXT[reason]} Please write:\n\n${fenced(expected)}`;
}

/** The core's refusal of an answer that no redelivery can mend; `undefined` for a failure that one may (a 500). */
export function refusalOf(error: unknown): Verdict | undefined {
  const refusal = channelRefusalOf(error);
  if (refusal?.closedAs === PauseClosedReason.Answered) return ANSWERED;
  return refusal && { status: 200, result: RESULT[refusal.reason], text: textOf(refusal) };
}
