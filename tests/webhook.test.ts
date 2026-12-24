import { PauseClosedReason, PauseError, PauseStatus } from "@agboss/core";
import { VirtualClock } from "@agboss/core/testing";
import { days } from "@agboss/core/units";
import { beforeEach, describe, expect, it } from "vitest";
import { GitHubWebhook } from "../src/index.js";
import { EARLIER, PAUSE, OTHER } from "./support/asks.js";
import { FakeApp } from "./support/fake-app.js";
import { commentPayload, SECRET, signed } from "./support/webhook.js";
import { FakeThread } from "./support/fake-thread.js";
import { FakeWriter } from "./support/fake-writer.js";

let app: FakeApp;
let webhook: GitHubWebhook;
const errors: unknown[] = [];

const CARD_REF = "acme/ledger#7:comment:1500";

beforeEach(() => {
  errors.length = 0;
  app = new FakeApp();
  app.pauses.push({ pauseId: PAUSE, tenantId: "t1", externalRef: CARD_REF });
  webhook = new GitHubWebhook(app, {
    writer: new FakeWriter(),
    reader: new FakeThread(app),
    channel: "github",
    secrets: [SECRET],
    clock: new VirtualClock(),
    onError: (error) => errors.push(error),
  });
});

const send = (body: string, delivery = {}) => webhook.handle(signed(body, delivery));

describe("the signature", () => {
  it("is checked before anything: a forged, a tampered, a missing and a malformed one are 401 and nothing is read", async () => {
    const good = signed(commentPayload());
    const results = await Promise.all([
      webhook.handle(signed(commentPayload(), { secret: "not-the-secret" })),
      webhook.handle({ ...good, body: `${good.body} ` }),
      webhook.handle({ headers: { "x-github-delivery": "d" }, body: good.body }),
      webhook.handle({ ...good, headers: { ...good.headers, "x-hub-signature-256": "sha256=ab" } }),
      webhook.handle({
        ...good,
        headers: { ...good.headers, "x-hub-signature-256": `sha1=${"a".repeat(40)}` },
      }),
      webhook.handle(signed("not json at all", { secret: "x" })),
    ]);
    expect(results.map((one) => one.status)).toStrictEqual([401, 401, 401, 401, 401, 401]);
    expect(app.queries).toStrictEqual([]);
    expect(app.resumes).toStrictEqual([]);
  });

  it("does not remember the delivery id of an unsigned request, so a valid one with that id is not a replay", async () => {
    await webhook.handle(signed(commentPayload(), { id: "same", secret: "wrong" }));
    expect((await send(commentPayload(), { id: "same" })).status).toBe(200);
  });

  it("covers the bytes as they arrived, not a parsed body", async () => {
    const body = `${commentPayload()}\n`;
    expect((await send(body)).status).toBe(200);
    const spaced = signed(body);
    expect((await webhook.handle({ ...spaced, body: body.replace("{", "{ ") })).status).toBe(401);
  });

  it("takes headers of any case, as an HTTP stack may hand them", async () => {
    const request = signed(commentPayload());
    const shouted = Object.fromEntries(
      Object.entries(request.headers).map(([key, value]) => [key.toUpperCase(), value]),
    );
    expect((await webhook.handle({ ...request, headers: shouted })).status).toBe(200);
  });

  it("is refused to be built without a secret", () => {
    expect(
      () =>
        new GitHubWebhook(app, {
          writer: new FakeWriter(),
          reader: new FakeThread(app),
          channel: "github",
          secrets: [],
          clock: new VirtualClock(),
        }),
    ).toThrow(TypeError);
    expect(
      () =>
        new GitHubWebhook(app, {
          writer: new FakeWriter(),
          reader: new FakeThread(app),
          channel: "github",
          secrets: [""],
          clock: new VirtualClock(),
        }),
    ).toThrow(TypeError);
  });

  it("takes the application's Clock when none is given", async () => {
    const { clock } = app;
    const own = new GitHubWebhook(app, {
      writer: new FakeWriter(),
      reader: new FakeThread(app),
      channel: "github",
      secrets: [SECRET],
    });
    const request = signed(commentPayload(), { id: "d1" });
    await own.handle(request);
    expect((await own.handle(request)).result).toBe("replayed");
    await clock.advance(days(2)); // past the ledger's age, on that clock
    expect((await own.handle(request)).result).toBe("recorded");
  });

  it("accepts either of two secrets while one is rotated out", async () => {
    const rotating = new GitHubWebhook(app, {
      writer: new FakeWriter(),
      reader: new FakeThread(app),
      channel: "github",
      secrets: ["old", SECRET],
      clock: new VirtualClock(),
    });
    expect((await rotating.handle(signed(commentPayload(), { secret: "old" }))).status).toBe(200);
  });
});

describe("a delivery", () => {
  it("needs GitHub's delivery id", async () => {
    expect((await send(commentPayload(), { id: null })).status).toBe(400);
    expect((await send(commentPayload(), { id: "" })).status).toBe(400);
    expect((await send(commentPayload(), { id: "x".repeat(129) })).status).toBe(400);
    expect(app.resumes).toStrictEqual([]);
  });

  it("is acknowledged when it is a replay: the same id is recorded once", async () => {
    const request = signed(commentPayload(), { id: "d1" });
    expect(await webhook.handle(request)).toStrictEqual({ status: 200, result: "recorded" });
    expect(await webhook.handle(request)).toStrictEqual({ status: 200, result: "replayed" });
    expect(app.resumes).toHaveLength(1);
  });

  it("joins the first while that is still being handled", async () => {
    const request = signed(commentPayload(), { id: "d1" });
    const [first, second] = await Promise.all([webhook.handle(request), webhook.handle(request)]);
    expect([first.result, second.result]).toStrictEqual(["recorded", "replayed"]);
    expect(app.resumes).toHaveLength(1);
  });

  it("is run again when GitHub redelivers one that failed with a server error", async () => {
    app.failures.push(new Error("store down"));
    const request = signed(commentPayload(), { id: "d1" });
    expect(await webhook.handle(request)).toStrictEqual({ status: 500, result: "failed" });
    expect(errors).toHaveLength(1);
    expect(await webhook.handle(request)).toStrictEqual({ status: 200, result: "recorded" });
  });

  it("is told with `ping`, and ignored for any other event or action", async () => {
    expect(await send("{}", { event: "ping" })).toStrictEqual({ status: 200, result: "pong" });
    expect((await send("{}", { event: "push" })).status).toBe(202);
    for (const action of ["edited", "deleted"])
      expect(await send(commentPayload({ action }))).toStrictEqual({
        status: 202,
        result: "ignored-action",
      });
    expect(app.resumes).toStrictEqual([]);
  });

  it("is refused when its JSON is broken or is not an issue comment", async () => {
    expect(await send("{nope")).toStrictEqual({ status: 400, result: "not-json" });
    expect(await send(JSON.stringify({ action: "created" }))).toStrictEqual({
      status: 400,
      result: "malformed",
    });
    expect(app.resumes).toStrictEqual([]);
  });
});

describe("a comment", () => {
  it("answers the pause as the verified commenter, in the pause's tenant, once", async () => {
    expect(await send(commentPayload({ body: "/reject too risky" }))).toStrictEqual({
      status: 200,
      result: "recorded",
    });
    expect(app.resumes).toStrictEqual([
      {
        request: { pauseId: PAUSE, decision: { approved: false, reason: "too risky" } },
        options: { tenantId: "t1", actor: { id: "alice" } },
      },
    ]);
  });

  it("answers with its free text as a reply for the interpreter", async () => {
    await send(commentPayload({ body: "half of it, please" }));
    expect(app.resumes[0]?.request).toStrictEqual({ pauseId: PAUSE, reply: "half of it, please" });
  });

  it("finds the pause by the id it names in one lookup, in every tenant", async () => {
    await send(commentPayload({ body: `/approve ${PAUSE}` }));
    expect(app.queries[0]).toStrictEqual({ pauseId: PAUSE, channel: "github" });
    expect(app.resumes[0]?.options).toMatchObject({ tenantId: "t1" });
  });

  it("finds the pause with no id as the one whose card is the newest above the comment", async () => {
    const first = { pauseId: PAUSE, tenantId: "t1", externalRef: CARD_REF };
    app.pauses.push({ pauseId: OTHER, tenantId: "t2", externalRef: "acme/ledger#7:comment:1800" });
    app.pauses.push({
      pauseId: "1".repeat(32),
      tenantId: "t3",
      externalRef: "acme/ledger#8:comment:1900",
    });
    app.pauses.push({ pauseId: "2".repeat(32), tenantId: "t4" });
    await send(commentPayload({ commentId: 1700 }));
    app.pauses[0] = { ...first, status: PauseStatus.Resolved, closedAt: EARLIER };
    await send(commentPayload({ commentId: 1850 }));
    await send(commentPayload({ commentId: 1400 }));
    expect(app.resumes.map((one) => [one.request.pauseId, one.options?.tenantId])).toStrictEqual([
      [PAUSE, "t1"],
      [OTHER, "t2"],
    ]);
  });

  it("follows the listing's pages", async () => {
    app.pageSize = 1;
    app.pauses.unshift({
      pauseId: "3".repeat(32),
      tenantId: "t9",
      externalRef: "acme/other#1:comment:5",
    });
    app.pauses.unshift({
      pauseId: "4".repeat(32),
      tenantId: "t9",
      externalRef: "acme/other#2:comment:5",
    });
    await send(commentPayload({ commentId: 2000 }));
    expect(app.resumes[0]?.request.pauseId).toBe(PAUSE);
    expect(app.queries.length).toBeGreaterThanOrEqual(3);
  });

  it("is scoped to the tenant a repository's pauses belong to, when the application says", async () => {
    const scoped = new GitHubWebhook(app, {
      writer: new FakeWriter(),
      reader: new FakeThread(app),
      secrets: [SECRET],
      clock: new VirtualClock(),
      resolveTenantId: (issue) => (issue.repo === "ledger" ? "t1" : undefined),
      channel: "refund-github-channel",
    });
    await scoped.handle(signed(commentPayload()));
    expect(app.queries[0]).toStrictEqual({
      tenantId: "t1",
      limit: 100,
      channel: "refund-github-channel",
    });
  });

  it("answers nothing on a thread that has no open card, nor for a named pause that is not there", async () => {
    expect(await send(commentPayload({ issue: 9 }))).toStrictEqual({
      status: 202,
      result: "no-pause",
    });
    expect(await send(commentPayload({ body: `/approve ${OTHER}` }))).toStrictEqual({
      status: 202,
      result: "no-pause",
    });
    expect(app.resumes).toStrictEqual([]);
  });

  it("does not let a pause be answered from another thread by its id", async () => {
    expect(await send(commentPayload({ issue: 8, body: `/approve ${PAUSE}` }))).toStrictEqual({
      status: 202,
      result: "no-pause",
    });
    expect(await send(commentPayload({ repo: "other", body: `/approve ${PAUSE}` }))).toStrictEqual({
      status: 202,
      result: "no-pause",
    });
    expect(
      (await send(commentPayload({ issue: 7, commentId: 1400, body: `/approve ${PAUSE}` }))).status,
    ).toBe(202);
    app.pauses.push({ pauseId: OTHER, tenantId: "t1", externalRef: "acme/ledger#9:comment:100" });
    expect((await send(commentPayload({ body: `/approve ${OTHER}`, issue: 9 }))).status).toBe(200);
  });
});

describe("who may answer", () => {
  it("refuses a command of a stranger, a bot, an edited comment's author and an organisation, resuming nothing", async () => {
    const refused = await Promise.all([
      send(commentPayload({ association: "NONE" })),
      send(commentPayload({ association: "CONTRIBUTOR" })),
      send(commentPayload({ type: "Bot" })),
      send(commentPayload({ type: "Organization" })),
      send(commentPayload({ isEdited: true })),
    ]);
    expect(refused.map((one) => one.status)).toStrictEqual([202, 202, 202, 202, 202]);
    expect(app.resumes).toStrictEqual([]);
  });

  it("only listens to chatter from them: no refusal, no resume", async () => {
    expect(await send(commentPayload({ body: "thanks!", association: "NONE" }))).toStrictEqual({
      status: 202,
      result: "not-heard",
    });
    expect(app.resumes).toStrictEqual([]);
  });

  it("leaves the pause open when the core refuses the person, and the same person may not retry in the ledger's name", async () => {
    app.failures.push(new PauseError.PermissionDenied({ message: "refused" }));
    expect(await send(commentPayload({ login: "mallory" }), { id: "m1" })).toStrictEqual({
      status: 200,
      result: "refused",
    });
    expect((await send(commentPayload({ login: "alice" }), { id: "a1" })).status).toBe(200);
  });
});

describe("what the core says", () => {
  it.each([
    [
      new PauseError.Closed({ pauseId: PAUSE, tenantId: "t1", reason: PauseClosedReason.Answered }),
      200,
    ],
    [new PauseError.UnknownPause({ message: "x" }), 200],
    [new PauseError.NotPaused({ message: "x" }), 500],
    [new PauseError.PermissionDenied({ message: "x" }), 200],
    [new PauseError.WrongRespondent({ message: "x" }), 200],
    [new PauseError.UninterpretableReply({ message: "x" }), 200],
  ])("%# is answered %j", async (failure, status) => {
    app.failures.push(failure);
    const result = await send(commentPayload());
    expect(result.status).toBe(status);
    expect(errors).toHaveLength(status === 500 ? 1 : 0);
  });

  it("is a 500 for anything else, told to onError, with the delivery given back", async () => {
    app.failures.push(new TypeError("boom"));
    expect((await send(commentPayload(), { id: "x1" })).status).toBe(500);
    expect(errors).toHaveLength(1);
  });
});

describe("binding to the delivery and the tenant", () => {
  it("takes the newest card above the comment however the listing is ordered", async () => {
    const over = { status: PauseStatus.Resolved, closedAt: EARLIER };
    app.pauses[0] = { pauseId: PAUSE, tenantId: "t1", externalRef: CARD_REF, ...over };
    app.pauses.unshift({
      pauseId: "6".repeat(32),
      tenantId: "t6",
      externalRef: "acme/ledger#7:comment:1800",
    });
    app.pauses.push({
      pauseId: "9".repeat(32),
      tenantId: "t9",
      externalRef: "acme/ledger#7:comment:1100",
      ...over,
    });
    await send(commentPayload({ commentId: 1850 }));
    expect(app.resumes[0]?.request.pauseId).toBe("6".repeat(32));
  });

  it("answers the pause it named, never another a careless listing returned", async () => {
    app.isSloppy = true;
    app.pauses.unshift({ pauseId: OTHER, tenantId: "t9", externalRef: CARD_REF });
    await send(commentPayload({ body: `/approve ${PAUSE}` }));
    expect(app.resumes[0]?.request.pauseId).toBe(PAUSE);
    expect(app.resumes[0]?.options).toMatchObject({ tenantId: "t1" });
    expect((await send(commentPayload({ body: `/approve ${"5".repeat(32)}` }))).status).toBe(202);
  });

  it("compares the thread as GitHub does, without case", async () => {
    expect(
      (await send(commentPayload({ owner: "ACME", repo: "Ledger", body: `/approve ${PAUSE}` })))
        .status,
    ).toBe(200);
  });

  it("asks once for the open pauses of its channel, whoever's they are", async () => {
    await send(commentPayload({ commentId: 2000 }));
    expect(app.resumes[0]?.request.pauseId).toBe(PAUSE);
    expect(app.queries).toStrictEqual([{ channel: "github", limit: 100 }]);
  });

  it("reads at most twenty pages of pauses", async () => {
    app.pageSize = 1;
    app.pauses.length = 0;
    const other = (i: number) => ({
      pauseId: String(i).padStart(32, "7"),
      tenantId: "t1",
      externalRef: `acme/other#${String(i + 1)}:comment:5`,
    });
    for (let i = 0; i < 19; i += 1) app.pauses.push(other(i));
    app.pauses.push({ pauseId: PAUSE, tenantId: "t1", externalRef: CARD_REF });
    expect((await send(commentPayload())).status).toBe(200);
    expect(app.queries).toHaveLength(20);
    app.pauses.unshift(other(40));
    app.queries.length = 0;
    expect((await send(commentPayload())).status).toBe(202);
    expect(app.queries).toHaveLength(20);
  });

  it("answers by id only a pause whose recorded card is on this thread and above the comment; one with no card is never answered", async () => {
    app.pauses.push({ pauseId: OTHER, tenantId: "t1" });
    expect((await send(commentPayload({ body: `/approve ${OTHER}` }))).status).toBe(500);
    expect(
      (await send(commentPayload({ commentId: 1500, body: `/approve ${PAUSE}` }))).status,
    ).toBe(202);
    expect(
      (await send(commentPayload({ commentId: 1501, body: `/approve ${PAUSE}` }))).status,
    ).toBe(200);
    expect(app.resumes).toHaveLength(1);
  });

  it("resumes in the tenant the pause is listed under, and not at all for a tenant the repository is not scoped to", async () => {
    const scoped = new GitHubWebhook(app, {
      writer: new FakeWriter(),
      reader: new FakeThread(app),
      channel: "github",
      secrets: [SECRET],
      clock: new VirtualClock(),
      resolveTenantId: () => "t2",
    });
    expect(
      (await scoped.handle(signed(commentPayload({ body: `/approve ${PAUSE}` })))).status,
    ).toBe(202);
    expect((await scoped.handle(signed(commentPayload()))).status).toBe(202);
    expect(app.resumes).toStrictEqual([]);
    await send(commentPayload({ body: `/approve ${PAUSE}` }));
    expect(app.resumes[0]?.options).toMatchObject({ tenantId: "t1" });
  });
});

describe("the acting user", () => {
  it("is the payload's sender, alone: no organisation is claimed", async () => {
    await send(commentPayload({ login: "alice", sender: { login: "alice" } }));
    expect(app.resumes[0]?.options).toStrictEqual({ tenantId: "t1", actor: { id: "alice" } });
  });

  it("fails closed when the sender is not the comment's author, or is of another type", async () => {
    expect(
      await send(commentPayload({ login: "alice", sender: { login: "mallory" } })),
    ).toStrictEqual({
      status: 202,
      result: "sender-mismatch",
    });
    expect((await send(commentPayload({ sender: { login: "alice", type: "Bot" } }))).status).toBe(
      202,
    );
    expect(
      (await send(commentPayload({ login: "Alice", sender: { login: "alice" } }))).status,
    ).toBe(202);
    expect(app.resumes).toStrictEqual([]);
  });

  it("is refused when the payload has no sender", async () => {
    const payload = JSON.parse(commentPayload()) as Record<string, unknown>;
    delete payload.sender;
    expect(await send(JSON.stringify(payload))).toStrictEqual({ status: 400, result: "malformed" });
  });
});
