import { PauseStatus } from "@agboss/core";
import { days } from "@agboss/core/units";
import { beforeEach, describe, expect, it } from "vitest";
import { GitHubApiError, GitHubWebhook, type GitHubWebhookListenerOptions } from "../src/index.js";
import { renderCard, updatedCard } from "../src/card.js";
import { openingOf } from "../src/marker.js";
import { replacedUpdate } from "../src/notice-update.js";
import { ASKED_AT, EARLIER, OTHER, PAUSE } from "./support/asks.js";
import { FakeApp, type FakePause } from "./support/fake-app.js";
import { CHANNEL_LOGIN, FakeThread } from "./support/fake-thread.js";
import { FakeWriter } from "./support/fake-writer.js";
import { commentPayload, SECRET, signed, type CommentPayload } from "./support/webhook.js";

/** Pay 50,000: the older request, card 1500. */
const OLDER = PAUSE;
/** Pay 10: the newer one, card 1800. */
const NEWER = OTHER;
/** A request nobody knows. */
const UNKNOWN = "1".repeat(32);
const NOTE = "<!-- agboss-note -->\n@alice ";
const NAME_IT = `${NOTE}Nothing was recorded for the channel "refunds": I cannot tell which of its requests you mean. Please name it: \`/approve <id>\`, \`/reject <id>\` or \`/answer <id> <your answer>\`, with the id on its card.`;

let app: FakeApp;
let writer: FakeWriter;
let thread: FakeThread;
/** A webhook as another instance, or the same after a restart, has it: with a memory of its own. */
const instance = (extra: Partial<GitHubWebhookListenerOptions> = {}): GitHubWebhook =>
  new GitHubWebhook(app, {
    secrets: [SECRET],
    channel: "refunds",
    writer,
    reader: thread,
    ...extra,
  });
const open = (pauseId: string, card: number, over: Partial<FakePause> = {}): void => {
  const externalRef = `acme/ledger#7:comment:${String(card)}`;
  app.pauses.push({ pauseId, tenantId: "t1", channel: "refunds", externalRef, ...over });
};
const change = (pauseId: string, over: Partial<FakePause>): void => {
  const at = app.pauses.findIndex((one) => one.pauseId === pauseId);
  app.pauses[at] = { pauseId, tenantId: "t1", ...app.pauses[at], ...over };
};
const send = (over: CommentPayload = {}, to = instance()) =>
  to.handle(signed(commentPayload(over)));
/** The open requests an answer reached: the core refuses a closed one itself. */
const recorded = (): readonly string[] => app.taken;
const said = async (over: CommentPayload = {}) => {
  const webhook = instance();
  const { result } = await send(over, webhook);
  await webhook.settled();
  return [result, ...writer.said.map((one) => one.body)];
};

/** The older request closed before the newer one was asked: the newer one is the only one that can be meant. */
const closeOlder = (over: Partial<FakePause> = {}): void => {
  change(OLDER, { status: PauseStatus.Resolved, closedAt: EARLIER, ...over });
};

beforeEach(() => {
  app = new FakeApp();
  writer = new FakeWriter();
  thread = new FakeThread(app);
  open(OLDER, 1500);
});

describe("a comment that names no request is for the nearest card above it, open or closed", () => {
  it("a delivery made again to another instance never approves the older request", async () => {
    closeOlder();
    open(NEWER, 1800);
    const delivery = signed(commentPayload(), { id: "same-delivery" });
    expect((await instance().handle(delivery)).result).toBe("recorded");
    change(NEWER, { status: PauseStatus.Resolved });
    change(OLDER, { status: PauseStatus.Pending });
    expect((await instance().handle(delivery)).status).toBe(202);
    expect(recorded()).toStrictEqual([NEWER]);
  });

  it.each([PauseStatus.Resolved, PauseStatus.Taken])(
    "a request that closed (%s) a moment before the comment, and the older one stays open: the person is asked to name one",
    async (status) => {
      open(NEWER, 1800, { status });
      expect(await said()).toStrictEqual(["unclear", NAME_IT]);
      expect(recorded()).toStrictEqual([]);
    },
  );

  it("free text below a closed request is for nobody: nothing is read, recorded or said", async () => {
    open(NEWER, 1800, { status: PauseStatus.Resolved });
    expect(await said({ body: "thanks!" })).toStrictEqual(["no-pause"]);
    expect(recorded()).toStrictEqual([]);
  });

  it("the only request of the thread is closed: a command is told so, free text costs no call to GitHub", async () => {
    change(OLDER, { status: PauseStatus.Cancelled });
    expect((await said({ body: "nice weather" }))[0]).toBe("no-pause");
    expect(thread.requests).toHaveLength(0);
    expect((await said())[0]).toBe("closed");
  });

  it("a thread with no card at all answers nothing and says nothing", async () => {
    expect(await said({ issue: 9 })).toStrictEqual(["no-pause"]);
  });

  it("reads the whole thread: the card of a request that just closed may not have been touched since", async () => {
    await send();
    expect(thread.requests).toStrictEqual([
      { issue: { owner: "acme", repo: "ledger", number: 7 } },
    ]);
  });

  it("the older request is still answered by its id", async () => {
    open(NEWER, 1800, { status: PauseStatus.Resolved });
    expect((await send({ body: `/approve ${OLDER}` })).result).toBe("recorded");
    expect(recorded()).toStrictEqual([OLDER]);
  });
});

describe("a comment that names no request, when more than one may be meant (agbossjs/agboss#1628, R2)", () => {
  /** The older request is over when the comment comes, and its card reads as `card` says. */
  const over = (card: Partial<FakePause>): void => {
    change(OLDER, { status: PauseStatus.Resolved, ...card });
    open(NEWER, 1800);
  };

  it("both are open: nothing is taken, and the person is asked to name one", async () => {
    open(NEWER, 1800);
    expect(await said()).toStrictEqual(["unclear", NAME_IT]);
    expect(recorded()).toStrictEqual([]);
    expect((await send({ body: `/approve ${OLDER}` })).result).toBe("recorded");
    expect(recorded()).toStrictEqual([OLDER]);
  });

  it("an answer in words is not lost in silence either, and is told once", async () => {
    open(NEWER, 1800);
    const webhook = instance();
    for (const commentId of [2000, 2001])
      expect((await send({ body: "yes, pay it", commentId }, webhook)).result).toBe("unclear");
    await webhook.settled();
    expect(writer.said.map((one) => one.body)).toStrictEqual([NAME_IT]);
  });

  it("the older one closed when the newer was asked, or just after: it may have been meant", async () => {
    over({ closedAt: ASKED_AT });
    expect(await said()).toStrictEqual(["unclear", NAME_IT]);
    change(OLDER, { closedAt: new Date(ASKED_AT.getTime() + 1) });
    expect((await send({ commentId: 2001 })).result).toBe("unclear");
    expect(recorded()).toStrictEqual([]);
  });

  it("the older one closed before the newer was asked: the newer is answered", async () => {
    over({ closedAt: EARLIER });
    expect((await send()).result).toBe("recorded");
    expect(recorded()).toStrictEqual([NEWER]);
  });

  it("the older one is over and its card does not say so yet: it may have been meant", async () => {
    over({});
    expect((await send()).result).toBe("unclear");
  });

  it.each([
    ["before the newer card was posted: the newer is answered", EARLIER, "recorded"],
    ["since: it may have been meant", ASKED_AT, "unclear"],
  ])("a closed card that does not say when was last edited %s", async (_name, editedAt, result) => {
    over({ isCardDeleted: true });
    const body = updatedCard(renderCard({ pauseId: OLDER, input: 1 }), replacedUpdate());
    const at = new Date("2026-01-05T08:00:00.000Z");
    thread.others.push({ id: 1500, body, login: CHANNEL_LOGIN, at, editedAt });
    expect((await send()).result).toBe(result);
  });

  it.each([
    [
      "never was a card (a CI report that is updated): the open request is answered",
      "LGTM",
      "recorded",
    ],
    [
      "was a card and lost its first line: it may have been meant",
      renderCard({ pauseId: OLDER, input: 1 }).replace(openingOf(OLDER), ""),
      "unclear",
    ],
  ])("an edited comment of the channel's account that %s", async (_name, body, result) => {
    const edited = { login: CHANNEL_LOGIN, isEdited: true };
    thread.others.push({ id: 1400, body, ...edited });
    expect((await send()).result).toBe(result);
  });

  it("another channel's open request on the thread, asked with the same account, may be meant too", async () => {
    closeOlder({ status: PauseStatus.Pending, channel: "payouts", closedAt: undefined });
    open(NEWER, 1800);
    expect((await send()).result).toBe("unclear");
  });
});

describe("when the thread and the application do not agree, nothing is approved and the person is asked to name the request", () => {
  it("the card of the newest open request was deleted", async () => {
    open(NEWER, 1800, { isCardDeleted: true });
    expect(await said()).toStrictEqual(["unclear", NAME_IT]);
  });

  it("the only card was deleted", async () => {
    change(OLDER, { isCardDeleted: true });
    expect((await said())[0]).toBe("unclear");
  });

  it("the channel's account wrote a card of no request this channel knows: it may be another channel's", async () => {
    thread.others.push({ id: 1900, body: openingOf(UNKNOWN), login: CHANNEL_LOGIN });
    expect(await said()).toStrictEqual(["unclear", NAME_IT]);
    expect(await said({ body: "nice weather" })).toStrictEqual(["unclear", NAME_IT]); // and says no more
    expect(recorded()).toStrictEqual([]);
  });

  it.each([
    ["names another request", openingOf(OLDER)],
    ["is no card any more", "LGTM"],
  ])("the card of a closed request was edited and %s", async (_name, cardBody) => {
    open(NEWER, 1800, { status: PauseStatus.Resolved, isCardDeleted: true });
    thread.others.push({ id: 1800, body: cardBody, login: CHANNEL_LOGIN, isEdited: true });
    expect(await said()).toStrictEqual(["unclear", NAME_IT]);
    expect(recorded()).toStrictEqual([]);
  });

  it("more comments claim to be cards than are looked up", async () => {
    const forge = (count: number): void => {
      thread.others.length = 0;
      for (let i = 0; i < count; i += 1)
        thread.others.push({ id: 1900 + i, body: openingOf(UNKNOWN) });
    };
    forge(21);
    expect((await send()).result).toBe("unclear");
    forge(20);
    expect((await send()).result).toBe("recorded");
  });

  it("a card written after the comment changes nothing", async () => {
    thread.others.push({ id: 2001, body: openingOf(UNKNOWN), login: CHANNEL_LOGIN });
    expect((await send()).result).toBe("recorded");
  });

  it("the thread has more comments than can be read; free text is told nothing", async () => {
    const tooMany = (): Error => new GitHubApiError("more comments than a listing reads", 200);
    thread.failures.push(tooMany(), tooMany());
    expect(await said({ body: "nice weather" })).toStrictEqual(["unclear"]);
    expect(await said()).toStrictEqual(["unclear", NAME_IT]);
  });

  it("GitHub does not answer: a failure, and the same delivery is handled when it comes again", async () => {
    thread.failures.push(new GitHubApiError("down", 502));
    const webhook = instance();
    const delivery = signed(commentPayload(), { id: "d1" });
    expect((await webhook.handle(delivery)).status).toBe(500);
    expect((await webhook.handle(delivery)).result).toBe("recorded");
  });
});

describe("only a comment the channel recorded as a request's card is one: what others write neither hides nor chooses a request", () => {
  beforeEach(() => {
    closeOlder();
    open(NEWER, 1800);
  });

  it.each([
    ["names a request nobody knows", openingOf(UNKNOWN)],
    ["names another request", openingOf(OLDER)],
    ["names the nearest request itself", openingOf(NEWER)],
    ["quotes a card", `> ${openingOf(OLDER)}\n> ### AGBoss needs an answer\n\nwhat is this?`],
    ["is the raw text of a card", `${openingOf(OLDER)}\n### AGBoss needs an answer`],
  ])("a person's comment after the card that %s", async (_name, body) => {
    thread.others.push({ id: 1900, body }, { id: 1901, body, login: "alice", isEdited: true });
    expect(await said()).toStrictEqual(["recorded"]);
    expect(recorded()).toStrictEqual([NEWER]);
  });

  it("a forged card below a closed request does not hide that it is closed", async () => {
    change(NEWER, { status: PauseStatus.Resolved });
    thread.others.push({ id: 1900, body: openingOf(OLDER) });
    expect((await said())[0]).toBe("already-answered");
    expect(recorded()).toStrictEqual([]);
  });

  it("the stored id decides, not the text: an open request's edited card is still its card", async () => {
    change(NEWER, { cardBody: openingOf(OLDER) });
    expect((await send()).result).toBe("recorded");
    expect(recorded()).toStrictEqual([NEWER]);
  });

  it("a closed request's card counts whatever account wrote it: the channel's token may have changed since", async () => {
    change(NEWER, { status: PauseStatus.Resolved, isCardDeleted: true });
    thread.others.push({ id: 1800, body: openingOf(NEWER), login: "agboss-app[bot]" });
    expect((await said())[0]).toBe("already-answered");
    expect(recorded()).toStrictEqual([]);
  });

  it("the channel's notes to people, and what its account's owner writes, are no cards", async () => {
    thread.others.push(
      { id: 1900, body: `${NOTE}hello`, login: CHANNEL_LOGIN, isEdited: true },
      { id: 1901, body: "looks fine to me", login: CHANNEL_LOGIN },
    );
    expect((await send()).result).toBe("recorded");
  });
});

describe("a comment answers one request, whatever instance it is delivered to", () => {
  it("never a second one, even when the card it was for is gone from the thread and the store", async () => {
    app.pauses.length = 0;
    open(NEWER, 1800);
    expect((await send()).result).toBe("recorded");
    app.pauses.length = 0; // its card too
    open(OLDER, 1500);
    expect(await said()).toStrictEqual(["unclear", NAME_IT]);
    expect(recorded()).toStrictEqual([NEWER]);
    expect((await send({ commentId: 2001 })).result).toBe("recorded"); // a new comment is a new answer
    expect(recorded()).toStrictEqual([NEWER, OLDER]);
  });

  it("the same one again after a failure, also when the other request was refused to it in between", async () => {
    app.pauses.length = 0;
    open(NEWER, 1800);
    app.failures.push(new Error("store down"));
    expect((await send()).status).toBe(500);
    app.pauses.length = 0;
    open(OLDER, 1500);
    expect((await send()).result).toBe("unclear");
    app.pauses.length = 0;
    open(NEWER, 1800);
    expect((await send()).result).toBe("recorded");
    expect(recorded()).toStrictEqual([NEWER]);
  });

  it("two deliveries at once are bound to the same request", async () => {
    const results = await Promise.all([send(), send()]);
    expect(results.map((one) => one.result)).toStrictEqual(["recorded", "recorded"]);
  });

  it("a store that cannot say what the comment answered is a failure, and nothing is recorded", async () => {
    app.limits.failures.push(new Error("store down"));
    expect((await send()).status).toBe(500);
    expect(recorded()).toStrictEqual([]);
  });

  it("is remembered for a week, by the thread in any case, and never with the id that may answer", async () => {
    await send({ owner: "ACME" });
    expect(app.limits.keys[0]).toMatch(/^github:comment:acme\/ledger#7:2000$/u);
    expect(app.limits.keys.join(" ")).not.toContain(PAUSE);
    closeOlder();
    open(NEWER, 1800);
    await app.clock.advance(days(6));
    expect((await send()).result).toBe("unclear");
    await app.clock.advance(days(1));
    expect((await send()).result).toBe("recorded");
  });
});

describe("a request whose card's reference is not stored yet", () => {
  it("is a failure the person is told of, and the same delivery is taken when it comes again", async () => {
    app.pauses.length = 0;
    app.pauses.push({ pauseId: OLDER, tenantId: "t1", channel: "refunds" });
    thread.others.push({ id: 1500, body: openingOf(OLDER), login: CHANNEL_LOGIN });
    const webhook = instance();
    for (const body of ["/approve", `/approve ${OLDER}`]) {
      const delivery = signed(commentPayload({ body }), { id: body });
      const before = { ...app.pauses[0], pauseId: OLDER, tenantId: "t1" };
      expect((await webhook.handle(delivery)).status).toBe(500);
      change(OLDER, { externalRef: "acme/ledger#7:comment:1500" });
      expect((await webhook.handle(delivery)).result).toBe("recorded");
      app.pauses[0] = before;
    }
  });

  it("a comment that found no request is not remembered as handled", async () => {
    const [older] = app.pauses.splice(0, 1);
    const webhook = instance();
    const delivery = signed(commentPayload(), { id: "d1" });
    expect((await webhook.handle(delivery)).result).toBe("no-pause");
    if (older !== undefined) app.pauses.push(older);
    expect((await webhook.handle(delivery)).result).toBe("recorded");
  });
});

describe("what GitHub delivers", () => {
  it("lines that end in CR LF, as its web form writes them: a command keeps its reason", async () => {
    await send({ body: "> Thanks\r\n\r\n/approve looks good\r\n\r\n" });
    expect(app.resumes[0]?.request).toStrictEqual({
      pauseId: OLDER,
      decision: { approved: true, reason: "looks good" },
    });
  });

  it("a command with more lines is no answer", async () => {
    const body = "/approve\r\n\r\nNo wait, do not pay";
    expect((await send({ body })).result).toBe("more-below");
    expect(app.resumes).toStrictEqual([]);
  });

  it("a command whose words name another request answers neither", async () => {
    expect((await send({ body: `/approve the one with id ${"f".repeat(32)}` })).result).toBe(
      "unclear",
    );
    expect(app.resumes).toStrictEqual([]);
  });

  it("a comment an app wrote with a person's token is not that person's answer", async () => {
    const payload = JSON.parse(commentPayload()) as { comment: object };
    payload.comment = { ...payload.comment, performed_via_github_app: { id: 1, slug: "agent" } };
    expect((await instance().handle(signed(JSON.stringify(payload)))).result).toBe("refused");
    payload.comment = { ...payload.comment, performed_via_github_app: null };
    expect((await instance().handle(signed(JSON.stringify(payload)))).result).toBe("recorded");
  });
});
