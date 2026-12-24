import { ChannelOutcomeKind, LogLevel, PauseClosedReason, type LogEntry } from "@agboss/core";
import { VirtualClock } from "@agboss/core/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deliveriesOf, pauseIdOfCard } from "../src/marker.js";
import { closedNotice, notice, OTHER, PAUSE, pollAsk, sendAsk } from "./support/asks.js";
import { clientOver } from "./support/client.js";
import { FakeGitHub } from "./support/fake-github.js";
import { RefundChannel, THREAD } from "./support/target.js";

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

const thread = () => fake.comments("acme", "ledger", 7);
const card = (pauseId = PAUSE) => thread().find((one) => pauseIdOfCard(one.body) === pauseId);

describe("send", () => {
  it("posts one card for the pause and says where it is, as the pause's externalRef", async () => {
    const outcome = await channel.send(sendAsk());
    expect(thread()).toHaveLength(1);
    expect(pauseIdOfCard(thread()[0]?.body ?? "")).toBe(PAUSE);
    expect(outcome).toStrictEqual({
      kind: ChannelOutcomeKind.AwaitReply,
      externalRef: `acme/ledger#7:comment:${String(thread()[0]?.id)}`,
    });
  });

  it("is retried safely: the pause's own card is found, not posted twice", async () => {
    const first = await channel.send(sendAsk());
    const again = await channel.send(sendAsk());
    expect(thread()).toHaveLength(1);
    expect(again).toStrictEqual(first);
    expect(fake.count("POST", "/repos/acme/ledger/issues/7/comments")).toBe(1);
  });

  it("posts a card for each pause on the thread", async () => {
    await channel.send(sendAsk());
    await channel.send(sendAsk({ pauseId: OTHER }));
    expect(thread().map((one) => pauseIdOfCard(one.body))).toStrictEqual([PAUSE, OTHER]);
  });

  it("takes the old card down when it replaces a pause, once, even when retried", async () => {
    await channel.send(sendAsk({ pauseId: OTHER }));
    const old = card(OTHER);
    await channel.send(sendAsk({ replaces: { pauseId: OTHER } }));
    await channel.send(sendAsk({ replaces: { pauseId: OTHER } }));
    expect(old?.body).toContain("Replaced by a newer request");
    expect(old?.body).not.toContain("/approve [reason]");
    expect(fake.edits.get(old?.id ?? 0)).toBe(1);
    expect(card(PAUSE)?.body).toContain("Waiting for an answer.");
  });

  it("does not fail when the card it replaces was never posted", async () => {
    await expect(channel.send(sendAsk({ replaces: { pauseId: OTHER } }))).resolves.toBeDefined();
    expect(thread()).toHaveLength(1);
  });

  it("refuses a thread that is no GitHub thread before any call", async () => {
    const bad = sendAsk({ input: { ...sendAsk().input, repo: "../x" } as never });
    await expect(channel.send(bad)).rejects.toThrow(TypeError);
    expect(fake.requests).toHaveLength(0);
  });
});

describe("the notices", () => {
  let ref: string;

  beforeEach(async () => {
    ref = ((await channel.send(sendAsk())) as { externalRef: string }).externalRef;
  });

  it("close the card once per deliveryId: the instructions come off, the answerer is named", async () => {
    await channel.onPauseClosed(closedNotice("d1", ref));
    await channel.onPauseClosed(closedNotice("d1", ref));
    const body = card()?.body ?? "";
    expect(fake.edits.get(card()?.id ?? 0)).toBe(1);
    expect(body).toContain("Closed (answered) by `alice`.");
    expect(body).not.toContain("/approve [reason]");
    expect(deliveriesOf(body)).toStrictEqual(["d1"]);
  });

  it("apply each distinct delivery, in order", async () => {
    await channel.onPauseTimeoutChanged({
      ...notice("t1", ref),
      expiresAt: new Date("2026-01-06T09:00:00Z"),
    });
    await channel.onPauseExpiring({
      ...notice("e1", ref),
      expiresAt: new Date("2026-01-06T09:00:00Z"),
    });
    await channel.onPauseExpiring({
      ...notice("e1", ref),
      expiresAt: new Date("2026-01-06T09:00:00Z"),
    });
    await channel.onPauseReassigned({
      ...notice("r1", ref),
      previousTarget: "a",
      previousChannel: "b",
      channel: "b",
      assignees: ["bob"],
    });
    expect(fake.edits.get(card()?.id ?? 0)).toBe(3);
    expect(card()?.body).toContain("Reassigned to `bob`. Waiting for an answer.");
    expect(deliveriesOf(card()?.body ?? "")).toStrictEqual(["t1", "e1", "r1"]);
  });

  it("do not reopen a closed card, and still remember the delivery", async () => {
    await channel.onPauseClosed(closedNotice("d1", ref));
    await channel.onPauseExpiring({
      ...notice("late", ref),
      expiresAt: new Date("2026-01-06T09:00:00Z"),
    });
    await channel.onPauseExpiring({
      ...notice("late", ref),
      expiresAt: new Date("2026-01-06T09:00:00Z"),
    });
    expect(card()?.body).toContain("Closed (answered)");
    expect(card()?.body).not.toContain("expires");
    expect(fake.edits.get(card()?.id ?? 0)).toBe(2);
  });

  it("close the card for an answer not taken and a failed join", async () => {
    await channel.onPauseAnswerNotTaken({
      ...notice("n1", ref),
      reason: PauseClosedReason.Cancelled,
      at: new Date("2026-01-05T09:30:00Z"),
      answer: { approved: true } as never,
    });
    expect(card()?.body).toContain("the run ended first (cancelled)");
    await channel.onPauseJoinFailed({
      ...notice("j1", ref),
      launch: "x:y:1",
      errorCode: "step.pause-expired",
      at: new Date("2026-01-05T09:31:00Z"),
    });
    expect(card()?.body).toContain("did not collect all its answers");
  });

  it("write nothing for a pause that has no card", async () => {
    await channel.onPauseClosed(closedNotice("d1", ref, OTHER));
    expect(fake.edits.size).toBe(0);
  });

  it("edit the card from another instance that sent nothing, by the externalRef alone", async () => {
    const client = await clientOver(fake);
    await new RefundChannel(client, client).onPauseClosed(closedNotice("d1", ref));
    expect(fake.edits.get(card()?.id ?? 0)).toBe(1);
    expect(card()?.body).toContain("Closed (answered)");
  });

  it("edit nothing, and say so without the body, when the pause has no externalRef", async () => {
    const entries: LogEntry[] = [];
    const client = await clientOver(fake);
    const clock = new VirtualClock();
    const logged = new RefundChannel(
      client,
      client,
      { write: (entry) => entries.push(entry) },
      clock,
    );
    await logged.onPauseClosed(closedNotice("d1"));
    await channel.onPauseClosed(closedNotice("d2", "not a reference"));
    expect(fake.edits.size).toBe(0);
    expect(fake.requests.filter((one) => one.method !== "GET")).toHaveLength(1);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.time).toStrictEqual(clock.now());
    // a logger with no clock stays silent: an entry needs a time
    await new RefundChannel(client, client, {
      write: (entry) => entries.push(entry),
    }).onPauseClosed(closedNotice("d3"));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ level: LogLevel.Info, code: "github.notice-without-card" });
    expect(entries[0]?.message).toBe(
      `pause ${PAUSE}: its notice names no GitHub card, nothing edited`,
    );
  });

  it("edit nothing when the externalRef names a comment that is not the pause's card", async () => {
    fake.add(THREAD, { login: "mallory", body: "just a comment", association: "NONE" });
    const plain = thread().at(-1);
    await channel.onPauseClosed(closedNotice("d1", `acme/ledger#7:comment:${String(plain?.id)}`));
    await channel.onPauseClosed(closedNotice("d2", "acme/ledger#7:comment:999999"));
    await channel.send(sendAsk({ pauseId: OTHER }));
    await channel.onPauseClosed(closedNotice("d3", ref, OTHER));
    expect(fake.edits.size).toBe(0);
  });

  it("edit the pause's own card, not a copy of its marker pasted later", async () => {
    const real = card();
    fake.add(THREAD, {
      login: "mallory",
      body: `${real?.body.split("\n")[0] ?? ""}\nfake`,
      association: "NONE",
    });
    await channel.onPauseClosed(closedNotice("d1", ref));
    expect(fake.edits.get(real?.id ?? 0)).toBe(1);
    expect(thread().at(-1)?.body).toContain("fake");
    expect(fake.edits.size).toBe(1);
  });

  it("does not remember a delivery id that cannot sit in a marker, and still edits", async () => {
    await channel.onPauseClosed(closedNotice("a b-->c", ref));
    expect(deliveriesOf(card()?.body ?? "")).toStrictEqual([]);
    expect(card()?.body).toContain("Closed (answered)");
  });
});

describe("a poll that passes over an answer its author took back", () => {
  it("logs it once for a pause, without the words, and not when they answered again", async () => {
    const entries: LogEntry[] = [];
    const client = await clientOver(fake);
    const logger = { write: (entry: LogEntry) => entries.push(entry) };
    const logged = new RefundChannel(client, client, logger, new VirtualClock());
    const { externalRef } = (await logged.send(sendAsk())) as { externalRef: string };
    const poll = () => logged.poll(pollAsk({ externalRef }));
    fake.add(THREAD, { login: "alice", body: "/approve" });
    await poll();
    expect(entries).toStrictEqual([]);

    fake.add(THREAD, { login: "alice", body: "secret talk\n\n> quoted" });
    expect(await poll()).toMatchObject({ kind: ChannelOutcomeKind.AwaitReply });
    await poll();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ level: LogLevel.Warn, code: "github.answer-taken-back" });
    expect(entries[0]?.message).toContain(PAUSE);
    expect(entries[0]?.message).not.toMatch(/secret|quoted|alice/u);

    const other = new RefundChannel(client, client, logger, new VirtualClock());
    fake.add(THREAD, { login: "alice", body: "/approve" });
    expect(await other.poll(pollAsk({ externalRef }))).toMatchObject({
      kind: ChannelOutcomeKind.Decided,
    });
    expect(entries).toHaveLength(1);
  });

  it("logs nothing of talk that took no answer back", async () => {
    const entries: LogEntry[] = [];
    const client = await clientOver(fake);
    const logger = { write: (entry: LogEntry) => entries.push(entry) };
    const logged = new RefundChannel(client, client, logger, new VirtualClock());
    const { externalRef } = (await logged.send(sendAsk())) as { externalRef: string };
    fake.add(THREAD, { login: "alice", body: "look\n\n> quoted" });
    await logged.poll(pollAsk({ externalRef }));
    expect(entries).toStrictEqual([]);
  });
});
