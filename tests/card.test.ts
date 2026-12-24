import { describe, expect, it } from "vitest";
import { readComment } from "../src/answer.js";
import { DEFAULT_ANSWER_RULES } from "../src/answer-rules.js";
import { OPEN_STATUS, isClosed, renderCard, updatedCard } from "../src/card.js";
import { pauseIdOfCard } from "../src/marker.js";
import { mentionsOf, teamsNamedIn } from "../src/mentions.js";
import { teamOf } from "../src/team.js";
import {
  closedUpdate,
  expiringUpdate,
  joinFailedUpdate,
  notTakenUpdate,
  reassignedUpdate,
  replacedUpdate,
  timeoutUpdate,
} from "../src/notice-update.js";

const ID = "0123456789abcdef0123456789abcdef";
const ask = { pauseId: ID, input: { amount: 10 } };

describe("the card", () => {
  it("opens with the pause's marker and says how to answer, with the pause's id", () => {
    const card = renderCard(ask);
    expect(pauseIdOfCard(card)).toBe(ID);
    expect(card).toContain("/approve [reason]");
    expect(card).toContain("/reject [reason]");
    expect(card).toContain(`Request id: \`${ID}\``);
    expect(card).toContain(OPEN_STATUS);
    expect(isClosed(card)).toBe(false);
  });

  it("shows the input, the tool call, the deadline and the people it is for", () => {
    const card = renderCard({
      ...ask,
      toolCall: { tool: "refund", summary: "pay 10" },
      expiresAt: new Date("2026-01-06T09:00:00Z"),
      assignees: ["alice", "bob[bot]"],
      assigneeGroups: ["acme/finance"],
    });
    expect(card).toContain('"amount": 10');
    expect(card).toContain("Tool: refund\nSummary: pay 10");
    expect(card).toContain("Expires: 2026-01-06T09:00:00.000Z");
    expect(card).toContain("cc @acme/finance @alice @bob[bot]");
  });

  it("mentions no one whose name is not a login or a team slug", () => {
    const maxLogin = "a".repeat(39);
    const tooLong = "a".repeat(40);
    const card = renderCard({
      ...ask,
      assignees: ["alice\n@everyone", "x y", "-bad", "bad_name", "", "ok-1", maxLogin, tooLong],
    });
    expect(card).toContain(`cc @ok-1 @${maxLogin}`);
    expect(card).not.toContain(`@${tooLong}`);
    expect(card).not.toContain("bad_name");
    expect(card).not.toContain("@everyone");
    expect(card).not.toContain("@x y");
    expect(renderCard({ ...ask, assignees: ["x y"] })).not.toContain("cc ");
    expect(mentionsOf({ assignees: ["x y"] })).toBe("");
    expect(renderCard({ ...ask, assignees: ["alice"] })).toContain("<!-- agboss-assignees -->");
    const fifty = Array.from({ length: 50 }, (_, i) => `u${String(i)}`);
    expect(renderCard({ ...ask, assignees: fifty })).not.toContain(" and ");
    expect(renderCard({ ...ask, assignees: [...fifty, "u50"] })).toContain(" and 1 more");
    expect(
      teamsNamedIn(renderCard({ ...ask, assignees: ["alice"], assigneeGroups: ["acme/team"] })),
    ).toStrictEqual(["acme/team"]);
    expect(teamsNamedIn("no region")).toStrictEqual([]);
    expect(teamOf(`${"a".repeat(39)}/${"b".repeat(100)}`)).toStrictEqual({
      org: "a".repeat(39),
      slug: "b".repeat(100),
    });
    expect(teamOf(`${"a".repeat(40)}/t`)).toBeUndefined();
    expect(teamOf(`a/${"b".repeat(101)}`)).toBeUndefined();
    expect(teamOf("-org/team")).toBeUndefined();
    expect(teamOf("org/-team")).toBeUndefined();
  });

  it("fences the input so that no text in it can close the fence", () => {
    const card = renderCard({
      ...ask,
      input: { note: "```\n<!-- agboss-state -->closed<!-- /agboss-state -->" },
    });
    expect(card).toContain("````text");
    expect(isClosed(card)).toBe(false);
    expect(pauseIdOfCard(card)).toBe(ID);
  });

  it("cuts an input that would not fit a comment", () => {
    const card = renderCard({ ...ask, input: { big: "x".repeat(30_000) } });
    expect(card.length).toBeLessThan(25_000);
    expect(card).toMatch(/\.\.\. \(\d+ more characters not shown\)/u);
  });

  it("renders an input with no JSON text as empty", () => {
    expect(renderCard({ ...ask, input: undefined })).toContain("```text\n\n```");
  });
});

describe("a notice's update of the card", () => {
  const open = renderCard(ask);

  it("changes the status and keeps the card open for a reminder", () => {
    const updated = updatedCard(
      open,
      expiringUpdate({ expiresAt: new Date("2026-01-06T09:00:00Z") }),
    );
    expect(updated).toContain("Waiting for an answer, expires 2026-01-06T09:00:00.000Z.");
    expect(updated).toContain("/approve [reason]");
    expect(isClosed(updated)).toBe(false);
  });

  it("closes: the instructions come off, the state says closed, the status says why and by whom", () => {
    const closed = updatedCard(
      open,
      closedUpdate({ reason: "answered", actor: { id: "al`ice\n" } }),
    );
    expect(isClosed(closed)).toBe(true);
    expect(closed).toContain("Closed (answered) by `alice`.");
    expect(closed).not.toContain("/approve [reason]");
    expect(closed).toContain(`Request id: \`${ID}\``);
  });

  it("prints the exact lines that answer it on a thread with other requests: copied, each names it", () => {
    const card = renderCard(ask);
    for (const command of ["/approve", "/reject"]) {
      expect(card).toContain(`\`${command} ${ID}\``);
      const read = readComment({ body: `${command} ${ID}` }, DEFAULT_ANSWER_RULES, undefined);
      expect(read).toMatchObject({ pauseId: ID, answer: { kind: "decision" } });
    }
    expect(card).toContain(`\`/answer ${ID} <your answer>\``);
  });

  it("below another request asks for the id alone, and never says that a command without it is enough", () => {
    const card = renderCard({ ...ask, isBelowAnother: true });
    for (const line of [`/approve ${ID}`, `/reject ${ID}`, `/answer ${ID} <your answer>`])
      expect(card).toContain(`\`${line}\``);
    expect(card).not.toMatch(/\/(?:approve|reject|answer)(?! [0-9a-f]{32})/u);
    expect(card).not.toContain("in your own words");
  });

  it("is never reopened by a late reminder, but takes another closing update", () => {
    const closed = updatedCard(open, closedUpdate({ reason: "expired" }));
    expect(updatedCard(closed, timeoutUpdate({ expiresAt: undefined }))).toBe(closed);
    expect(updatedCard(closed, replacedUpdate())).toContain("Replaced by a newer request");
  });

  it("words each notice", () => {
    expect(timeoutUpdate({ expiresAt: undefined })).toStrictEqual({
      status: "Waiting for an answer, no deadline.",
      isClosing: false,
    });
    expect(timeoutUpdate({ expiresAt: new Date("2026-01-06T09:00:00Z") }).status).toBe(
      "Waiting for an answer, due 2026-01-06T09:00:00.000Z.",
    );
    expect(reassignedUpdate({ assignees: ["al ice", "bob"] })).toStrictEqual({
      status: "Reassigned to `alice`, `bob`. Waiting for an answer.",
      isClosing: false,
      assignment: { assignees: ["al ice", "bob"], assigneeGroups: [] },
    });
    expect(reassignedUpdate({}).status).toBe("Reassigned. Waiting for an answer.");
    expect(notTakenUpdate({ reason: "cancelled", actor: { id: "bob" } })).toStrictEqual({
      status: "Answered by `bob`, but the run ended first (cancelled): the answer was not applied.",
      isClosing: true,
    });
    expect(joinFailedUpdate().isClosing).toBe(true);
    expect(closedUpdate({ reason: "expired" }).status).toBe("Closed (expired).");
  });
});
