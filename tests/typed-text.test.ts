import { describe, expect, it } from "vitest";
import { MAX_COMMENT_LENGTH, readComment } from "../src/answer.js";
import { DEFAULT_ANSWER_RULES } from "../src/answer-rules.js";
import { renderCard } from "../src/card.js";
import { OTHER, PAUSE } from "./support/asks.js";

const BOT = "agboss-bot[bot]";
const read = (body: string, login: string | undefined = BOT) =>
  readComment({ body }, DEFAULT_ANSWER_RULES, login);
const answerOf = (body: string, login?: string) => {
  const answer = read(body, login)?.answer;
  return answer?.kind === "reply" ? answer.reply : answer;
};
/** A card as GitHub's "Quote reply" writes it: every line marked, Windows line ends, no hidden comment. */
const quoteOf = (pauseId: string, input: unknown = { amount: 12 }) =>
  renderCard({ pauseId, input })
    .replace(/<!--.*?-->/gu, "")
    .trim()
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\r\n");

describe("only what the person typed is an answer", () => {
  it.each([
    ["the whole card", `${quoteOf(PAUSE)}\r\n\r\nwhy so much?`],
    ["one line of it", "> amount: 12\r\n\r\nwhy so much?"],
    ["nested quotes", "> > amount: 12\n>> amount: 13\n> x\n\nwhy so much?"],
    ["a quote inside a list", "- > amount: 12\n1. > amount: 13\n* - > x\n\nwhy so much?"],
    ["a deeply indented quote", "      > amount: 12\nwhy so much?"],
    ["a quote below", "why so much?\n\n> amount: 12"],
    ["an e-mail's quote", "why so much?\r\n\r\n> amount: 12\r\n>\r\n"],
    ["a fence of the card", "```text\namount: 12\n```\nwhy so much?"],
    ["a longer fence that holds a shorter one", "````\n```\namount: 12\n```\n````\nwhy so much?"],
    ["a fence of tildes", "~~~\namount: 12\n```\n~~~\nwhy so much?"],
    ["a fence nobody closed", "why so much?\n```\namount: 12"],
    ["a fence inside a quote", "> ```text\n> amount: 12\n\nwhy so much?"],
    ["HTML quotes", "<blockquote>a<blockquote>b</blockquote>amount: 12</blockquote>why so much?"],
    ["an HTML quote nobody closed", 'why so much?<blockquote cite="x">amount: 12'],
    ["HTML code", "<PRE>amount: 12</PRE>\nwhy so much?"],
  ])("%s is left out", (_name, body) => {
    expect(answerOf(body)).toBe("why so much?");
  });

  it("what is left out never joins the text on both sides into another value", () => {
    expect(answerOf("ORD-1<pre>x</pre>7")).toBe("ORD-1\n7");
    expect(answerOf("do NOT pay <blockquote>x</blockquote>ORD-17")).toBe("do NOT pay \nORD-17");
  });

  it("what is typed stays as it is: marks inside a line, inline code, a stray closing tag", () => {
    for (const text of ["12 > 10", "`12`", "```12```", "a</blockquote>b", "if a\n  then b"])
      expect(answerOf(text)).toBe(text);
  });

  it.each([
    ["the whole card", quoteOf(PAUSE)],
    ["a line", "> amount: 12"],
    ["a fence", "```\namount: 12\n```"],
    ["a fenced command", "```\n/approve\n```"],
    ["a quoted command", "> /approve"],
  ])("a quote alone is no answer: %s", (_name, body) => {
    expect(read(body)).toBeUndefined();
  });

  it("the length that counts is the typed text's: a long card may be quoted", () => {
    const long = quoteOf(PAUSE, { note: "x".repeat(MAX_COMMENT_LENGTH) });
    expect(answerOf(`${long}\n\nwhy so much?`)).toBe("why so much?");
  });
});

describe("the leading mention of the bot", () => {
  it.each([
    "@agboss-bot ten",
    "@AGBoss-Bot: ten",
    "@agboss-bot[bot] ten",
    "@agboss-bot\r\nten",
    "> amount: 12\n\n@agboss-bot, ten",
  ])("is left out of %j", (body) => {
    expect(answerOf(body)).toBe("ten");
  });

  it("before a command leaves the command", () => {
    expect(answerOf("@agboss-bot /approve fine")).toStrictEqual({
      kind: "decision",
      decision: { approved: true, reason: "fine" },
    });
  });

  it("alone is no answer; another's, or one inside the text, stays", () => {
    expect(read("@agboss-bot")).toBeUndefined();
    for (const text of ["@bob ten", "@agboss-bots ten", "@agboss-bot/ops ten", "ask @agboss-bot"])
      expect(answerOf(text)).toBe(text);
    expect(readComment({ body: "@agboss-bot ten" }, DEFAULT_ANSWER_RULES)?.answer).toStrictEqual({
      kind: "reply",
      reply: "@agboss-bot ten",
    });
  });
});

describe("a quoted card never names the ask the words below it are for", () => {
  it("it is reported beside a command and a reply, for whoever knows the nearest card", () => {
    expect(read(`${quoteOf(OTHER)}\r\n\r\n/approve fine`)).toStrictEqual({
      answer: { kind: "decision", decision: { approved: true, reason: "fine" } },
      isCommand: true,
      quoted: [OTHER],
    });
    expect(read(`${quoteOf(OTHER)}\r\n\r\nten`)).toStrictEqual({
      answer: { kind: "reply", reply: "ten" },
      isCommand: false,
      quoted: [OTHER],
    });
  });

  it("only the command names an ask", () => {
    expect(read(`${quoteOf(OTHER)}\n\n/approve ${PAUSE}`)?.pauseId).toBe(PAUSE);
    expect(read(`${quoteOf(OTHER)}\n\n/answer ${PAUSE} ten`)?.pauseId).toBe(PAUSE);
  });

  it("every card quoted is reported, each once", () => {
    const cards = [OTHER, PAUSE, PAUSE].map((one) => quoteOf(one)).join("\n\n");
    expect(read(`${cards}\n\n/approve`)?.quoted).toStrictEqual([OTHER, PAUSE]);
  });
});
