import { ChannelOutcomeKind, LogLevel, type LogEntry } from "@agboss/core";
import { VirtualClock } from "@agboss/core/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GitHubChannel, type GitHubAnswerRules } from "../src/index.js";
import { ASKED_AT, closedNotice, OTHER, PAUSE, pollAsk, sendAsk } from "./support/asks.js";
import { clientOver } from "./support/client.js";
import { FakeGitHub } from "./support/fake-github.js";
import { RefundChannel, THREAD, type RefundTask } from "./support/target.js";

let fake: FakeGitHub;
let channel: RefundChannel;

beforeEach(async () => {
  fake = await new FakeGitHub().start();
  const client = await clientOver(fake);
  channel = new RefundChannel(client, client);
});
afterEach(async () => {
  await fake.stop();
});

async function posted(pauseId = PAUSE): Promise<string> {
  const sent = await channel.send(sendAsk({ pauseId }));
  return (sent as { externalRef: string }).externalRef;
}

const say = (
  login: string,
  body: string,
  over: { association?: string; type?: string; isEdited?: boolean } = {},
) => fake.add(THREAD, { login, body, ...over });

const alice = { id: "alice" };

describe("poll", () => {
  it("waits, keeping the externalRef, while nobody has answered", async () => {
    const externalRef = await posted();
    expect(await channel.poll(pollAsk({ externalRef }))).toStrictEqual({
      kind: ChannelOutcomeKind.AwaitReply,
      externalRef,
    });
  });

  it("decides with the commenter as the verified actor: the login and the repository's owner", async () => {
    const externalRef = await posted();
    const said = say("alice", "/approve looks good");
    expect(await channel.poll(pollAsk({ externalRef }))).toStrictEqual({
      kind: ChannelOutcomeKind.Decided,
      decision: { approved: true, reason: "looks good" },
      actor: alice,
      candidateId: String(said.id),
    });
  });

  it("reads /reject, and a free-text reply as the person's words for the pause's interpreter", async () => {
    const externalRef = await posted();
    const rejected = say("alice", "/reject");
    expect(await channel.poll(pollAsk({ externalRef }))).toMatchObject({
      kind: ChannelOutcomeKind.Decided,
      decision: { approved: false },
    });
    const refusedCandidateIds = [String(rejected.id)];
    const said = say("bob", "ok, but only half of it");
    expect(await channel.poll(pollAsk({ externalRef, refusedCandidateIds }))).toStrictEqual({
      kind: ChannelOutcomeKind.Replied,
      reply: "ok, but only half of it",
      actor: { id: "bob" },
      candidateId: String(said.id),
    });
  });

  it("never writes: its port is the reading one", async () => {
    const externalRef = await posted();
    say("alice", "/approve");
    const before = fake.requests.length;
    await channel.poll(pollAsk({ externalRef }));
    expect(fake.requests.slice(before).map((one) => one.method)).toStrictEqual(["GET", "GET"]);
  });

  it("reads the thread since the pause was asked", async () => {
    const externalRef = await posted();
    await channel.poll(pollAsk({ externalRef }));
    expect(fake.requests.at(-1)?.path).toContain("since=2026-01-05T09:00:00.000Z");
  });
});

describe("what a poll does not hear", () => {
  it("a comment written before the card, an edited one, a stranger's, a bot's, and the card's own author", async () => {
    say("alice", "/reject before the card");
    const externalRef = await posted();
    say("alice", "/reject edited later", { isEdited: true });
    say("mallory", "/approve", { association: "NONE" });
    say("mallory", "/approve", { association: "CONTRIBUTOR" });
    say("dependabot", "/approve", { type: "Bot" });
    say("agboss-bot", "/approve", { association: "OWNER" });
    expect(await channel.poll(pollAsk({ externalRef }))).toStrictEqual({
      kind: ChannelOutcomeKind.AwaitReply,
      externalRef,
    });
  });

  it("a comment too long, or blank", async () => {
    const externalRef = await posted();
    say("alice", "x".repeat(9000));
    say("alice", "   ");
    expect(await channel.poll(pollAsk({ externalRef }))).toMatchObject({
      kind: ChannelOutcomeKind.AwaitReply,
    });
  });

  it("a reference it cannot read, a card that is gone, a card of another pause", async () => {
    await posted();
    say("alice", "/approve");
    const before = fake.requests.length;
    const entries: LogEntry[] = [];
    const logger = { write: (entry: LogEntry) => entries.push(entry) };
    const client = await clientOver(fake);
    const logged = new RefundChannel(client, client, logger, new VirtualClock());
    for (const externalRef of ["PROJ-1", "acme/ledger#7:comment:", "other#1:comment:1"])
      expect(await logged.poll(pollAsk({ externalRef }))).toMatchObject({
        kind: ChannelOutcomeKind.AwaitReply,
      });
    expect(fake.requests.length).toBe(before);
    expect(
      await logged.poll(pollAsk({ externalRef: "acme/ledger#7:comment:999999" })),
    ).toMatchObject({
      kind: ChannelOutcomeKind.AwaitReply,
    });
    const card = fake.comments("acme", "ledger", 7)[0];
    expect(
      await logged.poll(
        pollAsk({ pauseId: OTHER, externalRef: `acme/ledger#7:comment:${String(card?.id)}` }),
      ),
    ).toMatchObject({ kind: ChannelOutcomeKind.AwaitReply });
    expect(entries).toStrictEqual([]);
  });

  it("a pause with no reference yet", async () => {
    expect(
      await channel.poll({ ...pollAsk({ externalRef: "x" }), externalRef: undefined }),
    ).toStrictEqual({
      kind: ChannelOutcomeKind.AwaitReply,
    });
  });
});

describe("which comment is offered", () => {
  it("turns through the candidates by the poll's number, so a refused one never hides the answer", async () => {
    const externalRef = await posted();
    say("mallory", "/approve");
    say("alice", "/reject");
    say("bob", "/approve");
    const who = async (attempt: number): Promise<string | undefined> =>
      ((await channel.poll(pollAsk({ externalRef, attempt }))) as { actor?: { id: string } }).actor
        ?.id;
    expect(await Promise.all([1, 2, 3, 4, 5, 0].map(who))).toStrictEqual([
      "mallory",
      "alice",
      "bob",
      "mallory",
      "alice",
      "mallory",
    ]);
  });

  it("offers the commands first and, last, only the newest free-text reply", async () => {
    const externalRef = await posted();
    say("alice", "first thoughts");
    say("alice", "/approve");
    say("bob", "second thoughts");
    const reply = async (attempt: number): Promise<unknown> =>
      await channel.poll(pollAsk({ externalRef, attempt }));
    expect(await reply(1)).toMatchObject({ kind: ChannelOutcomeKind.Decided });
    expect(await reply(2)).toMatchObject({
      kind: ChannelOutcomeKind.Replied,
      reply: "second thoughts",
    });
    expect(await reply(3)).toMatchObject({ kind: ChannelOutcomeKind.Decided });
  });

  it("gives a comment to the pause of the card above it, and a command naming a pause to that pause", async () => {
    const first = await posted();
    say("alice", "/reject for the first");
    const second = await posted(OTHER);
    say("bob", "/approve either, for all we know");
    say("bob", `/approve ${OTHER} for the second`);
    say("alice", `/reject ${PAUSE} for the first, after the second card`);
    say("bob", `/approve ${"1".repeat(32)} nobody's`);
    const decisionOf = async (externalRef: string, pauseId: string, attempt: number) =>
      (await channel.poll(pollAsk({ externalRef, pauseId, attempt }))) as {
        decision?: { reason?: string };
      };
    expect((await decisionOf(first, PAUSE, 1)).decision?.reason).toBe("for the first");
    expect((await decisionOf(first, PAUSE, 2)).decision?.reason).toBe(
      "for the first, after the second card",
    );
    expect((await decisionOf(first, PAUSE, 3)).decision?.reason).toBe("for the first");
    expect((await decisionOf(second, OTHER, 1)).decision?.reason).toBe("for the second");
    expect((await decisionOf(second, OTHER, 2)).decision?.reason).toBe("for the second");
  });

  it("never offers a comment that names no request below an older one, open or closed, and logs that once", async () => {
    const entries: LogEntry[] = [];
    const logger = { write: (entry: LogEntry) => entries.push(entry) };
    const client = await clientOver(fake);
    channel = new RefundChannel(client, client, logger, new VirtualClock());
    const first = await posted();
    const second = await posted(OTHER);
    const poll = (attempt: number) =>
      channel.poll(pollAsk({ externalRef: second, pauseId: OTHER, attempt }));
    say("alice", "/approve");
    for (const attempt of [1, 2])
      expect(await poll(attempt)).toMatchObject({ kind: ChannelOutcomeKind.AwaitReply });
    // over a second before the next one was asked: its reader may not have seen that
    const closedAt = new Date(ASKED_AT.getTime() - 1000);
    await channel.onPauseClosed({ ...closedNotice("d1", first), closedAt });
    expect(await poll(3)).toMatchObject({ kind: ChannelOutcomeKind.AwaitReply });
    expect(entries).toMatchObject([{ level: LogLevel.Warn, code: "github.answer-unclear" }]);
    say("alice", `/approve ${OTHER} this one`);
    expect(await poll(4)).toMatchObject({ decision: { approved: true, reason: "this one" } });
  });

  it("the card of a second request on the thread asks for its id", async () => {
    await posted();
    await posted(OTHER);
    await posted(OTHER); // sent again: its own card is found, and nothing is posted
    const cards = fake.comments(THREAD.owner, THREAD.repo, THREAD.number).map((one) => one.body);
    expect(cards.map((body) => body.includes("in your own words"))).toStrictEqual([true, false]);
  });

  it("logs a command below a newer request that closed, and not the talk there: the older one is still open", async () => {
    const entries: LogEntry[] = [];
    const logger = { write: (entry: LogEntry) => entries.push(entry) };
    const client = await clientOver(fake);
    channel = new RefundChannel(client, client, logger, new VirtualClock());
    const externalRef = await posted();
    const newer = await posted(OTHER);
    say("bob", `/approve ${OTHER}`);
    await channel.onPauseClosed(closedNotice("d1", newer, OTHER));
    say("alice", "thanks!");
    await channel.poll(pollAsk({ externalRef }));
    expect(entries).toStrictEqual([]);
    say("alice", "/approve");
    for (const attempt of [1, 2])
      expect(await channel.poll(pollAsk({ externalRef, attempt }))).toMatchObject({
        kind: ChannelOutcomeKind.AwaitReply,
      });
    expect(entries).toMatchObject([{ code: "github.answer-unclear" }]);
    // without a logger, unclear and taken-back notices stay silent instead of throwing
    expect(await channel.poll(pollAsk({ externalRef }))).toBeDefined();
  });

  it("handles unclear, taken-back, named-only and unreadable full-thread polls cleanly", async () => {
    const client = await clientOver(fake);
    const quiet = new RefundChannel(client, client);
    const externalRef = await posted();
    const newer = await posted(OTHER);
    say("bob", `/approve ${OTHER}`);
    await quiet.onPauseClosed(closedNotice("d1", newer, OTHER));
    say("alice", "/approve");
    await expect(quiet.poll(pollAsk({ externalRef }))).resolves.toMatchObject({
      kind: ChannelOutcomeKind.AwaitReply,
    });
    // a taken-back answer without a logger does not throw
    const ref2 = await posted("a".repeat(32));
    say("carol", "/approve");
    say("carol", "wait\n\n> quoted");
    await expect(
      quiet.poll(pollAsk({ pauseId: "a".repeat(32), externalRef: ref2 })),
    ).resolves.toMatchObject({
      kind: ChannelOutcomeKind.AwaitReply,
    });
    // a named command needs only the single since= poll
    const ref3 = await posted("b".repeat(32));
    say("dave", `/approve ${"b".repeat(32)}`);
    const before = fake.requests.length;
    await quiet.poll(pollAsk({ pauseId: "b".repeat(32), externalRef: ref3 }));
    expect(fake.requests.slice(before).map((one) => one.method)).toStrictEqual(["GET"]);
  });

  it("passes the poll signal and treats an unreadable full thread as unclear", async () => {
    const { GitHubApiError } = await import("../src/github-api-error.js");
    const { pollThread } = await import("../src/github-poll.js");
    const { DEFAULT_ANSWER_RULES } = await import("../src/answer-rules.js");
    const controller = new AbortController();
    const seenSignals: (AbortSignal | undefined)[] = [];
    const reader = {
      listComments: (request: { since?: Date; signal?: AbortSignal }) => {
        seenSignals.push(request.signal);
        if (request.since === undefined) return Promise.reject(new GitHubApiError("too many", 200));
        return Promise.resolve({
          isUnchanged: false,
          comments: [
            {
              id: 1,
              body: `<!-- agboss-pause:${PAUSE} -->\ncard`,
              login: "bot",
              authorType: "User",
              association: "OWNER",
              createdAt: "2026-01-05T09:00:00Z",
              updatedAt: "2026-01-05T09:00:00Z",
              isViaApp: false,
            },
            {
              id: 2,
              body: "/approve",
              login: "alice",
              authorType: "User",
              association: "MEMBER",
              createdAt: "2026-01-05T09:00:00Z",
              updatedAt: "2026-01-05T09:00:00Z",
              isViaApp: false,
            },
          ],
        });
      },
      isTeamMember: () => Promise.resolve(false),
    };
    let unclear = 0;
    const result = await pollThread(
      reader,
      {
        pauseId: PAUSE,
        externalRef: `acme/ledger#7:comment:1`,
        askedAt: ASKED_AT,
        attempt: 1,
        refusedCandidateIds: [],
        signal: controller.signal,
      },
      DEFAULT_ANSWER_RULES,
      { onUnclear: () => (unclear += 1) },
    );
    expect(result).toMatchObject({ kind: ChannelOutcomeKind.AwaitReply });
    expect(unclear).toBe(1);
    expect(seenSignals).toStrictEqual([controller.signal, controller.signal]);
    await expect(
      pollThread(
        reader,
        {
          pauseId: PAUSE,
          externalRef: `acme/ledger#7:comment:1`,
          askedAt: ASKED_AT,
          attempt: 1,
          refusedCandidateIds: [],
          signal: controller.signal,
        },
        DEFAULT_ANSWER_RULES,
      ),
    ).resolves.toMatchObject({ kind: ChannelOutcomeKind.AwaitReply });
    const silentReader = {
      listComments: () =>
        Promise.resolve({
          isUnchanged: false,
          comments: [
            {
              id: 1,
              body: `<!-- agboss-pause:${PAUSE} -->\ncard`,
              login: "bot",
              authorType: "User",
              association: "OWNER",
              createdAt: "2026-01-05T09:00:00Z",
              updatedAt: "2026-01-05T09:00:00Z",
              isViaApp: false,
            },
            {
              id: 2,
              body: "/approve",
              login: "alice",
              authorType: "User",
              association: "MEMBER",
              createdAt: "2026-01-05T09:00:00Z",
              updatedAt: "2026-01-05T09:00:00Z",
              isViaApp: false,
            },
            {
              id: 3,
              body: "wait\n\n> quote",
              login: "alice",
              authorType: "User",
              association: "MEMBER",
              createdAt: "2026-01-05T09:00:00Z",
              updatedAt: "2026-01-05T09:00:00Z",
              isViaApp: false,
            },
            {
              id: 4,
              body: `<!-- agboss-pause:${OTHER} -->\n<!-- agboss-state -->closed<!-- /agboss-state -->`,
              login: "bot",
              authorType: "User",
              association: "OWNER",
              createdAt: "2026-01-05T09:00:00Z",
              updatedAt: "2026-01-05T09:00:00Z",
              isViaApp: false,
            },
            {
              id: 5,
              body: "/approve",
              login: "bob",
              authorType: "User",
              association: "MEMBER",
              createdAt: "2026-01-05T09:00:00Z",
              updatedAt: "2026-01-05T09:00:00Z",
              isViaApp: false,
            },
          ],
        }),
      isTeamMember: () => Promise.resolve(false),
    };
    await expect(
      pollThread(
        silentReader,
        {
          pauseId: PAUSE,
          externalRef: `acme/ledger#7:comment:1`,
          askedAt: ASKED_AT,
          attempt: 1,
          refusedCandidateIds: [],
          signal: controller.signal,
        },
        DEFAULT_ANSWER_RULES,
      ),
    ).resolves.toMatchObject({ kind: ChannelOutcomeKind.AwaitReply });
  });

  it("is not moved to another pause by a marker a stranger pasted", async () => {
    const externalRef = await posted();
    say("mallory", `<!-- agboss-pause:${OTHER} -->\nspoof`, { association: "NONE" });
    say("alice", "/approve after the spoof");
    expect(await channel.poll(pollAsk({ externalRef }))).toMatchObject({
      kind: ChannelOutcomeKind.Decided,
      decision: { reason: "after the spoof" },
    });
  });
});

describe("candidates the core refused (#1569)", () => {
  const offeredId = async (
    externalRef: string,
    refusedCandidateIds: readonly string[],
    attempt = 1,
  ): Promise<string | undefined> =>
    (
      (await channel.poll(pollAsk({ externalRef, refusedCandidateIds, attempt }))) as {
        candidateId?: string;
      }
    ).candidateId;

  it("names the comment it offers, as the comment's id", async () => {
    const externalRef = await posted();
    const mallory = say("mallory", "/approve");
    expect(await offeredId(externalRef, [])).toBe(String(mallory.id));
    expect(String(mallory.id)).toMatch(/^[\x21-\x7e]{1,256}$/u);
  });

  it("skips a refused comment, whatever the poll's number, and finds the valid reply after it", async () => {
    const externalRef = await posted();
    const mallory = say("mallory", "/approve");
    const alice1 = say("alice", "/reject");
    const refused = [String(mallory.id)];
    expect(
      await Promise.all([1, 2, 3, 4].map((attempt) => offeredId(externalRef, refused, attempt))),
    ).toStrictEqual(Array.from({ length: 4 }, () => String(alice1.id)));
  });

  it("an invalid reply, once refused, is followed by the valid one on the next poll", async () => {
    const externalRef = await posted();
    const invalid = say("alice", "/approve");
    expect(await offeredId(externalRef, [])).toBe(String(invalid.id));
    const valid = say("bob", "/reject");
    expect(await offeredId(externalRef, [String(invalid.id)])).toBe(String(valid.id));
  });

  it("a refused newest free-text reply does not hide an older one", async () => {
    const externalRef = await posted();
    const older = say("alice", "first words");
    const newest = say("mallory", "second words");
    expect(await offeredId(externalRef, [])).toBe(String(newest.id));
    expect(await offeredId(externalRef, [String(newest.id)])).toBe(String(older.id));
  });

  it("waits, keeping the externalRef, when every candidate was refused", async () => {
    const externalRef = await posted();
    const only = say("mallory", "/approve");
    expect(
      await channel.poll(pollAsk({ externalRef, refusedCandidateIds: [String(only.id)] })),
    ).toStrictEqual({ kind: ChannelOutcomeKind.AwaitReply, externalRef });
  });

  it("with 65 refusals the core keeps the newest 64: the forgotten one is superseded by its author's later refused ones, so the valid answer is found", async () => {
    const externalRef = await posted();
    const spam = Array.from({ length: 65 }, () => String(say("mallory", "/approve").id));
    const valid = say("alice", "/reject");
    const kept = spam.slice(-64);
    expect(await offeredId(externalRef, kept, 1)).toBe(String(valid.id));
    expect(await offeredId(externalRef, kept, 2)).toBe(String(valid.id));
  });
});

describe("cursor and ETag", () => {
  it("asks conditionally and still offers a candidate the core refused before", async () => {
    const externalRef = await posted();
    say("mallory", "/approve");
    const first = await channel.poll(pollAsk({ externalRef }));
    const again = await channel.poll(pollAsk({ externalRef }));
    expect(again).toStrictEqual(first);
    const reads = fake.requests.filter(
      (one) => one.method === "GET" && one.path.includes("since="),
    );
    expect(reads.map((one) => one.status)).toStrictEqual([200, 304]);
  });

  it("an unchanged thread costs a 304 and keeps the externalRef", async () => {
    const externalRef = await posted();
    await channel.poll(pollAsk({ externalRef }));
    const before = fake.requests.length;
    const outcome = await channel.poll(pollAsk({ externalRef }));
    const polled = fake.requests.slice(before);
    expect(polled.map((one) => one.status)).toStrictEqual([304]);
    expect(polled[0]?.ifNoneMatch).toMatch(/^W\//u);
    expect(outcome).toStrictEqual({ kind: ChannelOutcomeKind.AwaitReply, externalRef });
  });

  it("resumes after a restart: a new instance with an empty cache reads the same thread and offers the same answer", async () => {
    const externalRef = await posted();
    say("alice", "/approve");
    const before = await channel.poll(pollAsk({ externalRef }));
    const client = await clientOver(fake);
    const restarted = new RefundChannel(client, client);
    const after = await restarted.poll(pollAsk({ externalRef }));
    expect(after).toStrictEqual(before);
    expect(fake.requests.at(-1)?.status).toBe(200);
    expect(fake.requests.at(-1)?.ifNoneMatch).toBeUndefined();
  });
});

describe("two pollers on one pause", () => {
  it("offer the same answer from the same person, so whichever the core's claim lets in, the pause is answered once", async () => {
    const externalRef = await posted();
    say("alice", "/approve go");
    const clientA = await clientOver(fake);
    const clientB = await clientOver(fake);
    const pollers = [new RefundChannel(clientA, clientA), new RefundChannel(clientB, clientB)];
    const offered = await Promise.all(pollers.map((one) => one.poll(pollAsk({ externalRef }))));
    expect(offered[0]).toStrictEqual(offered[1]);
    // the core records an answer by compare-and-set on the pause's claim: modelled here by a single winner
    let recorded: unknown;
    for (const one of offered) recorded ??= one;
    expect(recorded).toMatchObject({ kind: ChannelOutcomeKind.Decided, actor: alice });
  });
});

describe("a channel's own rules", () => {
  class StrictChannel extends RefundChannel {
    protected override answerRules(): GitHubAnswerRules {
      return {
        decide: (command) => ({ approved: command.verb === "approve", reason: "by the rules" }),
        answerers: ["CONTRIBUTOR"],
        acceptReplies: false,
      };
    }
  }

  it("map the command, name who is heard and turn free text off", async () => {
    const client = await clientOver(fake);
    const strict: GitHubChannel<RefundTask> = new StrictChannel(client, client);
    const sent = (await strict.send(sendAsk())) as { externalRef: string };
    say("alice", "/approve", { association: "MEMBER" });
    say("carol", "just words", { association: "CONTRIBUTOR" });
    expect(await strict.poll(pollAsk({ externalRef: sent.externalRef }))).toMatchObject({
      kind: ChannelOutcomeKind.AwaitReply,
    });
    say("carol", "/approve", { association: "CONTRIBUTOR" });
    expect(await strict.poll(pollAsk({ externalRef: sent.externalRef }))).toMatchObject({
      decision: { approved: true, reason: "by the rules" },
      actor: { id: "carol" },
    });
  });
});
