import type { HoldMissingInputAskDto, HoldMissingInputFieldDto } from "@agboss/core";
import { isRecord } from "./json.js";

/** The keys of the ask of `HoldMissingInputTask`, sorted. */
const ASK_KEYS = "expected,expectedReply,fields,node,workflow";

const areTexts = (value: unknown): boolean =>
  Array.isArray(value) && value.every((one) => typeof one === "string");

function isField(value: unknown): value is HoldMissingInputFieldDto {
  if (!isRecord(value)) return false;
  const names = [value.field, value.slot, value.dtoName, value.description];
  return names.every((one) => typeof one === "string") && areTexts(value.producers);
}

function isAsk(ask: object): ask is HoldMissingInputAskDto {
  if (Object.keys(ask).sort().join() !== ASK_KEYS) return false;
  const { workflow, node, fields, expected, expectedReply } = ask as Record<string, unknown>;
  return (
    typeof workflow === "string" &&
    typeof node === "string" &&
    typeof expectedReply === "string" &&
    areTexts(fields) &&
    Array.isArray(expected) &&
    expected.length > 0 &&
    expected.every(isField)
  );
}

/**
 * The ask of the core's `HoldMissingInputTask` (agbossjs/agboss#1571), known by its exact shape: a `send` is not told
 * its pause's target. It asks for a value, so its card has no Approve / Reject and says how to answer.
 */
export const missingInputOf = (input: unknown): HoldMissingInputAskDto | undefined =>
  isRecord(input) && isAsk(input) ? input : undefined;

/** What the card shows of the ask: where, then one line per missing field — what it means, its shape, its slot, who should have written it. */
export function missingInputLines(ask: HoldMissingInputAskDto): readonly string[] {
  const expected = ask.expected.map(({ field, slot, dtoName, description, producers }) => {
    const from = producers.length === 0 ? "" : `, from ${producers.join(", ")}`;
    return `${field}: ${description} (${dtoName}, slot ${slot}${from})`;
  });
  return [`workflow: ${ask.workflow}`, `node: ${ask.node}`, ...expected];
}

/** What a card that needs a value says of where to write it. */
export const ANSWER_BELOW = "Reply in a comment below with:";

/** How a person answers the ask: with what the core says it reads, a plain value or one JSON object of the missing fields. */
export function howToAnswer(
  { expectedReply }: HoldMissingInputAskDto,
  pauseId: string,
  isBelowAnother: boolean,
): { words: string; shape: string } {
  const command = `/answer ${pauseId}`;
  return isBelowAnother
    ? {
        words: `This is not the first request on this thread, so an answer must name it. ${ANSWER_BELOW}`,
        shape: `${command} ${expectedReply}`,
      }
    : {
        words: `When another request stands below this one, write \`${command} <your answer>\`. ${ANSWER_BELOW}`,
        shape: expectedReply,
      };
}
