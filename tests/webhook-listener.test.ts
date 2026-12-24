import { VirtualClock, testSecret } from "@agboss/core/testing";
import { request as httpRequest } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { githubWebhookListener, type GitHubWebhookListener } from "../src/index.js";
import { PAUSE } from "./support/asks.js";
import { FakeApp } from "./support/fake-app.js";
import { post, serve } from "./support/http.js";
import { commentPayload, SECRET, signed } from "./support/webhook.js";
import { FakeThread } from "./support/fake-thread.js";
import { FakeWriter } from "./support/fake-writer.js";

let app: FakeApp;
let listener: GitHubWebhookListener;
let server: Awaited<ReturnType<typeof serve>>;
const errors: unknown[] = [];

beforeEach(async () => {
  errors.length = 0;
  app = new FakeApp();
  app.pauses.push({ pauseId: PAUSE, tenantId: "t1", externalRef: "acme/ledger#7:comment:1500" });
  listener = githubWebhookListener(app, {
    writer: new FakeWriter(),
    reader: new FakeThread(app),
    channel: "github",
    secret: testSecret(SECRET),
    clock: new VirtualClock(),
    base: "/hooks/github",
    maxBodySize: 4096,
    onError: (error) => errors.push(error),
  });
  server = await serve(listener.handle);
});
afterEach(async () => {
  await server.stop();
});

const url = (path = "/hooks/github"): string => `${server.url}${path}`;

describe("githubWebhookListener over HTTP", () => {
  it("answers a signed comment: 200 and the pause resumed as the commenter", async () => {
    const answer = await post(url(), signed(commentPayload({ body: "/approve ok" })));
    expect(answer).toStrictEqual({ status: 200, text: '{"result":"recorded"}' });
    expect(app.resumes).toHaveLength(1);
    await listener.settled();
  });

  it("answers 401 to a forged signature, with nothing of the payload in the answer", async () => {
    const forged = signed(commentPayload({ body: "/approve top-secret-note" }), {
      secret: "wrong",
    });
    const answer = await post(url(), forged);
    expect(answer.status).toBe(401);
    expect(answer.text).toBe('{"result":"unsigned"}');
    expect(app.resumes).toStrictEqual([]);
  });

  it("serves POST on its path only", async () => {
    expect((await fetch(url())).status).toBe(405);
    expect((await fetch(url(), { method: "PUT" })).status).toBe(405);
    expect((await post(url("/elsewhere"), signed(commentPayload()))).status).toBe(404);
    expect(app.resumes).toStrictEqual([]);
  });

  it("reads no more than its limit: 413 before the signature is looked at", async () => {
    const big = signed(commentPayload({ body: "x".repeat(5000) }));
    expect((await post(url(), big)).status).toBe(413);
    expect(app.resumes).toStrictEqual([]);
  });

  it("verifies the raw bytes of the request, not what a JSON parser would make of them", async () => {
    const request = signed(commentPayload());
    const reformatted = JSON.stringify(JSON.parse(request.body), null, 2);
    expect((await post(url(), { ...request, body: reformatted })).status).toBe(401);
  });

  it("answers a failure of its own with 500 and tells onError, never the client", async () => {
    app.failures.push(new Error("db password is hunter2"));
    const answer = await post(url(), signed(commentPayload()));
    expect(answer).toStrictEqual({ status: 500, text: '{"result":"failed"}' });
    expect(errors).toHaveLength(1);
  });

  it("serves any path when it is given none", async () => {
    const open = githubWebhookListener(app, {
      writer: new FakeWriter(),
      reader: new FakeThread(app),
      channel: "github",
      secret: SECRET,
      clock: new VirtualClock(),
    });
    const second = await serve(open.handle);
    try {
      expect((await post(`${second.url}/any/where`, signed(commentPayload()))).status).toBe(200);
    } finally {
      await second.stop();
    }
  });

  it("takes two secrets during a rotation", async () => {
    const rotating = githubWebhookListener(app, {
      writer: new FakeWriter(),
      reader: new FakeThread(app),
      channel: "github",
      secret: ["old", testSecret(SECRET)],
      clock: new VirtualClock(),
    });
    const second = await serve(rotating.handle);
    try {
      expect((await post(second.url, signed(commentPayload(), { secret: "old" }))).status).toBe(
        200,
      );
      expect((await post(second.url, signed(commentPayload(), { secret: "older" }))).status).toBe(
        401,
      );
    } finally {
      await second.stop();
    }
  });

  it("settles after the deliveries in flight", async () => {
    await post(url(), signed(commentPayload()));
    await expect(listener.settled()).resolves.toBeUndefined();
  });

  it("caps a body that declares no length while it is read", async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(url(), { method: "POST" }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on("error", reject);
      req.write("x".repeat(3000));
      req.end("x".repeat(3000));
    });
    expect(status).toBe(413);
    expect(app.resumes).toStrictEqual([]);
  });

  it("leaves no promise rejection unhandled when the client aborts mid-body or onError throws", async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", record);
    try {
      const throwing = githubWebhookListener(app, {
        writer: new FakeWriter(),
        reader: new FakeThread(app),
        channel: "github",
        secret: SECRET,
        clock: new VirtualClock(),
        onError: () => {
          throw new Error("onError throws");
        },
      });
      const second = await serve(throwing.handle);
      try {
        await new Promise<void>((resolve) => {
          const req = httpRequest(second.url, {
            method: "POST",
            headers: { "content-length": "1000" },
          });
          req.on("error", () => {
            resolve();
          });
          req.write("partial");
          setTimeout(() => req.destroy(), 20);
        });
        await new Promise<void>((resolve) => setTimeout(resolve, 100));
        await expect(throwing.settled()).resolves.toBeUndefined();
        app.failures.push(new Error("boom"));
        await post(second.url, signed(commentPayload())).catch(() => undefined);
      } finally {
        await second.stop();
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
      expect(unhandled).toStrictEqual([]);
    } finally {
      process.off("unhandledRejection", record);
    }
  });
});
