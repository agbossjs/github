import type { ChannelAsk, ChannelPollAsk } from "@agboss/core";
import { PauseClosedReason } from "@agboss/core";
import { INPUT, type RefundTask } from "./target.js";

export const PAUSE = "0123456789abcdef0123456789abcdef";
export const OTHER = "fedcba9876543210fedcba9876543210";
export const ASKED_AT = new Date("2026-01-05T09:00:00.000Z");

const OPENED = [{ action: "opened" as const, at: ASKED_AT, target: "refund-external-task" }];

/** What the core hands `send` for a pause of `RefundTask`. */
export const sendAsk = (over: Partial<ChannelAsk<RefundTask>> = {}): ChannelAsk<RefundTask> =>
  ({ pauseId: PAUSE, input: INPUT, trail: OPENED, ...over }) as ChannelAsk<RefundTask>;

/** What the core hands `poll`. */
export const pollAsk = (
  over: Partial<ChannelPollAsk<RefundTask>> & { externalRef: string },
): ChannelPollAsk<RefundTask> =>
  ({
    pauseId: PAUSE,
    input: INPUT,
    askedAt: ASKED_AT,
    attempt: 1,
    signal: new AbortController().signal,
    ...over,
  }) as ChannelPollAsk<RefundTask>;

interface ClosedNotice {
  pauseId: string;
  deliveryId: string;
  input: never;
  reason: PauseClosedReason;
  closedAt: Date;
  actor: { id: string };
}

/** The fields every notice carries. */
export const notice = (
  deliveryId: string,
  pauseId = PAUSE,
): { pauseId: string; deliveryId: string; input: never } => ({
  pauseId,
  deliveryId,
  // the project's generated flow types give a target its input type; here none were generated
  input: INPUT as never,
});

export const closedNotice = (deliveryId: string, pauseId = PAUSE): ClosedNotice => ({
  ...notice(deliveryId, pauseId),
  reason: PauseClosedReason.Answered,
  closedAt: new Date("2026-01-05T09:30:00.000Z"),
  actor: { id: "alice" },
});
