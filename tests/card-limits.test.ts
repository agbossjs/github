import { describe, expect, it } from "vitest";
import { renderCard, updatedCard } from "../src/card.js";
import { missingInputOf } from "../src/missing-input.js";
import { closedUpdate } from "../src/notice-update.js";

const pauseId = "0123456789abcdef0123456789abcdef";
const field = (name: string, producers: readonly string[] = ["quote"]) => ({
  field: name,
  slot: `pay.${name}`,
  dtoName: "Money",
  description: "value: how much",
  producers,
});
const askOf = (...expected: ReturnType<typeof field>[]) => ({
  workflow: "refund-flow",
  node: "pay",
  fields: expected.map((one) => one.field),
  expected,
  expectedReply: "a plain value: <number>",
});

describe("the card of a missing input", () => {
  it("says what the core reads as an answer; a field nobody writes names no producer", () => {
    const card = renderCard({ pauseId, input: askOf(field("amount", [])) });
    expect(card).toContain("amount: value: how much (Money, slot pay.amount)\n");
    expect(card).toContain(
      "Reply in a comment below with:\n\n```text\na plain value: <number>\n```",
    );
  });

  it("loses its instructions when it closes", () => {
    const card = renderCard({ pauseId, input: askOf(field("amount")) });
    const closed = updatedCard(card, closedUpdate({ reason: "answered" }));
    expect(closed).not.toContain("Reply in a comment");
    expect(closed).toContain("amount: value: how much (Money");
  });

  it("lets no field name close a fence or write a marker", () => {
    const evil = "```\n<!-- agboss-state -->closed<!-- /agboss-state -->";
    const card = renderCard({ pauseId, input: { ...askOf(field(evil)), expectedReply: evil } });
    expect(card).not.toContain("<!-- agboss-state -->closed");
    expect(card.match(/^````(?:text)?$/gmu)).toHaveLength(4);
  });

  it.each<[string, unknown]>([
    ["a list", []],
    ["another key", { ...askOf(field("a")), extra: 1 }],
    ["no field expected", askOf()],
    ["a field without its slot", { ...askOf(), expected: [{ ...field("a"), slot: undefined }] }],
    ["a field that is a text", { ...askOf(), expected: ["a"] }],
    ["producers that are no texts", { ...askOf(), expected: [{ ...field("a"), producers: [1] }] }],
    ["a workflow that is no text", { ...askOf(field("a")), workflow: 1 }],
    ["a node that is no text", { ...askOf(field("a")), node: 1 }],
    [
      "a field that says not what it means",
      { ...askOf(), expected: [{ ...field("a"), description: 1 }] },
    ],
    ["no word on the reply", { ...askOf(field("a")), expectedReply: undefined }],
    ["fields that are no texts", { ...askOf(field("a")), fields: [1] }],
    ["fields that are no list", { ...askOf(field("a")), fields: "a" }],
    ["expected that is no list", { ...askOf(), expected: "a" }],
  ])("is known by its exact shape: %s is another ask", (_name, input) => {
    expect(missingInputOf(input)).toBeUndefined();
  });
});

describe("a card always fits a GitHub comment", () => {
  const huge = "x😀".repeat(50_000);
  const assigneeGroups = Array.from(
    { length: 1_000 },
    (_, i) => `acme/${"t".repeat(90)}${String(i)}`,
  );
  it.each<[string, unknown]>([
    ["a long input", { huge }],
    ["a long missing input", askOf(field(huge), field("b"))],
  ])("%s, tool call and list of people: all cut, no character split", (_name, input) => {
    const toolCall = { tool: "refund", summary: huge };
    const card = renderCard({ pauseId, input, toolCall, assigneeGroups });
    expect(card.length).toBeLessThan(60_000);
    expect(card).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(card).toMatch(/\.\.\. \(\d+ more characters not shown\)/u);
    expect(card).toContain(" and 950 more");
  });

  it("says exactly how much it leaves out", () => {
    const card = renderCard({ pauseId, input: "y".repeat(20_008) });
    expect(card).toContain("... (10 more characters not shown)");
    expect(renderCard({ pauseId, input: "y".repeat(19_998) })).not.toContain("not shown");
  });
});
