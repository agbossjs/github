import { ExecutionError, PauseError } from "@agboss/core";
import { VirtualClock } from "@agboss/core/testing";
import { minutes, seconds } from "@agboss/core/units";
import { beforeEach, describe, expect, it } from "vitest";
import { GitHubWebhook } from "../src/index.js";
import { ASKED_AT, PAUSE } from "./support/asks.js";
import { FakeApp } from "./support/fake-app.js";
import { FakeThread } from "./support/fake-thread.js";
import { FakeWriter } from "./support/fake-writer.js";
import { commentPayload, SECRET, signed, type CommentPayload } from "./support/webhook.js";

let app: FakeApp;
let writer: FakeWriter;
let thread: FakeThread;
let clock: VirtualClock;
let webhook: GitHubWebhook;
const open = (target?: string) => {
  const externalRef = "acme/ledger#7:comment:1500";
  const over = target === undefined ? {} : { target };
  app.pauses.splice(0, 1, {
    pauseId: PAUSE,
    tenantId: "t1",
    externalRef,
    channel: "refunds",
    ...over,
  });
};
const send = (over: CommentPayload) => webhook.handle(signed(commentPayload(over)));
/** What people were told, without the hidden mark: `@login text`. */
const told = async () => {
  await webhook.settled();
  return writer.said.map((one) => one.body.split("\n").slice(1).join("\n"));
};

beforeEach(() => {
  app = new FakeApp();
  writer = new FakeWriter();
  thread = new FakeThread(app);
  clock = new VirtualClock(ASKED_AT);
  const settings = { secrets: [SECRET], writer, reader: thread, channel: "refunds" };
  webhook = new GitHubWebhook(app, { ...settings, clock, botLogin: "agboss" });
  open();
});

const MORE = "@alice Nothing was recorded, because your comment has more than the answer.";
const CODE = "@alice Nothing was recorded, because I do not read code blocks.";
const MISSING_INPUT = "agboss-hold-missing-input";

describe("an answer with more below it is none, and the person is told how to write it", () => {
  it.each([
    ["words", "/approve\r\n\r\nno wait"],
    ["a code block", "/approve\r\n```\r\nbut only 50, not 5000\r\n```"],
    ["a quote", "/approve\r\n> only if finance agrees"],
    ["an HTML block", "/approve\r\n<pre>no, wait</pre>"],
    ["the old text of an e-mail", "/approve\r\n\r\nOn Monday bob wrote:\r\n> pay?"],
    ["a quote below words for the bot", "@agboss 50\r\n> 5000"],
  ])("%s", async (_name, body) => {
    expect(await send({ body })).toStrictEqual({ status: 202, result: "more-below" });
    expect(app.resumes).toStrictEqual([]);
    const [text = ""] = await told();
    expect(text).toContain(MORE);
    expect(text).toContain("`/approve <your reason>`");
    expect(text).toContain("delete the old message below");
  });

  it("other people's talk with a quote is passed over in silence, but for a request that waits for a value", async () => {
    const body = "5000\n> or less?";
    expect((await send({ body })).result).toBe("more-below");
    expect(await told()).toStrictEqual([]);
    open(MISSING_INPUT);
    await send({ body });
    expect(await told()).toHaveLength(1);
    expect(app.resumes).toStrictEqual([]);
  });
});

describe("a value in a code block is no answer, and the person is shown how to write it", () => {
  const block = '```json\r\n{"amount": 5}\r\n```';

  it.each([
    ["for the bot", `@agboss\r\n${block}`, undefined],
    ["for the request it names", `/answer ${PAUSE}\r\n${block}`, undefined],
    ["below a card that waits for a value", block, MISSING_INPUT],
  ])("%s", async (_name, body, target) => {
    open(target);
    expect(await send({ body })).toStrictEqual({ status: 202, result: "only-code" });
    expect(app.resumes).toStrictEqual([]);
    const [text = ""] = await told();
    expect(text).toContain(CODE);
    expect(text).toContain("\n\namount: 12");
  });

  it("any other is people's own talk", async () => {
    await send({ body: block });
    expect(await told()).toStrictEqual([]);
  });
});

describe("a person is told each new reason", () => {
  const uninterpretable = () => new PauseError.UninterpretableReply({ message: "x" });
  const held = () => new ExecutionError.Held({ message: "x" });
  const denied = () => new PauseError.PermissionDenied({ message: "no" });

  it("the same one once, and three of them at most", async () => {
    app.failures.push(uninterpretable(), uninterpretable(), held(), held(), denied());
    const answers = Array.from({ length: 5 }, (_, n) => `/answer ${PAUSE} ${String(n)}`);
    for (const body of [...answers, "/approve\nno"]) await send({ body });
    expect(await told()).toStrictEqual([
      "@alice I could not read that as an answer.",
      "@alice This request is on hold. Please answer again later.",
      "@alice You may not answer this request.",
    ]);
  });

  it("each person for themselves, and again when it could not be posted", async () => {
    app.failures.push(denied(), denied(), denied());
    writer.failures.push(new Error("rate limit"));
    await send({});
    await webhook.settled();
    await send({});
    await send({ login: "bob" });
    // the fake writer keeps the attempt that failed too
    expect((await told()).map((one) => one.split(" ")[0])).toStrictEqual([
      "@alice",
      "@alice",
      "@bob",
    ]);
  });

  it("in an outage everybody whose answer was lost is told, once", async () => {
    app.failures.push(new Error("down"), new Error("down"), new Error("down"));
    for (const login of ["alice", "bob", "alice"]) await send({ login });
    expect(await told()).toStrictEqual([
      "@alice We do not know whether your answer was saved. Look at the card before you answer again.",
      "@bob We do not know whether your answer was saved. Look at the card before you answer again.",
    ]);
  });
});

describe("a comment that is delivered again later counts only while it stands", () => {
  const redeliver = async (body: string, meanwhile: () => void, after = minutes(4)) => {
    app.failures.push(new Error("down"));
    const delivery = signed(commentPayload({ body }), { id: "d1" });
    expect((await webhook.handle(delivery)).status).toBe(500);
    await clock.advance(after);
    meanwhile();
    return webhook.handle(delivery);
  };
  const change = (over: object) => () => {
    thread.others.push({ id: 2000, body: "/approve", login: "alice", ...over });
  };
  const deleted = () => thread.deleted.add(2000);

  it.each([
    ["deleted", "/approve", deleted],
    ["deleted, though it names the request", `/approve ${PAUSE}`, deleted],
    ["edited", "/approve", change({ body: "/reject" })],
    ["edited and put back", "/approve", change({ isEdited: true })],
  ])("%s: nothing is recorded", async (_name, body, meanwhile) => {
    expect(await redeliver(body, meanwhile)).toStrictEqual({ status: 202, result: "withdrawn" });
    expect(app.taken).toStrictEqual([]);
  });

  it("at once after the failure: it is asked for too", async () => {
    expect((await redeliver("/approve", deleted, seconds(1))).result).toBe("withdrawn");
  });

  it("as it was: it is recorded", async () => {
    expect((await redeliver(`/approve ${PAUSE}`, () => undefined)).result).toBe("recorded");
  });

  it("GitHub does not say: nothing is recorded, and it may be sent again", async () => {
    const refuse = () => thread.failures.push(new Error("GitHub down"));
    expect((await redeliver(`/approve ${PAUSE}`, refuse)).status).toBe(500);
    expect(app.taken).toStrictEqual([]);
  });

  it("GitHub does not say, more than five minutes later: it is let go, and its writer told", async () => {
    const refuse = () => thread.failures.push(new Error("GitHub down"));
    const late = await redeliver(`/approve ${PAUSE}`, refuse, minutes(6));
    expect(late).toStrictEqual({ status: 200, result: "unconfirmed" });
    expect((await told()).at(-1)).toContain("We could not confirm your answer.");
    expect(app.taken).toStrictEqual([]);
  });

  it("a fresh one is not asked for: up to ten seconds, by a clock that may be behind GitHub's", async () => {
    // written five seconds after the clock's now
    await send({ body: `/approve ${PAUSE}` });
    expect(thread.requests).toStrictEqual([]);
    await clock.advance(seconds(15));
    await send({ body: `/approve ${PAUSE}`, commentId: 2001 });
    expect(thread.requests).toStrictEqual([]);
    await clock.advance(seconds(1));
    await send({ body: `/approve ${PAUSE}`, commentId: 2002 });
    expect(thread.requests).toHaveLength(1);
    expect(thread.requests[0]?.since?.getTime()).toBeLessThan(ASKED_AT.getTime());
  });
});
