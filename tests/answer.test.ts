import { describe, expect, it } from "vitest";
import { MAX_COMMENT_LENGTH, readComment } from "../src/answer.js";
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

  it("reads the command from the first line that is not blank, and nothing from later lines", () => {
    expect(read("\n\n/approve ok\n/reject no")?.answer).toStrictEqual({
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

  it("is no command when text comes before the verb on its line, or it is indented", () => {
    expect(read("please /approve")?.answer.kind).toBe("reply");
    expect(read("  /approve")?.answer.kind).toBe("reply");
    expect(read("x\n\n/approve")?.answer.kind).toBe("reply");
  });

  it("reads a command after blank lines and with Windows line ends", () => {
    expect(read("\r\n /approve ok\r\nmore")?.answer.kind).toBe("reply");
    expect(read(" \n\t\n/reject  no\r\nmore")?.answer).toStrictEqual({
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
