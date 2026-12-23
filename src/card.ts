import { howToAnswer, missingInputLines, missingInputOf } from "./missing-input.js";
import { openingOf, regionOf, withRegion } from "./marker.js";

/** What a card is rendered from: the pause's ask, as `send` got it. */
export interface CardAsk {
  readonly pauseId: string;
  /** What it asks, as the core hands it over (sensitive fields masked). */
  readonly input: unknown;
  readonly toolCall?: { readonly tool: string; readonly summary?: string };
  readonly expiresAt?: Date;
  readonly assignees?: readonly string[];
}

/** GitHub refuses a comment over 65536 characters; the parts of a card together stay well under, whatever the ask is. */
const MAX_INPUT_LENGTH = 20_000;
const MAX_TOOL_LENGTH = 5_000;
const MAX_SHAPE_LENGTH = 5_000;
const MAX_MENTIONS = 50;

const LOGIN =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$|^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/u;

/**
 * Text from the pause's own input, made inert: an HTML comment opener is broken by a zero-width space, so nothing in an
 * input (a model's tool arguments) can write a marker the card's own edits would later find first.
 */
const inert = (text: string): string => text.replaceAll("<!--", "<!\u200b--");

/** A code fence longer than any run of backticks in `text`, so nothing in `text` can close it and become markup. */
function fenced(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/gu)].map((run) => run[0].length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}text\n${text}\n${fence}`;
}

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

/** The mentions the card notifies: only well-formed logins and `org/team` slugs, never a text taken as it came. */
function mentionsOf(assignees: readonly string[] | undefined): string {
  const valid = (assignees ?? []).filter((one) => LOGIN.test(one));
  if (valid.length === 0) return "";
  const left = valid.length - MAX_MENTIONS;
  const more = left > 0 ? ` and ${String(left)} more` : "";
  return `\n\ncc ${valid
    .slice(0, MAX_MENTIONS)
    .map((one) => `@${one}`)
    .join(" ")}${more}`;
}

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
    "### AGBoss needs an answer",
    "",
    fenced(inert(`${tool}${clip(inputText(ask.input), MAX_INPUT_LENGTH)}`)),
    `${mentionsOf(ask.assignees)}${expires}`,
    "",
    `**Status:** ${regionOf("status", OPEN_STATUS)}`,
    `<!-- agboss-state -->open<!-- /agboss-state -->${regionOf("instructions", instructionsOf(ask.input))}`,
    `Request id: \`${ask.pauseId}\``,
    "",
  ].join("\n");
}

export const isClosed = (body: string): boolean =>
  body.includes("<!-- agboss-state -->closed<!-- /agboss-state -->");

/** What a notice does to a card. */
export interface CardUpdate {
  /** The new status line (plain text; nothing taken from the pause's own input). */
  readonly status: string;
  /** Whether the pause is over: the instructions come off and the card stays closed. */
  readonly isClosing: boolean;
}

/** The card with `update` applied; a closed card takes only a closing update (a late reminder never reopens it). */
export function updatedCard(body: string, update: CardUpdate): string {
  if (isClosed(body) && !update.isClosing) return body;
  const withStatus = withRegion(body, "status", update.status);
  if (!update.isClosing) return withStatus;
  return withRegion(withRegion(withStatus, "state", "closed"), "instructions", "\n");
}
