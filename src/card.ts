import type { PauseAssignment } from "@agboss/core";
import { fenced } from "./fence.js";
import { mentionsOf, PEOPLE } from "./mentions.js";
import { howToAnswer, missingInputLines, missingInputOf } from "./missing-input.js";
import { openingOf, regionIn, regionOf, withRegion } from "./marker.js";

/** What a card is rendered from: the pause's ask, as `send` got it. */
export interface CardAsk extends PauseAssignment {
  readonly pauseId: string;
  /** What it asks, as the core hands it over (sensitive fields masked). */
  readonly input: unknown;
  readonly toolCall?: { readonly tool: string; readonly summary?: string };
  readonly expiresAt?: Date;
}

/** GitHub refuses a comment over 65536 characters; the parts of a card together stay well under, whatever the ask is. */
const MAX_INPUT_LENGTH = 20_000;
const MAX_TOOL_LENGTH = 5_000;
const MAX_SHAPE_LENGTH = 5_000;

/**
 * Text from the pause's own input, made inert: an HTML comment opener is broken by a zero-width space, so nothing in an
 * input (a model's tool arguments) can write a marker the card's own edits would later find first, and so is a line that
 * reads like the card's own id, which a person may quote.
 */
const inert = (text: string): string =>
  text.replaceAll("<!--", "<!\u200b--").replace(/(request)(\s+id\s*:)/giu, "$1\u200b$2");

/** The start of `text` that fits `limit` (never cut inside a character), and how much is left out. */
function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const isSplit = /[\uD800-\uDBFF]/u.test(text.charAt(limit - 1));
  const kept = text.slice(0, isSplit ? limit - 1 : limit);
  return `${kept}\n... (${String(text.length - kept.length)} more characters not shown)`;
}

function inputText(input: unknown): string {
  const missing = missingInputOf(input);
  if (missing !== undefined) return missingInputLines(missing).join("\n");
  // the core hands over JSON data: undefined is the only value with no JSON text
  return input === undefined ? "" : JSON.stringify(input, null, 2);
}

/** The heading of every card: a comment that quotes it is about the ask. */
export const CARD_TITLE = "AGBoss needs an answer";

export const OPEN_STATUS = "Waiting for an answer.";

const INSTRUCTIONS =
  "\n\nReply with `/approve [reason]` or `/reject [reason]`, or answer in your own words. " +
  "With several open requests on this thread, name the one you answer: `/approve <id> [reason]`.\n";

/** How to answer: with a command or in words; a missing input needs a value, so no command answers it. */
function instructionsOf(input: unknown): string {
  const missing = missingInputOf(input);
  if (missing === undefined) return INSTRUCTIONS;
  const { words, shape } = howToAnswer(missing);
  return `\n\n${words}\n\n${fenced(inert(clip(shape, MAX_SHAPE_LENGTH)))}\n`;
}

/** The card AGBoss posts for a pause: its marker, what it asks, who it is for, and how to answer it. */
export function renderCard(ask: CardAsk): string {
  const { toolCall } = ask;
  const summary = toolCall?.summary === undefined ? "" : `\nSummary: ${toolCall.summary}`;
  const tool =
    toolCall === undefined
      ? ""
      : `${clip(`Tool: ${toolCall.tool}${summary}`, MAX_TOOL_LENGTH)}\n\n`;
  const expires = ask.expiresAt === undefined ? "" : `\n\nExpires: ${ask.expiresAt.toISOString()}`;
  return [
    openingOf(ask.pauseId),
    `### ${CARD_TITLE}`,
    "",
    fenced(inert(`${tool}${clip(inputText(ask.input), MAX_INPUT_LENGTH)}`)),
    `${regionOf(PEOPLE, mentionsOf(ask))}${expires}`,
    "",
    `**Status:** ${regionOf("status", OPEN_STATUS)}`,
    `<!-- agboss-state -->open<!-- /agboss-state -->${regionOf(CLOSED_AT, "")}${regionOf("instructions", instructionsOf(ask.input))}`,
    `Request id: \`${ask.pauseId}\``,
    "",
  ].join("\n");
}

export const isClosed = (body: string): boolean =>
  body.includes("<!-- agboss-state -->closed<!-- /agboss-state -->");

/** Whether a body has the hidden lines of a card's state, which no other comment has. */
export const hasCardLines = (body: string): boolean => body.includes("<!-- agboss-state -->");

/** The region that keeps, unseen, when the request closed. */
const CLOSED_AT = "closed-at";
const CLOSING = /^<!-- agboss-at:(\d+) -->$/u;

/** When the request of a card closed, in milliseconds; `undefined`: it is open, or the card does not say. */
export function closedAtOf(body: string): number | undefined {
  const at = CLOSING.exec(regionIn(body, CLOSED_AT))?.[1];
  return at === undefined || !isClosed(body) ? undefined : Number(at);
}

/** What a notice does to a card. */
export interface CardUpdate {
  /** The new status line (plain text; nothing taken from the pause's own input). */
  readonly status: string;
  /** Whether the pause is over: the instructions come off and the card stays closed. */
  readonly isClosing: boolean;
  /** When the pause closed; the first one a card is told stays. */
  readonly closedAt?: Date | undefined;
  /** Whom the pause is for from now on; absent: nothing changed. */
  readonly assignment?: PauseAssignment;
}

/** The card with `update` applied; a closed card takes only a closing update (a late reminder never reopens it). */
export function updatedCard(body: string, update: CardUpdate): string {
  if (isClosed(body) && !update.isClosing) return body;
  const { assignment } = update;
  const forWhom =
    assignment === undefined ? body : withRegion(body, PEOPLE, mentionsOf(assignment));
  const withStatus = withRegion(forWhom, "status", update.status);
  if (!update.isClosing) return withStatus;
  const closed = withRegion(withRegion(withStatus, "state", "closed"), "instructions", "\n");
  if (update.closedAt === undefined || regionIn(body, CLOSED_AT) !== "") return closed;
  return withRegion(closed, CLOSED_AT, `<!-- agboss-at:${String(update.closedAt.getTime())} -->`);
}
