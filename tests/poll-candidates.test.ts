import { describe, expect, it } from "vitest";
import { DEFAULT_ANSWER_RULES } from "../src/answer-rules.js";
import type { GitHubComment } from "../src/github-comment.js";
import { candidatesOf, offeredOf } from "../src/poll-candidates.js";
import { OTHER, PAUSE } from "./support/asks.js";

const at = "2026-01-05T09:00:00Z";
const comment = (id: number, login: string, body: string): GitHubComment => ({
  id,
  body,
  login,
  authorType: "User",
  association: "MEMBER",
  createdAt: at,
  updatedAt: at,
  isViaApp: false,
});
const card = (id: number, pauseId: string): GitHubComment =>
  comment(id, "bot", `<!-- agboss-pause:${pauseId} -->\ncard`);
const ids = (found: readonly { comment: GitHubComment }[]): number[] =>
  found.map((one) => one.comment.id);

describe("the comments a poll may offer", () => {
  it("are found whatever order GitHub lists them in", () => {
    const comments = [
      comment(14, "bob", "/approve b"),
      comment(12, "alice", "/approve a"),
      card(10, PAUSE),
      comment(13, "carol", "/reject c"),
    ];
    expect(
      ids(candidatesOf(comments, { id: 10, pauseId: PAUSE }, DEFAULT_ANSWER_RULES)),
    ).toStrictEqual([12, 13, 14]);
  });

  it("follow the card above them even when listed before it", () => {
    const comments = [
      comment(15, "bob", "/approve"),
      card(12, OTHER),
      card(10, PAUSE),
      comment(11, "alice", "/approve"),
    ];
    expect(
      ids(candidatesOf(comments, { id: 10, pauseId: PAUSE }, DEFAULT_ANSWER_RULES)),
    ).toStrictEqual([11]);
    expect(
      ids(candidatesOf(comments, { id: 12, pauseId: OTHER }, DEFAULT_ANSWER_RULES)),
    ).toStrictEqual([15]);
  });

  it("are none for a card that is not the pause's, or not there", () => {
    const comments = [card(10, OTHER), comment(11, "alice", "/approve")];
    expect(candidatesOf(comments, { id: 10, pauseId: PAUSE }, DEFAULT_ANSWER_RULES)).toStrictEqual(
      [],
    );
    expect(candidatesOf(comments, { id: 99, pauseId: PAUSE }, DEFAULT_ANSWER_RULES)).toStrictEqual(
      [],
    );
  });

  it("are read without their quotes and the mention of the card's author, and are nobody's when they quote another card than the nearest", () => {
    const quote = `> Request id: \`${PAUSE}\``;
    const comments = [
      card(10, PAUSE),
      card(12, OTHER),
      comment(13, "alice", `${quote}\r\n\r\n/approve`),
      comment(14, "alice", "> amount: 12\r\n\r\n@bot why so much?"),
    ];
    const found = (id: number, pauseId: string) =>
      candidatesOf(comments, { id, pauseId }, DEFAULT_ANSWER_RULES).map((one) => one.answer);
    expect(found(10, PAUSE)).toStrictEqual([]);
    expect(found(12, OTHER)).toStrictEqual([{ kind: "reply", reply: "why so much?" }]);
  });

  it("are offered in turn, from the first, and none is none", () => {
    const list = candidatesOf(
      [card(10, PAUSE), comment(11, "a", "/approve"), comment(12, "b", "/approve")],
      { id: 10, pauseId: PAUSE },
      DEFAULT_ANSWER_RULES,
    );
    expect([1, 2, 3, 4].map((attempt) => offeredOf(list, attempt)?.comment.id)).toStrictEqual([
      11, 12, 11, 12,
    ]);
    expect(offeredOf([], 1)).toBeUndefined();
  });

  it("never move to an older request when a newer card was edited: nobody can say what they are for", () => {
    const later = "2026-01-05T10:00:00Z";
    const edited = { ...comment(12, "bot", "LGTM"), updatedAt: later };
    const answers = [comment(13, "alice", "/approve"), comment(14, "bob", `/approve ${PAUSE}`)];
    const of = (newer: GitHubComment) =>
      ids(
        candidatesOf(
          [card(10, PAUSE), newer, ...answers],
          { id: 10, pauseId: PAUSE },
          DEFAULT_ANSWER_RULES,
        ),
      );
    expect(of(edited)).toStrictEqual([14]);
    // a forged card, and the channel's own note, change nothing
    expect(of(comment(12, "mallory", `<!-- agboss-pause:${OTHER} -->`))).toStrictEqual([13, 14]);
    expect(of({ ...edited, body: "<!-- agboss-note -->\nhello" })).toStrictEqual([13, 14]);
  });
});
