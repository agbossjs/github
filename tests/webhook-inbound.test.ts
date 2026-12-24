import { PauseClosedReason, PauseError } from "@agboss/core";
import { VirtualClock } from "@agboss/core/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { githubWebhookListener, GitHubWebhook } from "../src/index.js";
import { PAUSE } from "./support/asks.js";
import { FakeApp } from "./support/fake-app.js";
import { commentPayload, SECRET, signed } from "./support/webhook.js";
import { post, serve } from "./support/http.js";
import { FakeThread } from "./support/fake-thread.js";
import { FakeWriter } from "./support/fake-writer.js";

// reportChannelInbound (#1612) records on the application's meter; the test takes the reports themselves
interface Inbound {
  readonly channel?: string;
  readonly outcome?: string;
  readonly durationSeconds?: number;
}
const reports = vi.hoisted(() => [] as { app: object; report: Inbound }[]);
vi.mock("@agboss/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@agboss/core")>()),
  reportChannelInbound: (app: object, report: Inbound) => reports.push({ app, report }),
}));

let app: FakeApp;
let clock: VirtualClock;
let webhook: GitHubWebhook;

beforeEach(() => {
  reports.length = 0;
  clock = new VirtualClock();
  app = new FakeApp();
  app.pauses.push({ pauseId: PAUSE, tenantId: "t1", externalRef: "acme/ledger#7:comment:1500" });
  webhook = new GitHubWebhook(app, {
    writer: new FakeWriter(),
    reader: new FakeThread(app),
    channel: "github",
    secrets: [SECRET],
    clock,
    onError: () => undefined,
  });
});

const outcomes = (): unknown[] => reports.map((one) => one.report.outcome);

describe("the inbound metric (#1612): one report per delivery", () => {
  it("accepted when an answer was recorded, with the webhook transport and the channel's name", async () => {
    await webhook.handle(signed(commentPayload()));
    expect(reports).toHaveLength(1);
    expect(reports[0]?.app).toBe(app);
    expect(reports[0]?.report).toStrictEqual({
      channel: "github",
      transport: "webhook",
      outcome: "accepted",
      durationSeconds: 0,
    });
  });

  it("names the channel the settings name", async () => {
    const named = new GitHubWebhook(app, {
      writer: new FakeWriter(),
      reader: new FakeThread(app),
      secrets: [SECRET],
      clock,
      channel: "ops-github",
    });
    await named.handle(signed(commentPayload()));
    expect(reports[0]?.report.channel).toBe("ops-github");
  });

  it("measures the seconds the delivery took on the application's clock", async () => {
    app.enqueueResume = async () => {
      await clock.advance("1500ms");
      return {};
    };
    await webhook.handle(signed(commentPayload()));
    expect(reports[0]?.report.durationSeconds).toBe(1.5);
  });

  it("unauthorized for a bad signature, a sender who is not the author, and a person the core refuses", async () => {
    await webhook.handle(signed(commentPayload(), { secret: "wrong" }));
    await webhook.handle(signed(commentPayload({ sender: { login: "mallory" } })));
    app.failures.push(new PauseError.PermissionDenied("no"));
    await webhook.handle(signed(commentPayload()));
    expect(outcomes()).toStrictEqual(["unauthorized", "unauthorized", "unauthorized"]);
  });

  it("duplicate for a replayed delivery id", async () => {
    const request = signed(commentPayload(), { id: "d1" });
    await webhook.handle(request);
    await webhook.handle(request);
    expect(outcomes()).toStrictEqual(["accepted", "duplicate"]);
  });

  it("a closed pause is a duplicate only when it was closed by an answer; closed otherwise it is ignored", async () => {
    for (const reason of Object.values(PauseClosedReason)) {
      app.failures.push(new PauseError.Closed({ pauseId: PAUSE, tenantId: "t1", reason }));
      await webhook.handle(signed(commentPayload()));
    }
    expect(Object.values(PauseClosedReason)[0]).toBe(PauseClosedReason.Answered);
    expect(outcomes()).toStrictEqual(["duplicate", ...Array<string>(5).fill("ignored")]);
  });

  it("ignored for a ping, another event, an action that answers nothing, a broken body and a pause that is gone", async () => {
    await webhook.handle(signed("{}", { event: "ping" }));
    await webhook.handle(signed("{}", { event: "push" }));
    await webhook.handle(signed(commentPayload({ action: "edited" })));
    await webhook.handle(signed("{nope"));
    await webhook.handle(signed(commentPayload({ body: `/approve ${"1".repeat(32)}` })));
    expect(outcomes()).toStrictEqual(["ignored", "ignored", "ignored", "ignored", "ignored"]);
  });

  it("failed when the webhook's own work threw; the redelivery then counts once more", async () => {
    app.failures.push(new Error("store down"));
    const request = signed(commentPayload(), { id: "d1" });
    await webhook.handle(request);
    await webhook.handle(request);
    expect(outcomes()).toStrictEqual(["failed", "accepted"]);
  });

  it("ignored for a body over the listener's limit", async () => {
    const options = {
      secret: SECRET,
      clock,
      writer: new FakeWriter(),
      reader: new FakeThread(app),
      maxBodySize: 10,
      channel: "github",
    };
    const server = await serve(githubWebhookListener(app, options).handle);
    try {
      expect((await post(server.url, signed(commentPayload()))).status).toBe(413);
    } finally {
      await server.stop();
    }
    expect(outcomes()).toStrictEqual(["ignored"]);
  });

  it("carries only the four fields: never a payload, a delivery id, a login or a pause", async () => {
    await webhook.handle(signed(commentPayload(), { id: "secret-delivery-id" }));
    expect(Object.keys(reports[0]?.report ?? {}).sort()).toStrictEqual([
      "channel",
      "durationSeconds",
      "outcome",
      "transport",
    ]);
    expect(JSON.stringify(reports.map((one) => one.report))).not.toMatch(
      /secret-delivery-id|alice|acme/u,
    );
  });
});

describe("the caller's trace context (#1611)", () => {
  const TRACEPARENT = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
  const resumedWith = async (extra: Record<string, string>) => {
    const request = signed(commentPayload());
    await webhook.handle({ ...request, headers: { ...request.headers, ...extra } });
    return app.resumes[0]?.options;
  };

  it("continues the trace of a traceparent and tracestate the request carries", async () => {
    expect(await resumedWith({ traceparent: TRACEPARENT, tracestate: "vendor=a" })).toStrictEqual({
      tenantId: "t1",
      actor: { id: "alice" },
      traceContext: { traceparent: TRACEPARENT, tracestate: "vendor=a" },
    });
  });

  it("takes headers of any case, and a traceparent with no tracestate", async () => {
    expect((await resumedWith({ TraceParent: TRACEPARENT }))?.traceContext).toStrictEqual({
      traceparent: TRACEPARENT,
    });
  });

  it("hands over a malformed one as it came: the core ignores it", async () => {
    expect((await resumedWith({ traceparent: "garbage" }))?.traceContext).toStrictEqual({
      traceparent: "garbage",
    });
  });

  it("gives no traceContext when the request has none or an empty one", async () => {
    expect(await resumedWith({})).toStrictEqual({ tenantId: "t1", actor: { id: "alice" } });
    app.resumes.length = 0;
    expect(await resumedWith({ traceparent: "", tracestate: "x=1" })).toStrictEqual({
      tenantId: "t1",
      actor: { id: "alice" },
    });
  });
});
