import {
  reportChannelInbound,
  type ChannelInboundOutcome,
  type Clock,
  type W3CTraceContext,
} from "@agboss/core";
import { UNCONFIRMED } from "./answer-refusal.js";
import { headerOf, type Headers } from "./request-headers.js";

/** What the webhook answered a delivery: the status GitHub gets and a word for the log. */
interface Answered {
  readonly status: number;
  readonly result: string;
}

/** The words of a delivery that repeats what is done: its id was seen before, or its pause is already answered. */
const DUPLICATE = new Set(["replayed", "already-answered"]);
/** The words of a delivery whose signature, sender or person is refused. */
const UNAUTHORIZED = new Set(["unsigned", "sender-mismatch", "refused", "unchecked"]);

/**
 * What became of a delivery, in the core's words for the inbound metric (#1612): the signature or the sender refused
 * (`unauthorized`), a replayed delivery or a pause already answered (`duplicate`), an answer recorded (`accepted`), the webhook's own error
 * or an answer nobody could confirm (`failed`); everything else — a ping, an event or a comment that answers nothing, a pause that is gone or was closed otherwise — is `ignored`.
 */
export function inboundOutcomeOf({ status, result }: Answered): ChannelInboundOutcome {
  if (status >= 500 || result === UNCONFIRMED) return "failed";
  if (result === "recorded") return "accepted";
  if (DUPLICATE.has(result)) return "duplicate";
  if (UNAUTHORIZED.has(result)) return "unauthorized";
  return "ignored";
}

/**
 * Tells the application's meter of one inbound delivery, once (#1612): the channel's name, the transport, the outcome
 * and the seconds it took on the application's clock — never a payload, a delivery id or a person. Never throws.
 */
export function reportInbound(
  app: object,
  clock: Clock,
  channel: string,
  startedAt: number,
  answered: Answered,
): void {
  reportChannelInbound(app, {
    channel,
    transport: "webhook",
    outcome: inboundOutcomeOf(answered),
    durationSeconds: Math.max(0, clock.monotonicNow() - startedAt) / 1000,
  });
}

/**
 * The W3C trace context the delivery arrived with (#1611): GitHub sends none itself, but a proxy or a collector in front
 * of the webhook may, and the resume then continues that trace. Passed as it came — the core validates it and ignores
 * one that is not valid; never stored with the execution.
 */
export function traceContextOf(headers: Headers): W3CTraceContext | undefined {
  const traceparent = headerOf(headers, "traceparent");
  if (traceparent === undefined || traceparent === "") return undefined;
  const tracestate = headerOf(headers, "tracestate");
  return tracestate === undefined || tracestate === ""
    ? { traceparent }
    : { traceparent, tracestate };
}
