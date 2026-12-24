/** An answer this instance cannot take now and another one may (`mayPass`): never acknowledged, and its person is told what to do. */
import { ExecutionError } from "@agboss/core";
import { VirtualClock } from "@agboss/core/testing";
import { seconds } from "@agboss/core/units";
import { beforeEach, describe, expect, it } from "vitest";
import { GitHubWebhook } from "../src/index.js";
import { PAUSE } from "./support/asks.js";
import { ioTurns } from "./support/client.js";
import { FakeApp } from "./support/fake-app.js";
import { FakeThread } from "./support/fake-thread.js";
import { FakeWriter } from "./support/fake-writer.js";
import { commentPayload, SECRET, signed } from "./support/webhook.js";

const NOTE = "<!-- agboss-note -->\n@alice ";
const NOT_NOW =
  "Your answer cannot be taken right now and was not recorded. Please comment again in a few minutes.";
const UNCHECKED =
  "I could not check whether you may answer this request, so nothing was recorded. Please comment again.";
const otherBuild = () =>
  new ExecutionError.IncompatibleResume({ message: "another build" } as never);

let app: FakeApp;
let writer: FakeWriter;
let thread: FakeThread;
let clock: VirtualClock;
let webhook: GitHubWebhook;

function start(assigneeGroups?: readonly string[]): void {
  app = new FakeApp();
  writer = new FakeWriter();
  thread = new FakeThread(app);
  clock = new VirtualClock();
  app.pauses.push({
    pauseId: PAUSE,
    tenantId: "t1",
    externalRef: "acme/ledger#7:comment:1500",
    ...(assigneeGroups === undefined ? {} : { assigneeGroups }),
  });
  webhook = new GitHubWebhook(app, {
    secrets: [SECRET],
    clock,
    writer,
    reader: thread,
    channel: "github",
  });
}
beforeEach(() => {
  start();
});
const told = async () => {
  await webhook.settled();
  return writer.said.map((one) => one.body);
};

describe("an answer another instance may take", () => {
  it("is a 500, told once, and a redelivery records it once", async () => {
    app.failures.push(otherBuild(), otherBuild());
    const delivery = signed(commentPayload(), { id: "d-1" });
    expect((await webhook.handle(delivery)).status).toBe(500);
    expect((await webhook.handle(delivery)).status).toBe(500);
    expect(await told()).toStrictEqual([`${NOTE}${NOT_NOW}`]);
    expect(await webhook.handle(delivery)).toStrictEqual({ status: 200, result: "recorded" });
    await webhook.handle(delivery);
    expect(app.taken).toStrictEqual([PAUSE]);
  });

  it("is recorded from a new comment as well, as its text asks for", async () => {
    app.failures.push(otherBuild());
    await webhook.handle(signed(commentPayload({ commentId: 2000 })));
    const again = await webhook.handle(signed(commentPayload({ commentId: 2001 })));
    expect(again.result).toBe("recorded");
  });
});

describe("a team GitHub does not answer about in time", () => {
  it("is given up after 3 seconds, so the delivery is answered; the person is not a member", async () => {
    start(["acme/finance"]);
    thread.onTeam = ({ signal }) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    const { PauseError } = await import("@agboss/core");
    app.failures.push(new PauseError.PermissionDenied({ message: "x" }));
    let isDone = false;
    const handled = webhook.handle(signed(commentPayload())).finally(() => (isDone = true));
    await ioTurns();
    await clock.advance(seconds(2));
    await ioTurns();
    expect(isDone).toBe(false);
    await clock.advance(seconds(1));
    expect(await handled).toMatchObject({ status: 200, result: "unchecked" });
    expect(await told()).toStrictEqual([`${NOTE}${UNCHECKED}`]);
    expect(app.resumes[0]?.options?.actor).toStrictEqual({ id: "alice" });
  });

  it("asks only about the teams of the pause, and about none when it has none", async () => {
    await webhook.handle(signed(commentPayload()));
    expect(thread.teamRequests).toStrictEqual([]);
    start(["acme/finance"]);
    thread.onTeam = () => Promise.resolve(true);
    await webhook.handle(signed(commentPayload()));
    expect(thread.teamRequests).toMatchObject([{ org: "acme", slug: "finance", login: "alice" }]);
    expect(app.taken).toStrictEqual([PAUSE]);
  });
});
