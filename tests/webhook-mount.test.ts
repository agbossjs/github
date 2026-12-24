import type { IncomingMessage, ServerResponse } from "node:http";
import { VirtualClock } from "@agboss/core/testing";
import { describe, expect, it } from "vitest";
import { githubWebhookListener } from "../src/index.js";
import { PAUSE } from "./support/asks.js";
import { FakeApp } from "./support/fake-app.js";
import { FakeThread } from "./support/fake-thread.js";
import { FakeWriter } from "./support/fake-writer.js";
import { post, serve } from "./support/http.js";
import { commentPayload, SECRET, signed } from "./support/webhook.js";

/** The node listener `@agboss/core/http` mounts (agbossjs/agboss#1617). */
interface Mountable {
  readonly kind: "node-http";
  readonly handle: (req: IncomingMessage, res: ServerResponse) => unknown;
  readonly settled?: () => Promise<void>;
}

describe("the listener as @agboss/core/http mounts it", () => {
  it("is a node-http listener that works taken apart, as an adapter may", async () => {
    const app = new FakeApp();
    app.pauses.push({ pauseId: PAUSE, tenantId: "t1", externalRef: "acme/ledger#7:comment:1500" });
    const mounted: Mountable = githubWebhookListener(app, {
      secret: SECRET,
      clock: new VirtualClock(),
      writer: new FakeWriter(),
      reader: new FakeThread(app),
      channel: "github",
    });
    const { kind, handle, settled } = mounted;
    expect(kind).toBe("node-http");
    const server = await serve(handle);
    try {
      expect((await post(server.url, signed(commentPayload()))).status).toBe(200);
      await settled?.();
      expect(app.resumes).toHaveLength(1);
    } finally {
      await server.stop();
    }
  });
});
