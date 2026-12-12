import { describe, expect, it } from "vitest";
import { externalRefOf, parseExternalRef, refPrefixOf } from "../src/external-ref.js";
import { checkedIssueRef, isRepositoryName, issueKeyOf } from "../src/issue-ref.js";

const ISSUE = { owner: "acme", repo: "ledger.v2", number: 7 };

describe("the externalRef format", () => {
  it("is <owner>/<repo>#<issue>:comment:<commentId> and round-trips", () => {
    const text = externalRefOf(ISSUE, 1234);
    expect(text).toBe("acme/ledger.v2#7:comment:1234");
    expect(parseExternalRef(text)).toStrictEqual({ issue: ISSUE, commentId: 1234 });
    expect(refPrefixOf(ISSUE)).toBe("acme/ledger.v2#7:comment:");
    expect(issueKeyOf(ISSUE)).toBe("acme/ledger.v2#7");
  });

  it("reads the largest numbers it writes and the smallest issue", () => {
    expect(parseExternalRef("acme/ledger#1:comment:1")?.issue.number).toBe(1);
    expect(parseExternalRef("acme/ledger#123456789012:comment:123456789012345")).toMatchObject({
      commentId: 123456789012345,
    });
    expect(parseExternalRef("x acme/ledger#7:comment:1")).toBeUndefined();
    expect(parseExternalRef("acme/ledger#1234567890123:comment:1")).toBeUndefined();
    expect(parseExternalRef("acme/ledger#12:comment:1234567890123456")).toBeUndefined();
  });

  it.each([
    undefined,
    "",
    "acme/ledger#7",
    "acme/ledger#7:comment:",
    "acme/ledger#0:comment:1",
    "acme/ledger#7:comment:1x",
    "acme/ledger#7:comment:1:more",
    "acme//ledger#7:comment:1",
    "../ledger#7:comment:1",
    "acme/..#7:comment:1",
    "-acme/ledger#7:comment:1",
    "acme/led ger#7:comment:1",
    "PROJ-12",
  ])("reads %j as no GitHub reference", (text) => {
    expect(parseExternalRef(text)).toBeUndefined();
  });
});

describe("an issue reference", () => {
  it("accepts GitHub's names and a positive integer", () => {
    expect(checkedIssueRef(ISSUE)).toStrictEqual(ISSUE);
    expect(isRepositoryName("a", "r")).toBe(true);
    expect(isRepositoryName("a".repeat(39), "r".repeat(100))).toBe(true);
  });

  it.each([
    ["owner with a slash", { ...ISSUE, owner: "a/b" }],
    ["owner starting with a hyphen", { ...ISSUE, owner: "-a" }],
    ["owner too long", { ...ISSUE, owner: "a".repeat(40) }],
    ["empty repo", { ...ISSUE, repo: "" }],
    ["repo of dots", { ...ISSUE, repo: ".." }],
    ["repo with a query", { ...ISSUE, repo: "r?x=1" }],
    ["repo too long", { ...ISSUE, repo: "r".repeat(101) }],
    ["zero issue", { ...ISSUE, number: 0 }],
    ["fractional issue", { ...ISSUE, number: 1.5 }],
    ["negative issue", { ...ISSUE, number: -1 }],
    ["unsafe issue", { ...ISSUE, number: 2 ** 60 }],
  ])("refuses %s before it reaches a URL", (_name, issue) => {
    expect(() => checkedIssueRef(issue)).toThrow(TypeError);
  });

  it("keeps only its three fields", () => {
    const wide = { ...ISSUE, extra: "x" };
    expect(checkedIssueRef(wide)).toStrictEqual(ISSUE);
  });
});
