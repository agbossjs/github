import { describe, expect, it } from "vitest";
import { MAX_COMMENT_LENGTH, readComment } from "../src/answer.js";
import { DEFAULT_ANSWER_RULES } from "../src/answer-rules.js";
import { renderCard } from "../src/card.js";
import { closes, fenceOf, splitComment } from "../src/typed-text.js";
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
    ["a fence of the card", "```text\namount: 12\n```\nwhy so much?"],
    ["a longer fence that holds a shorter one", "````\n```\namount: 12\n```\n````\nwhy so much?"],
    ["a fence of tildes", "~~~\namount: 12\n```\n~~~\nwhy so much?"],
    ["a fence inside a quote", "> ```text\n> amount: 12\n\nwhy so much?"],
    ["HTML quotes", "<blockquote>a<blockquote>b</blockquote>amount: 12</blockquote>why so much?"],
    ["HTML code", "<PRE>amount: 12</PRE>\nwhy so much?"],
  ])("%s is left out", (_name, body) => {
    expect(answerOf(body)).toBe("why so much?");
  });

  it.each([
    ["a quote", "/approve\r\n> only if finance agrees"],
    ["a code block", "/approve\r\n```\r\nbut only 50, not 5000\r\n```"],
    ["an empty code block", "/approve\n```\n```"],
    ["an HTML block", "/approve\r\n<pre>no, wait</pre>"],
    ["an HTML block on the same line", "ORD-1<pre>x</pre>7"],
    ["an HTML quote nobody closed", 'why so much?<blockquote cite="x">amount: 12'],
    ["a fence nobody closed", "why so much?\n```\namount: 12"],
    ["an e-mail's quote", "why so much?\r\n\r\nOn Monday bob wrote:\r\n> amount: 12\r\n>\r\n"],
    ["a quote, and more words below that", "> why?\n12\n> really?\nno"],
    ["a quote below a named request", `/answer ${PAUSE} 12\n> not 12`],
    ["a quote below the words after the mention", "@agboss-bot 12\n> not 12"],
  ])("with %s below an answer there is none", (_name, body) => {
    expect(answerOf(body)).toStrictEqual({ kind: "more-below" });
  });

  it.each([
    ["alone", '```json\r\n{"amount": 5}\r\n```', undefined],
    ["below the mention", "@agboss-bot\r\n```\r\namount: 5\r\n```", undefined],
    ["below a quote", "> amount: 12\n\n```\n5\n```", undefined],
    ["in HTML", "<PRE>5</PRE>", undefined],
    ["below the request it names", `/answer ${PAUSE}\n\`\`\`\n5\n\`\`\``, PAUSE],
  ])("a value in a code block is known for one: %s", (_name, body, pauseId) => {
    expect(answerOf(body)).toStrictEqual({ kind: "only-code" });
    expect(read(body)?.pauseId).toBe(pauseId);
  });

  it("an empty code block is nothing, and so is one where replies are not taken, but for a request it names", () => {
    const off = { ...DEFAULT_ANSWER_RULES, acceptReplies: false };
    expect(read("```\n\n```")).toBeUndefined();
    expect(read("~~~\n~~~")).toBeUndefined();
    expect(readComment({ body: "```\n5\n```" }, off)).toBeUndefined();
    expect(readComment({ body: `/answer ${PAUSE}\n~~~\n5\n~~~` }, off)?.answer.kind).toBe(
      "only-code",
    );
  });

  it("a tag spoken of in inline code cuts nothing", () => {
    for (const text of [
      "yes, but drop the `<pre>` part and do NOT send it",
      "``a ` <blockquote>`` and more",
      "`<pre>`",
    ])
      expect(answerOf(text)).toBe(text);
    // a mark that nobody closed on its line is no code
    expect(answerOf("a ` b <pre>x</pre>")).toStrictEqual({ kind: "more-below" });
    expect(answerOf("<pre><blockquote>nested</blockquote></pre>")).toStrictEqual({
      kind: "only-code",
    });
    expect(answerOf("a<pre>unclosed")).toStrictEqual({ kind: "more-below" });
    expect(answerOf("</pre><pre>x</pre>")).toStrictEqual({ kind: "more-below" });
    expect(answerOf("123456789. > quoted\nwhy")).toBe("why");
    expect(answerOf("1234567890. > not quoted")).toBe("1234567890. > not quoted");
    expect(answerOf("-  > amount: 12\nwhy so much?")).toBe("why so much?");
    expect(read("<blockquote>amount: 12</blockquote>")).toBeUndefined();
    expect(read("```\n   \n```")).toBeUndefined();
    expect(splitComment("hello").quoted).toBe("");
    expect(splitComment("a\nb\n> q\nc").above).toBe("a\nb");
    expect(splitComment("<blockquote>a<blockquote>b</blockquote>c</blockquote>x").quoted).toBe(
      "<blockquote>a<blockquote>b</blockquote>c</blockquote>",
    );
    expect(fenceOf("```js")).toBe("```");
    expect(fenceOf("~~~")).toBe("~~~");
    expect(fenceOf("```a`")).toBeUndefined();
    expect(closes("````", "```")).toBe(true);
    expect(closes("  ```  ", "```")).toBe(true);
    expect(closes("``", "```")).toBe(false);
    expect(closes("~~~", "```")).toBe(false);
    expect(splitComment("a\nb").typed).toBe("a\nb");
    expect(answerOf("@agboss-bot-2 ten")).toBe("@agboss-bot-2 ten");
    expect(answerOf("@my2 ten", "my[bot]2")).toBe("@my2 ten");
  });

  it("what is typed stays as it is: marks inside a line, inline code, a stray closing tag", () => {
    for (const text of ["12 > 10", "`12`", "```12```", "a</blockquote>b", "if a\n  then b"])
      expect(answerOf(text)).toBe(text);
  });

  it.each([
    ["the whole card", quoteOf(PAUSE)],
    ["a line", "> amount: 12"],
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
    expect(readComment({ body: "ten" }, DEFAULT_ANSWER_RULES)?.answer).toStrictEqual({
      kind: "reply",
      reply: "ten",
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
