import { describe, expect, it } from "vitest";
import { isTooLong, MAX_COMMENT_LENGTH, readComment } from "../src/answer.js";
import { DEFAULT_ANSWER_RULES, answerRulesOf } from "../src/answer-rules.js";
import { isHeard } from "../src/eligibility.js";
import type { GitHubComment } from "../src/github-comment.js";

const ID = "0123456789abcdef0123456789abcdef";
const read = (body: string, rules = DEFAULT_ANSWER_RULES) => readComment({ body }, rules);

describe("reading a comment", () => {
  it("reads /approve and /reject as the tool approval's decision, with the rest of the line as the reason", () => {
    expect(read("/approve")?.answer).toStrictEqual({
      kind: "decision",
      decision: { approved: true },
    });
    expect(read("/reject too risky")?.answer).toStrictEqual({
      kind: "decision",
      decision: { approved: false, reason: "too risky" },
    });
    expect(read("/approve   looks   good ")?.answer).toStrictEqual({
      kind: "decision",
      decision: { approved: true, reason: "looks good" },
    });
    expect(read("/approve \t looks \t\t good \t")?.answer).toStrictEqual({
      kind: "decision",
      decision: { approved: true, reason: "looks good" },
    });
  });

  it.each(["\n", "\r", "\v", "\f", "\u2028", "\u2029"])(
    "treats separator %j after a command as more-below",
    (separator) => {
      const readResult = read(`/approve${separator}no`);
      expect(readResult?.answer).toStrictEqual({ kind: "more-below" });
      expect(readResult?.isCommand).toBe(true);
    },
  );

  it("does not treat x/approve as a second command or a leading command", () => {
    expect(read("/approve ok x/approve")?.answer).toStrictEqual({
      kind: "decision",
      decision: { approved: true, reason: "ok x/approve" },
    });
    expect(read("x/approve")?.answer).toStrictEqual({ kind: "reply", reply: "x/approve" });
  });

  it("is a command only when the whole text is one: anything after its line may take it back", () => {
    for (const body of [
      "\n\n/approve ok\n/reject no",
      "/approve\nNo wait, do not pay",
      "/approve\r\n\r\nLooks good",
      "/approve or /reject?",
      "/reject\n/approve",
      "/approve\u2028no",
    ]) {
      const { answer, isCommand } = read(body) ?? {};
      expect(answer).toStrictEqual({ kind: "more-below" });
      expect(isCommand).toBe(true);
    }
    expect(read("\n\n/approve ok\n \n")?.answer).toStrictEqual({
      kind: "decision",
      decision: { approved: true, reason: "ok" },
    });
    expect(read("thanks!\n/approve")?.answer).toStrictEqual({
      kind: "reply",
      reply: "thanks!\n/approve",
    });
  });

  it("takes the pause's id after the verb as the pause the command names", () => {
    const named = read(`/approve ${ID} fine`);
    expect(named?.pauseId).toBe(ID);
    expect(named?.answer).toStrictEqual({
      kind: "decision",
      decision: { approved: true, reason: "fine" },
    });
    expect(read(`/reject ${ID}`)?.answer).toStrictEqual({
      kind: "decision",
      decision: { approved: false },
    });
    expect(read("/approve deadbeef")?.pauseId).toBeUndefined();
    expect(read("/approve deadbeef")?.answer).toStrictEqual({
      kind: "decision",
      decision: { approved: true, reason: "deadbeef" },
    });
  });

  it("such a text keeps the pause its command names, and is taken where other replies are not", () => {
    const off = answerRulesOf({ acceptReplies: false });
    expect(read(`/approve ${ID}\nno, wait`, off)).toMatchObject({
      pauseId: ID,
      answer: { kind: "more-below" },
    });
  });

  it("an id that does not choose the request, for its place or its spelling, may say that another is meant", () => {
    expect(read(`/approve the one with ${ID}`)?.quoted).toStrictEqual([ID]);
    expect(read(`/approve ${ID.toUpperCase()}`)?.quoted).toStrictEqual([ID]);
    expect(read(`/approve ${ID.slice(1)}`)?.quoted).toStrictEqual([ID.slice(1)]);
    expect(read(`/approve ${ID}, please`)?.quoted).toStrictEqual([ID]);
    // the id of a commit is a reason
    expect(read(`/approve ${"3f06695a".repeat(5)}`)?.quoted).toStrictEqual([]);
    expect(read(`/approve ${ID} not ${ID}`)).toMatchObject({ pauseId: ID });
  });

  it("is no command when text comes before the verb on its line, or it is indented", () => {
    expect(read("please /approve")?.answer.kind).toBe("reply");
    expect(read("  /approve")?.answer.kind).toBe("reply");
    expect(read("x\n\n/approve")?.answer.kind).toBe("reply");
  });

  it("reads a command after blank lines and with Windows line ends", () => {
    expect(read("\r\n /approve ok\r\nmore")?.answer.kind).toBe("reply");
    expect(read("\r\n/approve ok\r\nmore")?.answer.kind).toBe("more-below");
    expect(read(" \n\t\n/reject  no\r\n")?.answer).toStrictEqual({
      kind: "decision",
      decision: { approved: false, reason: "no" },
    });
    expect(read(`/approve\t${ID}\tgo`)).toMatchObject({ pauseId: ID });
    expect(read(`/approve ${ID}`)?.pauseId).toBe(ID);
    expect(read(`/approve go ${ID}`)?.pauseId).toBeUndefined();
  });

  it.each(["/approved", "/approveX", "/rejecting", "approve", " /nope", "/approve-all"])(
    "reads %j as free text, not a command",
    (body) => {
      expect(read(body)?.answer).toStrictEqual({ kind: "reply", reply: body.trim() });
    },
  );

  it("offers any other text as a reply, trimmed, unless replies are off", () => {
    expect(read("  I think half  ")?.answer).toStrictEqual({
      kind: "reply",
      reply: "I think half",
    });
    const off = answerRulesOf({ acceptReplies: false });
    expect(read("I think half", off)).toBeUndefined();
    expect(read("/approve", off)?.answer.kind).toBe("decision");
  });

  it("reads nothing from a blank or an over-long comment", () => {
    expect(read("")).toBeUndefined();
    expect(read(" \n\t ")).toBeUndefined();
    expect(read("a".repeat(MAX_COMMENT_LENGTH))?.answer.kind).toBe("reply");
    expect(read("a".repeat(MAX_COMMENT_LENGTH + 1))).toBeUndefined();
    expect(isTooLong({ body: "a".repeat(MAX_COMMENT_LENGTH) })).toBe(false);
    expect(isTooLong({ body: "a".repeat(MAX_COMMENT_LENGTH + 1) })).toBe(true);
    expect(read(`/approve ${"a".repeat(MAX_COMMENT_LENGTH)}`)).toBeUndefined();
  });

  it("maps a command with the rules' own decide", () => {
    const rules = answerRulesOf({
      decide: (command) => ({ verdict: command.verb, note: command.note }),
    });
    expect(read("/reject nope", rules)?.answer).toStrictEqual({
      kind: "decision",
      decision: { verdict: "reject", note: "nope" },
    });
  });

  it("enforces anchors and spacing on /answer and bare /answer in code-only replies", () => {
    expect(read(`please /answer ${ID} hi`)).toStrictEqual({
      answer: { kind: "reply", reply: `please /answer ${ID} hi` },
      quoted: [],
      isCommand: false,
    });
    expect(read(`/answer   ${ID} hi`)).toMatchObject({
      pauseId: ID,
      isCommand: true,
      quoted: [],
      answer: { kind: "reply", reply: "hi" },
    });
    expect(read(`/answer ${ID}\n\nhi`)).toMatchObject({
      pauseId: ID,
      isCommand: true,
      quoted: [],
      answer: { kind: "reply", reply: "hi" },
    });
    expect(read(`x /answer ${ID}\n\`\`\`\n5\n\`\`\``)?.answer.kind).toBe("more-below");
    expect(read(`/answer   ${ID}\n\`\`\`\n5\n\`\`\``)).toMatchObject({
      pauseId: ID,
      isCommand: true,
      quoted: [],
      answer: { kind: "only-code" },
    });
    expect(read(` \n/answer ${ID}\n\`\`\`\n5\n\`\`\``)).toMatchObject({
      pauseId: ID,
      isCommand: true,
      quoted: [],
      answer: { kind: "only-code" },
    });
    expect(read(`/answer ${ID} extra\n\`\`\`\n5\n\`\`\``)?.answer.kind).toBe("more-below");
    expect(read(`/answer ${ID}   \n\`\`\`\n5\n\`\`\``)).toMatchObject({
      pauseId: ID,
      isCommand: true,
      quoted: [],
      answer: { kind: "only-code" },
    });
    expect(read(`/answer ${ID}x\n\`\`\`\n5\n\`\`\``)?.answer.kind).toBe("more-below");
    expect(read(`/answer ${ID} hi  `)?.answer).toStrictEqual({ kind: "reply", reply: "hi" });
    expect(read("   \n> quote\nhi")?.answer).toStrictEqual({ kind: "reply", reply: "hi" });
    expect(readComment({ body: "@agboss\n> quote\nhi" }, DEFAULT_ANSWER_RULES, "agboss")).toEqual({
      answer: { kind: "reply", reply: "hi" },
      quoted: [],
      isCommand: false,
    });
  });
});

const comment = (over: Partial<GitHubComment> = {}): GitHubComment => ({
  id: 1,
  body: "x",
  login: "alice",
  authorType: "User",
  association: "MEMBER",
  createdAt: "2026-01-05T09:00:00Z",
  updatedAt: "2026-01-05T09:00:00Z",
  isViaApp: false,
  ...over,
});

describe("who is heard", () => {
  it("hears an unedited comment of a person the rules let answer", () => {
    for (const association of ["OWNER", "MEMBER", "COLLABORATOR"])
      expect(isHeard(comment({ association }), DEFAULT_ANSWER_RULES)).toBe(true);
  });

  it("does not hear a stranger, a bot, an organisation or an edited comment", () => {
    for (const association of ["CONTRIBUTOR", "FIRST_TIMER", "NONE", "MANNEQUIN", ""])
      expect(isHeard(comment({ association }), DEFAULT_ANSWER_RULES)).toBe(false);
    expect(isHeard(comment({ authorType: "Bot" }), DEFAULT_ANSWER_RULES)).toBe(false);
    expect(isHeard(comment({ authorType: "Organization" }), DEFAULT_ANSWER_RULES)).toBe(false);
    expect(isHeard(comment({ updatedAt: "2026-01-05T09:00:01Z" }), DEFAULT_ANSWER_RULES)).toBe(
      false,
    );
  });

  it("hears whom the rules name", () => {
    const rules = answerRulesOf({ answerers: ["CONTRIBUTOR"] });
    expect(isHeard(comment({ association: "CONTRIBUTOR" }), rules)).toBe(true);
    expect(isHeard(comment({ association: "OWNER" }), rules)).toBe(false);
  });
});
