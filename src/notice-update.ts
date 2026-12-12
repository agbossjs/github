import type { CardUpdate } from "./card.js";

/** The few fields of a pause's notices the card reads: each notice type is a subset of this. */
interface NoticeFacts {
  readonly reason?: unknown;
  readonly actor?: { readonly id: string };
  readonly expiresAt?: Date;
  readonly assignees?: readonly string[];
}

const when = (at: Date | undefined): string =>
  at === undefined ? "no deadline" : `due ${at.toISOString()}`;

/** A name reduced to the characters of a login or a team slug, so it can never open markup or mention anyone. */
const plain = (text: string): string => text.replace(/[^A-Za-z0-9._[\]/-]/gu, "");

/** Who answered, in code: the card never @-mentions the person who answered. */
const byOf = (actor: NoticeFacts["actor"]): string =>
  actor === undefined ? "" : ` by \`${plain(actor.id)}\``;

export const closedUpdate = (event: NoticeFacts): CardUpdate => ({
  status: `Closed (${String(event.reason)})${byOf(event.actor)}.`,
  isClosing: true,
});

export const timeoutUpdate = (event: NoticeFacts): CardUpdate => ({
  status: `Waiting for an answer, ${when(event.expiresAt)}.`,
  isClosing: false,
});

export const expiringUpdate = (event: NoticeFacts): CardUpdate => ({
  status: `Waiting for an answer, expires ${when(event.expiresAt).replace("due ", "")}.`,
  isClosing: false,
});

export const reassignedUpdate = (event: NoticeFacts): CardUpdate => ({
  status: `Reassigned${event.assignees === undefined ? "" : ` to ${event.assignees.map((one) => `\`${plain(one)}\``).join(", ")}`}. Waiting for an answer.`,
  isClosing: false,
});

export const notTakenUpdate = (event: NoticeFacts): CardUpdate => ({
  status: `Answered${byOf(event.actor)}, but the run ended first (${String(event.reason)}): the answer was not applied.`,
  isClosing: true,
});

export const joinFailedUpdate = (): CardUpdate => ({
  status: "Answered; the parallel step it belongs to did not collect all its answers.",
  isClosing: true,
});

export const replacedUpdate = (): CardUpdate => ({
  status: "Replaced by a newer request on this thread.",
  isClosing: true,
});
