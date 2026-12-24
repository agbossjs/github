import { describe, expect, it } from "vitest";
import { parseComment } from "../src/github-comment.js";
import { parseIssueCommentEvent } from "../src/webhook-payload.js";

const COMMENT = {
  id: 55,
  body: "/approve",
  user: { login: "alice", type: "User" },
  author_association: "MEMBER",
  created_at: "2026-01-05T09:00:01Z",
  updated_at: "2026-01-05T09:00:01Z",
};
const PAYLOAD = {
  action: "created",
  issue: { number: 7 },
  repository: { name: "ledger", owner: { login: "acme" } },
  sender: { login: "alice", type: "User" },
  comment: COMMENT,
};

describe("a comment of GitHub's JSON", () => {
  it("is read field by field", () => {
    expect(parseComment(COMMENT)).toStrictEqual({
      id: 55,
      body: "/approve",
      login: "alice",
      authorType: "User",
      association: "MEMBER",
      createdAt: "2026-01-05T09:00:01Z",
      updatedAt: "2026-01-05T09:00:01Z",
      isViaApp: false,
    });
  });

  it("falls back to NONE for an unknown association and an empty type", () => {
    const bare = { ...COMMENT, author_association: undefined };
    expect(parseComment({ ...bare, user: { login: "x" } })).toMatchObject({
      association: "NONE",
      authorType: "",
    });
  });

  it.each([
    ["null", null],
    ["a list", []],
    ["no user (a deleted account)", { ...COMMENT, user: null }],
    ["an empty login", { ...COMMENT, user: { login: "", type: "User" } }],
    ["a numeric login", { ...COMMENT, user: { login: 5, type: "User" } }],
    ["no id", { ...COMMENT, id: undefined }],
    ["a text id", { ...COMMENT, id: "55" }],
    ["a zero id", { ...COMMENT, id: 0 }],
    ["a fractional id", { ...COMMENT, id: 1.5 }],
    ["no body", { ...COMMENT, body: undefined }],
    ["no created_at", { ...COMMENT, created_at: undefined }],
    ["no updated_at", { ...COMMENT, updated_at: 3 }],
  ])("refuses %s", (_name, raw) => {
    expect(parseComment(raw)).toBeUndefined();
  });
});

describe("an issue_comment payload", () => {
  it("names the thread, the action and the comment", () => {
    const parsed = parseIssueCommentEvent(PAYLOAD);
    expect(parsed?.action).toBe("created");
    expect(parsed?.issue).toStrictEqual({ owner: "acme", repo: "ledger", number: 7 });
    expect(parsed?.comment.id).toBe(55);
  });

  it.each([
    ["no action", { ...PAYLOAD, action: undefined }],
    ["no issue", { ...PAYLOAD, issue: undefined }],
    ["an issue with no number", { ...PAYLOAD, issue: {} }],
    ["a zero issue number", { ...PAYLOAD, issue: { number: 0 } }],
    ["no repository", { ...PAYLOAD, repository: undefined }],
    ["a repository with no owner", { ...PAYLOAD, repository: { name: "ledger" } }],
    [
      "an invalid repository name",
      { ...PAYLOAD, repository: { name: "..", owner: { login: "acme" } } },
    ],
    ["an invalid owner", { ...PAYLOAD, repository: { name: "ledger", owner: { login: "a/b" } } }],
    ["a comment of the wrong shape", { ...PAYLOAD, comment: { id: 1 } }],
    ["a list", []],
    ["null", null],
  ])("is refused with %s", (_name, payload) => {
    expect(parseIssueCommentEvent(payload)).toBeUndefined();
  });
});
