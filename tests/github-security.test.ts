import { VirtualClock } from "@agboss/core/testing";
import { FakeTransportApp } from "@agboss/core/testing/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { githubWebhookListener, type GitHubWebhookListener } from "../src/index.js";
import { pauseIdOfCard } from "../src/marker.js";
import { closedNotice, PAUSE, sendAsk } from "./support/asks.js";
import { clientOver } from "./support/client.js";
import { FakeGitHub } from "./support/fake-github.js";
import { post, serve } from "./support/http.js";
import { RefundChannel } from "./support/target.js";
import { commentPayload, SECRET, signed } from "./support/webhook.js";
import { FakeThread } from "./support/fake-thread.js";
import { FakeWriter } from "./support/fake-writer.js";
import { queueing } from "./support/queueing.js";

let fake: FakeGitHub;
let app: FakeTransportApp;
let listener: GitHubWebhookListener;
let server: Awaited<ReturnType<typeof serve>>;

beforeEach(async () => {
  fake = await new FakeGitHub().start();
  app = new FakeTransportApp();
  listener = githubWebhookListener(queueing(app), {
    writer: new FakeWriter(),
    reader: new FakeThread(app),
    secret: SECRET,
    clock: new VirtualClock(),
  });
  server = await serve(listener.handler);
});
afterEach(async () => {
  await server.stop();
  await fake.stop();
});

describe("GitHub channel security", () => {
  it("rejects bad HMAC, unauthorized user & deduplicates notices", async () => {
    const client = await clientOver(fake);
    const channel = new RefundChannel(client, client);
    const { externalRef } = (await channel.send(sendAsk())) as { externalRef: string };
    app.recordExternalRef(externalRef);
    app.refuse("mallory");

    // a tampered signature never reaches the application
    const forged = signed(commentPayload({ body: "/approve" }), { secret: "guess" });
    expect((await post(server.url, forged)).status).toBe(401);
    expect(app.queries).toStrictEqual([]);
    expect(app.seen).toStrictEqual([]);

    // an unauthorized commenter: refused by the target's permitAnswer through the core, the pause stays open
    const refused = await post(
      server.url,
      signed(commentPayload({ login: "mallory", body: "/approve" })),
    );
    expect(refused.status).toBe(403);
    expect(app.recorded).toStrictEqual([]);
    expect(app.seen).toHaveLength(1);

    // closed twice with one deliveryId: one edit of the card
    await channel.onPauseClosed(closedNotice("delivery-1", externalRef));
    await channel.onPauseClosed(closedNotice("delivery-1", externalRef));
    const card = fake
      .comments("acme", "ledger", 7)
      .find((one) => pauseIdOfCard(one.body) === PAUSE);
    expect(fake.edits.get(card?.id ?? 0)).toBe(1);
    expect(card?.body).toContain("Closed (answered)");
  });

  it("never logs or answers with a secret, a signature or a payload body", async () => {
    const body = commentPayload({ body: "/approve the-private-note" });
    const request = signed(body, { secret: "guess" });
    const answer = await post(server.url, request);
    for (const secretText of [
      SECRET,
      "guess",
      request.headers["x-hub-signature-256"] ?? "",
      "the-private-note",
    ])
      expect(answer.text).not.toContain(secretText);
  });
});
