import { describe, expect, it } from "vitest";
import { DEFAULT_ANSWER_RULES } from "../src/answer-rules.js";
import type { GitHubComment } from "../src/github-comment.js";
import {
  candidateIdOf,
  candidatesOf,
  hasCommandBelowClosed,
  offeredOf,
  readingOf,
} from "../src/poll-candidates.js";
import { isBelowAnother } from "../src/other-cards.js";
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
      comment(9, "alice", "/approve before"),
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

  it("are none of a person who then wrote a command with more below it: what they want is not clear", () => {
    const found = (body: string) =>
      ids(
        candidatesOf(
          [
            card(10, PAUSE),
            comment(11, "alice", "/approve"),
            comment(12, "bob", "/approve"),
            comment(13, "alice", body),
          ],
          { id: 10, pauseId: PAUSE },
          DEFAULT_ANSWER_RULES,
        ),
      );
    expect(found("/approve\nno, wait")).toStrictEqual([12]);
    expect(found(`/approve ${OTHER}\nno, wait`)).toStrictEqual([11, 12]);
    // nor is it with other words that cannot be taken: they may take the command back
    expect(found("no, wait\n> pay?")).toStrictEqual([12]);
    expect(found("```\n/reject\n```")).toStrictEqual([12]);
  });

  describe("are not a person's older words once they wrote others that cannot be taken", () => {
    const updatedAt = "2026-01-05T09:01:00Z";
    const found = (comments: readonly GitHubComment[]) =>
      ids(
        candidatesOf(
          [card(10, PAUSE), ...comments],
          { id: 10, pauseId: PAUSE },
          DEFAULT_ANSWER_RULES,
        ),
      );

    it.each([
      ["with a quote below them", comment(13, "alice", "no wait, that is wrong\n\n> amount: 12")],
      ["in a code block", comment(13, "alice", "```\namount: 15\n```")],
      ["edited since", { ...comment(13, "alice", "amount: 15"), updatedAt }],
      ["an edited command", { ...comment(13, "alice", "/reject"), updatedAt }],
    ])("%s", (_, later) => {
      const list = [comment(11, "bob", "amount: 9"), comment(12, "alice", "amount: 12"), later];
      expect(found(list)).toStrictEqual([11]); // another person's stand
      expect(found([...list, comment(14, "alice", "amount: 20")])).toStrictEqual([14]);
    });

    it("a comment that reads as nothing now takes back too, when it was edited or is too long", () => {
      const commandsOnly = { ...DEFAULT_ANSWER_RULES, acceptReplies: false };
      const words = comment(12, "alice", "Reject, the sum is wrong");
      const of = (first: string, later: GitHubComment, rules = DEFAULT_ANSWER_RULES) => {
        const list = [card(10, PAUSE), comment(11, "alice", first), later];
        return ids(candidatesOf(list, { id: 10, pauseId: PAUSE }, rules));
      };
      expect(of("/approve", words, commandsOnly)).toStrictEqual([11]);
      expect(of("/approve", { ...words, updatedAt }, commandsOnly)).toStrictEqual([]);
      const long = comment(12, "alice", `no, not 12 ${"x".repeat(8000)}`);
      expect(of("amount: 12", long)).toStrictEqual([]);
      // a long quote with no words of theirs says nothing
      expect(of("amount: 12", comment(12, "alice", `> ${"x".repeat(9000)}`))).toStrictEqual([11]);
    });

    it("an edited comment below another request's card takes nothing back from this one", () => {
      const elsewhere = { ...comment(13, "alice", ""), updatedAt };
      const list = [comment(11, "alice", "/approve"), card(12, OTHER), elsewhere];
      expect(found(list)).toStrictEqual([11]);
    });

    it("a card that is not on the thread any more is not known to be the first", () => {
      const list = [card(10, PAUSE), comment(11, "alice", "/approve")];
      expect(isBelowAnother(list, 10)).toBe(false);
      expect(isBelowAnother(list.slice(1), 10)).toBe(true);
    });

    it("words of a program with the person's token take nothing back", () => {
      const robot = { ...comment(12, "alice", "```\nlog\n```"), isViaApp: true };
      expect(found([comment(11, "alice", "amount: 12"), robot])).toStrictEqual([11]);
    });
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
    const selfQuoted = [card(10, PAUSE), comment(11, "alice", `${quote}\r\n\r\n/approve`)];
    expect(
      candidatesOf(selfQuoted, { id: 10, pauseId: PAUSE }, DEFAULT_ANSWER_RULES).map(
        (one) => one.answer.kind,
      ),
    ).toStrictEqual(["decision"]);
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

describe("the candidates the core refused (#1569)", () => {
  const comments = [
    card(10, PAUSE),
    comment(11, "mallory", "/approve"),
    comment(12, "alice", "/reject"),
    comment(13, "bob", "older words"),
    comment(14, "carol", "newest words"),
  ];
  const idsWith = (refused: readonly string[]) =>
    ids(candidatesOf(comments, { id: 10, pauseId: PAUSE }, DEFAULT_ANSWER_RULES, new Set(refused)));

  it("name a comment by its id, as text", () => {
    expect(candidateIdOf(comment(11, "mallory", "/approve"))).toBe("11");
  });

  it("are dropped, commands and replies alike, none given: all stay", () => {
    expect(idsWith([])).toStrictEqual([11, 12, 14]);
    expect(idsWith(["11"])).toStrictEqual([12, 14]);
    expect(idsWith(["11", "12"])).toStrictEqual([14]);
  });

  it("let the newest reply left stand in when the newest was refused", () => {
    expect(idsWith(["14"])).toStrictEqual([11, 12, 13]);
    expect(idsWith(["13", "14", "11", "12"])).toStrictEqual([]);
  });

  it("an id that names no comment changes nothing", () => {
    expect(idsWith(["999", "10"])).toStrictEqual([11, 12, 14]);
  });

  describe("a refused comment still supersedes its author's earlier ones", () => {
    const idsOf = (list: readonly GitHubComment[], refused: readonly string[]) =>
      ids(candidatesOf(list, { id: 10, pauseId: PAUSE }, DEFAULT_ANSWER_RULES, new Set(refused)));

    it("the same person's earlier answer is not applied when the newer one is refused", () => {
      const list = [
        card(10, PAUSE),
        comment(11, "alice", "words A"),
        comment(12, "alice", "words B"),
      ];
      expect(idsOf(list, ["12"])).toStrictEqual([]);
    });

    it("a command of the same person is superseded too", () => {
      const list = [
        card(10, PAUSE),
        comment(11, "alice", "/approve"),
        comment(12, "alice", "/reject"),
      ];
      expect(idsOf(list, ["12"])).toStrictEqual([]);
    });

    it("falls back only to other authors: a stranger's refused reply does not hide a valid one", () => {
      const list = [
        card(10, PAUSE),
        comment(11, "bob", "words A"),
        comment(12, "mallory", "words B"),
      ];
      expect(idsOf(list, ["12"])).toStrictEqual([11]);
    });

    it("an earlier comment of the author after the refused one still counts", () => {
      const list = [
        card(10, PAUSE),
        comment(11, "alice", "words A"),
        comment(12, "alice", "words B"),
        comment(13, "alice", "words C"),
      ];
      expect(idsOf(list, ["12"])).toStrictEqual([13]);
    });

    it("drops a comment when the same comment id appears again as unusable", () => {
      const list = [
        card(10, PAUSE),
        comment(12, "alice", "/approve"),
        comment(12, "alice", "no wait\n\n> quoted"),
      ];
      const reading = readingOf(list, { id: 10, pauseId: PAUSE }, DEFAULT_ANSWER_RULES);
      expect(ids(reading.candidates)).toStrictEqual([]);
      expect(reading.isAnswerTakenBack).toBe(true);
    });

    it.each([
      [
        "one author: usable -> unusable -> refused usable",
        [
          ["alice", "words A", false],
          ["alice", "no wait\n\n> quoted", false],
          ["alice", "words C", true],
        ],
        [],
        true,
      ],
      [
        "one author: usable -> refused -> unusable",
        [
          ["alice", "words A", false],
          ["alice", "words B", true],
          ["alice", "no wait\n\n> quoted", false],
        ],
        [],
        true,
      ],
      [
        "one author: unusable -> usable -> refused",
        [
          ["alice", "no wait\n\n> quoted", false],
          ["alice", "words B", false],
          ["alice", "words C", true],
        ],
        [],
        false,
      ],
      [
        "one author: usable -> unusable -> usable (standing)",
        [
          ["alice", "words A", false],
          ["alice", "no wait\n\n> quoted", false],
          ["alice", "words C", false],
        ],
        [13],
        false,
      ],
      [
        "two authors: alice usable -> unusable -> refused, bob usable",
        [
          ["alice", "words A", false],
          ["bob", "/approve", false],
          ["alice", "no wait\n\n> quoted", false],
          ["alice", "words C", true],
        ],
        [12],
        true,
      ],
      [
        "two authors: alice usable -> refused, bob unusable -> usable",
        [
          ["alice", "words A", false],
          ["bob", "no wait\n\n> quoted", false],
          ["alice", "words B", true],
          ["bob", "/approve", false],
        ],
        [14],
        false,
      ],
      [
        "two authors: alice usable -> unusable, bob usable -> refused",
        [
          ["alice", "words A", false],
          ["bob", "words B", false],
          ["alice", "no wait\n\n> quoted", false],
          ["bob", "words C", true],
        ],
        [],
        true,
      ],
    ] as const)(
      "mixed usable/unusable/refused: %s",
      (_name, entries, expectedIds, expectedTakenBack) => {
        const list = [
          card(10, PAUSE),
          ...entries.map(([login, body], index) => comment(11 + index, login, body)),
        ];
        const refused = new Set(
          entries.flatMap(([, , isRefused], index) => (isRefused ? [String(11 + index)] : [])),
        );
        const reading = readingOf(list, { id: 10, pauseId: PAUSE }, DEFAULT_ANSWER_RULES, refused);
        expect(ids(reading.candidates)).toStrictEqual(expectedIds);
        expect(reading.isAnswerTakenBack).toBe(expectedTakenBack);
      },
    );
  });
});

describe("hasCommandBelowClosed", () => {
  const closedCard = (id: number, pauseId = OTHER): GitHubComment =>
    comment(
      id,
      "bot",
      `<!-- agboss-pause:${pauseId} -->\n<!-- agboss-state -->closed<!-- /agboss-state -->`,
    );
  const check = (comments: readonly GitHubComment[], id = 10) =>
    hasCommandBelowClosed(comments, { id, pauseId: PAUSE }, DEFAULT_ANSWER_RULES);

  it("reports a bare command below a newer closed card, regardless of list order", () => {
    const list = [
      comment(9, "alice", "/approve"),
      comment(15, "bob", "/approve"),
      closedCard(14),
      card(10, PAUSE),
      closedCard(8),
    ];
    expect(check(list)).toBe(true);
  });

  it("ignores forged closed cards, open newer cards, own closed card, blank comments, and quoted commands", () => {
    expect(
      check([
        card(10, PAUSE),
        comment(12, "mallory", closedCard(12).body),
        comment(13, "bob", "/approve"),
      ]),
    ).toBe(false);
    expect(check([card(10, PAUSE), card(12, OTHER), comment(13, "bob", "/approve")])).toBe(false);
    expect(check([closedCard(10, PAUSE), comment(11, "bob", "/approve")])).toBe(false);
    expect(check([closedCard(10, OTHER), comment(11, "bob", "/approve")])).toBe(false);
    expect(check([closedCard(8), comment(9, "bob", "/approve"), card(10, PAUSE)])).toBe(false);
    expect(check([closedCard(12), comment(13, "bob", "/approve")])).toBe(false);
    expect(check([card(10, PAUSE), closedCard(12, PAUSE), comment(13, "bob", "/approve")])).toBe(
      false,
    );
    expect(check([card(10, PAUSE), closedCard(12), comment(13, "bob", "   ")])).toBe(false);
    expect(
      check([
        card(10, PAUSE),
        closedCard(12),
        comment(13, "bob", `> Request id: \`${OTHER}\`\n\n/approve`),
      ]),
    ).toBe(false);
  });
});
