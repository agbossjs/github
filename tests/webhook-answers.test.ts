import {
  ConfigError,
  ExecutionError,
  LimitError,
  PauseClosedReason,
  PauseError,
  PauseStatus,
  ValidationError,
} from "@agboss/core";
import { usd } from "@agboss/core/units";
import { VirtualClock } from "@agboss/core/testing";
import { FakeTransportApp } from "@agboss/core/testing/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import { renderCard } from "../src/card.js";
import type { GitHubWebhookSettings } from "../src/github-webhook.js";
import { GitHubWebhook, githubWebhookListener, type GitHubWebhookApp } from "../src/index.js";
import { OTHER, PAUSE } from "./support/asks.js";
import { FakeApp } from "./support/fake-app.js";
import { FakeThread } from "./support/fake-thread.js";
import { FakeWriter } from "./support/fake-writer.js";
import { post, serve } from "./support/http.js";
import { THREAD } from "./support/target.js";
import { commentPayload, SECRET, signed, type CommentPayload } from "./support/webhook.js";

const CARD = "acme/ledger#7:comment:1500";
const NOTE = "<!-- agboss-note -->\n@alice ";
const NAME_IT = `${NOTE}Nothing was recorded for the channel "refunds": I cannot tell which of its requests you mean. Please name it: \`/approve <id>\`, \`/reject <id>\` or \`/answer <id> <your answer>\`, with the id on its card.`;

const SETTINGS = {
  secrets: [SECRET],
  clock: new VirtualClock(),
  writer: new FakeWriter(),
  reader: new FakeThread(new FakeApp()),
  channel: "refunds",
};

let app: FakeApp;
let writer: FakeWriter;
let thread: FakeThread;
let errors: unknown[];
let webhook: GitHubWebhook;

const build = (extra: Partial<GitHubWebhookSettings> = {}): GitHubWebhook =>
  new GitHubWebhook(app, {
    secrets: [SECRET],
    clock: new VirtualClock(),
    writer,
    reader: thread,
    channel: "refunds",
    onError: (error) => errors.push(error),
    ...extra,
  });
const send = (over: CommentPayload = {}, to = webhook) => to.handle(signed(commentPayload(over)));
/** What people were told, once it was all said. */
const told = async () => {
  await webhook.settled();
  return writer.said.map((one) => one.body);
};
const deferred = () => {
  let release: () => void = () => undefined;
  const until = new Promise<void>((resolve) => (release = resolve));
  return { until, release };
};

beforeEach(() => {
  app = new FakeApp();
  writer = new FakeWriter();
  thread = new FakeThread(app);
  errors = [];
  app.pauses.push({ pauseId: PAUSE, tenantId: "t1", externalRef: CARD, channel: "refunds" });
  webhook = build();
});

describe("the application the webhook starts on", () => {
  it.each([
    ["the webhook", (one: GitHubWebhookApp) => new GitHubWebhook(one, SETTINGS)],
    [
      "the listener",
      (one: GitHubWebhookApp) => githubWebhookListener(one, { ...SETTINGS, secret: SECRET }),
    ],
  ])("%s refuses one whose recorded answers nobody continues, and a wrapper", (_name, start) => {
    const idle = new FakeTransportApp(undefined, { unansweredWhy: "no worker shares its stores" });
    expect(() => start(idle)).toThrow(ConfigError.Option);
    const wrapper = {
      enqueueResume: idle.enqueueResume.bind(idle),
      resolve: idle.resolve.bind(idle),
    };
    expect(() => start(wrapper)).toThrow("not an application instance");
  });
});

const closed = { pauseId: PAUSE, tenantId: "t1" };
const ANSWERED = "This request was already answered.";
const GONE = "This request is closed.";
const UNFIT = "This request does not take that answer.";

describe("a refusal that no redelivery can mend is acknowledged, and the person is told why", () => {
  it.each([
    [
      "Closed, for it was answered",
      new PauseError.Closed({ ...closed, reason: PauseClosedReason.Answered }),
      200,
      "already-answered",
      ANSWERED,
    ],
    [
      "Closed, for it expired",
      new PauseError.Closed({ ...closed, reason: PauseClosedReason.Expired }),
      200,
      "closed",
      GONE,
    ],
    [
      "Held",
      new ExecutionError.Held({ message: "x" }),
      200,
      "on-hold",
      "This request is on hold. Please answer again later.",
    ],
    [
      "LimitError",
      new LimitError.Steps({
        message: "x",
        path: ["wf"],
        spentUsd: usd(0),
        limit: 1,
        actual: 2,
        workflow: "wf",
      }),
      200,
      "limit-reached",
      "Your answer was not recorded: this run has reached one of its limits.",
    ],
    ["UnknownPause", new PauseError.UnknownPause({ message: "x" }), 200, "closed", GONE],
    [
      "UninterpretableReply",
      new PauseError.UninterpretableReply({ message: "x" }),
      200,
      "uninterpretable",
      "I could not read that as an answer.",
    ],
    [
      "UninterpretableReply that knows what it waits for",
      new PauseError.UninterpretableReply({
        message: "x",
        expected: "a plain value: <whole number>",
      }),
      200,
      "uninterpretable",
      // in a fence: GitHub would drop <whole number> as an unknown tag
      "I could not read that as an answer. Please write:\n\n```text\na plain value: <whole number>\n```",
    ],
    [
      "ChannelInterpreterMissing",
      new PauseError.ChannelInterpreterMissing({ message: "x" }),
      200,
      "uninterpretable",
      "I could not read that as an answer.",
    ],
    [
      "DtoInvalid",
      new ValidationError.DtoInvalid({ message: "x", dto: "D", issues: [] }),
      200,
      "not-taken",
      UNFIT,
    ],
    [
      "PermissionDenied",
      new PauseError.PermissionDenied({ message: "x" }),
      200,
      "refused",
      "You may not answer this request.",
    ],
    [
      "WrongRespondent",
      new PauseError.WrongRespondent({ message: "x" }),
      200,
      "refused",
      "You may not answer this request.",
    ],
  ])("%s", async (_name, failure, status, result, text) => {
    app.failures.push(failure);
    expect(await send()).toStrictEqual({ status, result });
    expect(await told()).toStrictEqual([`${NOTE}${text}`]);
    expect(writer.said[0]?.issue).toStrictEqual(THREAD);
    expect(errors).toStrictEqual([]);
  });

  it("a command that names a closed pause of its thread is told so", async () => {
    app.pauses.push({
      pauseId: OTHER,
      tenantId: "t1",
      externalRef: CARD,
      status: PauseStatus.Resolved,
      channel: "refunds",
    });
    expect((await send({ body: `/approve ${OTHER}` })).result).toBe("already-answered");
    expect(await told()).toStrictEqual([`${NOTE}${ANSWERED}`]);
  });

  it("says nothing for an answer that was recorded, a pause of nobody's, or a person not heard", async () => {
    await send();
    await send({ body: `/approve ${"1".repeat(32)}` });
    await send({ issue: 9 });
    await send({ association: "NONE" });
    expect(await told()).toStrictEqual([]);
  });

  it("a comment that cannot be posted is told to onError and changes nothing", async () => {
    app.failures.push(new PauseError.UnknownPause({ message: "x" }));
    writer.failures.push(new Error("rate limit"));
    expect((await send()).status).toBe(200);
    await webhook.settled();
    expect(errors).toStrictEqual([new Error("rate limit")]);
  });

  it("does not hold the delivery until the comment is posted; settled() waits for it", async () => {
    const { until, release } = deferred();
    writer.createComment = () => until.then(() => ({ id: 1 }));
    app.failures.push(new PauseError.UnknownPause({ message: "x" }));
    expect((await send()).status).toBe(200);
    let isSettled = false;
    const settled = webhook.settled().then(() => (isSettled = true));
    await new Promise((resolve) => setImmediate(resolve));
    expect(isSettled).toBe(false);
    release();
    await settled;
  });
});

const UNREADABLE = "I could not read that as an answer.";
const unreadable = () => new PauseError.UninterpretableReply({ message: "x" });
/** A comment as GitHub's "Quote reply" writes it. */
const quoted = (text: string) => text.replace(/^/gmu, "> ");

describe("free text on a busy thread: only a comment meant for the bot gets a public answer", () => {
  it.each([
    ["quotes the ask", `${quoted("### AGBoss needs an answer")}\n\nabout twelve`],
    ["mentions the bot", "@agboss-bot about twelve"],
    ["names the ask's id", `${PAUSE}: about twelve`],
  ])("one that %s and cannot be read is told so", async (_name, body) => {
    app.failures.push(unreadable());
    const verdict = await send({ body }, (webhook = build({ botLogin: "agboss-bot[bot]" })));
    expect(verdict).toStrictEqual({ status: 200, result: "uninterpretable" });
    expect(await told()).toStrictEqual([`${NOTE}${UNREADABLE}`]);
  });

  it.each([
    ["cannot be read", unreadable(), 200, "uninterpretable"],
    [
      "is a stranger's to the ask",
      new PauseError.PermissionDenied({ message: "x" }),
      200,
      "refused",
    ],
    ["comes while the run is held", new ExecutionError.Held({ message: "x" }), 200, "on-hold"],
  ])("any other that %s is passed over in silence", async (_name, failure, status, result) => {
    app.failures.push(failure);
    expect(await send({ body: "nice work, thanks" })).toStrictEqual({ status, result });
    expect(await told()).toStrictEqual([]);
  });

  it("is still an answer when it can be read: nobody has to address the bot", async () => {
    expect((await send({ body: "yes, pay it" })).result).toBe("recorded");
    expect(app.resumes[0]?.request).toStrictEqual({ pauseId: PAUSE, reply: "yes, pay it" });
  });
});

describe("two asks on one thread", () => {
  it("a command below a quote of the older card answers neither: a quote chooses no request", async () => {
    app.pauses.push({
      pauseId: OTHER,
      tenantId: "t2",
      externalRef: "acme/ledger#7:comment:1800",
      channel: "refunds",
    });
    const card = renderCard({ pauseId: PAUSE, input: { amount: 12 } }).replace(/<!--.*?-->/gu, "");
    expect((await send({ body: `${quoted(card.trim())}\n\n/approve` })).result).toBe("unclear");
    expect(app.resumes).toStrictEqual([]);
  });

  it("a question below a quoted answer line is the question alone", async () => {
    await send({ body: "> amount: 12\r\n\r\nwhy so much?" });
    expect(app.resumes[0]?.request).toStrictEqual({ pauseId: PAUSE, reply: "why so much?" });
    expect((await send({ body: "> amount: 12" })).result).toBe("no-answer");
    expect(app.resumes).toHaveLength(1);
  });
});

const LOST = `${NOTE}We do not know whether your answer was saved. Look at the card before you answer again.`;
const down = () => new Error("store down");

describe("an answer that is lost for a reason of ours is never lost in silence, nor told over and over", () => {
  it("plain talk is told too, once for the ask however many comments fail", async () => {
    app.failures.push(down(), down(), down());
    for (const body of ["ten", "/approve", "or eleven"])
      expect((await send({ body })).status).toBe(500);
    expect(await told()).toStrictEqual([LOST]);
  });

  it("once for each ask", async () => {
    app.pauses.push({ pauseId: OTHER, tenantId: "t1", externalRef: CARD, channel: "refunds" });
    app.failures.push(down(), down());
    await send({ body: `/approve ${PAUSE}` });
    await send({ body: `/approve ${OTHER}`, commentId: 2001 });
    expect(await told()).toStrictEqual([LOST, LOST]);
  });

  it("again in the next outage, which starts after an answer was recorded", async () => {
    app.pauses.push({ pauseId: OTHER, tenantId: "t1", externalRef: CARD, channel: "refunds" });
    app.failures.push(down());
    await send({ body: `/approve ${PAUSE}` });
    await send({ body: `/approve ${OTHER}`, commentId: 2001 });
    app.failures.push(down());
    await send({ body: `/approve ${PAUSE}` });
    expect(await told()).toStrictEqual([LOST, LOST]);
  });

  it("a word that could not be posted is said at the next failure", async () => {
    app.failures.push(down(), down(), down());
    writer.failures.push(new Error("GitHub down"));
    // the fake writer keeps every attempt: the first failed, the second is posted, and there is no third
    for (const attempts of [1, 2, 2]) {
      await send({ body: "ten" });
      expect(await told()).toHaveLength(attempts);
    }
  });

  it("when even the pause could not be looked up, a comment for the bot is told, once for the thread", async () => {
    app.findPauses = () => Promise.reject(down());
    webhook = build({ botLogin: "agboss-bot[bot]" });
    for (const body of ["/approve", "@agboss-bot ten", "> AGBoss needs an answer\n\nten"])
      expect((await send({ body })).status).toBe(500);
    expect(await told()).toStrictEqual([LOST]);
    await send({ body: "/approve", issue: 9 });
    expect(await told()).toStrictEqual([LOST, LOST]);
    await send({ body: `> Request id: ${PAUSE}\n\nwhy?`, issue: 11 });
    expect(await told()).toStrictEqual([LOST, LOST, LOST]);
    await send({ body: "nice weather", issue: 10 });
    expect(await told()).toHaveLength(3);
  });
});

describe("an answer that could not be recorded", () => {
  it("is a 500, and the person is told to look at the card, for GitHub does not send it again by itself", async () => {
    app.failures.push(new Error("store down"));
    expect((await send()).status).toBe(500);
    expect(await told()).toStrictEqual([
      `${NOTE}We do not know whether your answer was saved. Look at the card before you answer again.`,
    ]);
  });

  it("a comment whose pause could not be looked up is a 500 and told nothing: it may be for nobody", async () => {
    app.findPauses = () => Promise.reject(new Error("store down"));
    expect((await send({ body: "nice weather" })).status).toBe(500);
    expect(await told()).toStrictEqual([]);
  });

  it("fails a second copy of the delivery in flight too, and the next one is handled", async () => {
    const { until, release } = deferred();
    const record = app.enqueueResume.bind(app);
    app.enqueueResume = async (request, options) => {
      await until;
      return record(request, options);
    };
    app.failures.push(new Error("store down"));
    const request = signed(commentPayload(), { id: "d1" });
    const both = [webhook.handle(request), webhook.handle(request)];
    release();
    expect((await Promise.all(both)).map((one) => one.status)).toStrictEqual([500, 500]);
    expect((await webhook.handle(request)).result).toBe("recorded");
  });
});

describe("two channels and two tenants on one thread", () => {
  beforeEach(() => {
    app.pauses.push({
      pauseId: OTHER,
      tenantId: "t2",
      externalRef: "acme/ledger#7:comment:1800",
      channel: "payouts",
    });
  });

  it.each([false, true])(
    "each webhook answers only its channel's pause: the nearest card's, and one comment never both (a listing that does not filter: %s)",
    async (isSloppy) => {
      app.isSloppy = isSloppy;
      const refunds = build({ channel: "refunds" });
      expect((await send({ body: `/approve ${OTHER}` }, refunds)).result).toBe("no-pause");
      await send({}, refunds); // the nearest card is the other channel's
      await send({}, build({ channel: "payouts" })); // and the first request is open too
      expect(app.resumes).toStrictEqual([]);
      await send({ body: `/approve ${OTHER}`, commentId: 1850 }, build({ channel: "payouts" }));
      await send({ commentId: 1700 }, refunds);
      expect(app.resumes.map((one) => [one.request.pauseId, one.options?.tenantId])).toStrictEqual([
        [OTHER, "t2"],
        [PAUSE, "t1"],
      ]);
    },
  );

  it("answers none when two open pauses claim the newest card", async () => {
    app.pauses.length = 0;
    for (const digit of ["8", "9"])
      app.pauses.push({
        pauseId: digit.repeat(32),
        tenantId: `t${digit}`,
        externalRef: "acme/ledger#7:comment:1800",
        channel: "refunds",
      });
    expect((await send({ body: "yes, pay it", commentId: 2001 })).result).toBe("unclear");
    expect(thread.requests).toStrictEqual([]);
    expect(await told()).toStrictEqual([]);
    expect((await send()).result).toBe("unclear");
    expect(app.resumes).toStrictEqual([]);
  });

  it("asks to name the request when free text sits below two different open cards", async () => {
    app.pauses.push(
      {
        pauseId: "7".repeat(32),
        tenantId: "t7",
        externalRef: CARD,
        channel: "refunds",
      },
      {
        pauseId: "8".repeat(32),
        tenantId: "t8",
        externalRef: "acme/ledger#7:comment:1900",
        channel: "refunds",
      },
    );
    expect((await send({ body: "yes, pay it", commentId: 2002 })).result).toBe("unclear");
    expect(await told()).toStrictEqual([NAME_IT]);
    expect(
      (
        await send({
          body: `> Request id: ${PAUSE.toUpperCase()}\n\nwhy?`,
          commentId: 2003,
          login: "bob",
        })
      ).result,
    ).toBe("unclear");
    expect(await told()).toStrictEqual([NAME_IT, NAME_IT.replace("@alice", "@bob")]);
    expect(app.resumes).toStrictEqual([]);
  });

  it("tells onError without requiring onUnsaid, and re-checks a fresh comment once failed", async () => {
    const { PersonTeller } = await import("../src/person-teller.js");
    const { StandingComment } = await import("../src/standing-comment.js");
    const seenErrors: unknown[] = [];
    const boom = new Error("post failed");
    const teller = new PersonTeller({ createComment: () => Promise.reject(boom) }, (error) =>
      seenErrors.push(error),
    );
    teller.tell({ issue: THREAD, login: "alice" }, "hi");
    await teller.settled();
    expect(seenErrors).toStrictEqual([boom]);

    const clock = new VirtualClock(new Date("2026-01-05T09:00:00Z"));
    const standing = new StandingComment(thread, clock);
    const comment = {
      id: 2000,
      body: "yes",
      login: "alice",
      authorType: "User",
      association: "MEMBER",
      createdAt: "2026-01-05T09:00:00Z",
      updatedAt: "2026-01-05T09:00:00Z",
      isViaApp: false,
    };
    standing.failed(THREAD, 2000);
    thread.others.push(comment);
    expect(await standing.holds(THREAD, comment)).toBe(true);
    expect(thread.requests[0]?.since?.toISOString()).toBe("2026-01-05T08:59:00.000Z");
    expect(await standing.holds(THREAD, { ...comment, id: 2001 })).toBe(true);
    expect(thread.requests).toHaveLength(1);
  });

  it("answers none when the open pauses are too many to read: the newest card may be among the rest", async () => {
    app.pageSize = 1;
    for (let i = 0; i < 20; i += 1)
      app.pauses.push({ pauseId: String(i).padStart(32, "7"), tenantId: "t1", channel: "refunds" });
    expect((await send()).result).toBe("unclear");
    expect((await send({ body: `/approve ${PAUSE}` })).result).toBe("recorded");
  });
});

describe("the channel's own comments, written with a personal token, come back as a person's", () => {
  it.each([
    ["a card", renderCard({ pauseId: OTHER, input: { amount: 1 } })],
    ["a word to a person", `${NOTE}I could not read that as an answer.`],
  ])("%s answers no pause above it", async (_name, body) => {
    expect((await send({ body })).result).toBe("no-answer");
    expect(app.resumes).toStrictEqual([]);
    expect(await told()).toStrictEqual([]);
  });
});

describe("the listener", () => {
  it("settles once the people have been told", async () => {
    const { until, release } = deferred();
    writer.createComment = () => until.then(() => ({ id: 1 }));
    app.failures.push(new PauseError.UnknownPause({ message: "x" }));
    const clock = new VirtualClock();
    const listener = githubWebhookListener(app, {
      secret: SECRET,
      clock,
      writer,
      reader: thread,
      channel: "refunds",
    });
    const server = await serve(listener.handle);
    try {
      expect((await post(server.url, signed(commentPayload()))).status).toBe(200);
      let isSettled = false;
      const settled = listener.settled().then(() => (isSettled = true));
      await new Promise((resolve) => setImmediate(resolve));
      expect(isSettled).toBe(false);
      release();
      await settled;
    } finally {
      await server.stop();
    }
  });
});
