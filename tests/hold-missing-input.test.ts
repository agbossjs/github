import { Channel, ChannelOutcomeKind, HoldMissingInputTask } from "@agboss/core";
import { VirtualClock } from "@agboss/core/testing";
import { days, seconds } from "@agboss/core/units";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  GitHubChannel,
  GitHubReadPort,
  GitHubWebhook,
  GitHubWritePort,
  type GitHubIssueRef,
} from "../src/index.js";
import { ASKED_AT, PAUSE } from "./support/asks.js";
import { renderCard } from "../src/card.js";
import { clientOver } from "./support/client.js";
import { FakeApp } from "./support/fake-app.js";
import { FakeGitHub } from "./support/fake-github.js";
import { THREAD } from "./support/target.js";
import { commentPayload, SECRET, signed } from "./support/webhook.js";
import { FakeThread } from "./support/fake-thread.js";
import { FakeWriter } from "./support/fake-writer.js";

// #1571: the hold policy's ask for a node's missing required input — a pause of the built-in HoldMissingInputTask
// that a person answers with the value, in words, on the issue the application chose for it
@Channel({
  name: "missing-input-github-channel",
  description: "Asks for a missing node input on an issue",
  target: HoldMissingInputTask,
  ttl: days(1),
  pollInterval: seconds(30),
  deps: [GitHubWritePort, GitHubReadPort],
})
class MissingInputChannel extends GitHubChannel<HoldMissingInputTask> {
  protected override issueOf(): GitHubIssueRef {
    return THREAD;
  }
}

const INPUT = {
  workflow: "refund-flow",
  node: "pay",
  fields: ["amount", "currency"],
  expected: [
    {
      field: "amount",
      slot: "pay.amount",
      dtoName: "Money",
      description: "value: how much",
      producers: ["quote"],
    },
    {
      field: "currency",
      slot: "pay.currency",
      dtoName: "Text",
      description: "code: which",
      producers: ["quote", "fx"],
    },
  ],
  expectedReply: 'a JSON object: {"amount": {"value": <number>}, "currency": {"code": <text>}}',
};
const sendAsk = {
  pauseId: PAUSE,
  input: INPUT,
  trail: [],
};
const pollAsk = (externalRef: string) => ({
  pauseId: PAUSE,
  input: INPUT,
  askedAt: ASKED_AT,
  attempt: 1,
  refusedCandidateIds: [],
  externalRef,
  signal: new AbortController().signal,
});

let fake: FakeGitHub;
let channel: MissingInputChannel;

beforeEach(async () => {
  fake = await new FakeGitHub().start();
  const client = await clientOver(fake);
  channel = new MissingInputChannel(client, client);
});
afterEach(async () => {
  await fake.stop();
});

describe("the ask for a missing input (HoldMissingInputTask, #1571)", () => {
  it("shows every expected field on its own line and asks for the values, not for a command", async () => {
    await channel.send(sendAsk as never);
    const card = fake.comments("acme", "ledger", 7)[0]?.body ?? "";
    expect(card).toContain(
      [
        "```text",
        "workflow: refund-flow",
        "node: pay",
        "amount: value: how much (Money, slot pay.amount, from quote)",
        "currency: code: which (Text, slot pay.currency, from quote, fx)",
        "```",
      ].join("\n"),
    );
    expect(card).toContain(
      `Reply in a comment below with:\n\n\`\`\`text\n${INPUT.expectedReply}\n\`\`\``,
    );
    expect(card).not.toContain("/approve");
    expect(card).toContain(`Request id: \`${PAUSE}\``);
  });

  it("of a later request on the thread says that the answer must name it, and shows the whole line", () => {
    const card = renderCard({ pauseId: PAUSE, input: INPUT, isBelowAnother: true });
    expect(card).toContain("an answer must name it. Reply in a comment below with:");
    expect(card).toContain(`\`\`\`text\n/answer ${PAUSE} ${INPUT.expectedReply}\n\`\`\``);
  });

  it.each([
    ["an expected entry that is nothing", [null]],
    ["one entry of another shape beside a right one", [...INPUT.expected, { field: "b" }]],
  ])("another ask with %s is shown as it is, and takes a command", (_name, expected) => {
    const card = renderCard({ pauseId: PAUSE, input: { ...INPUT, expected } });
    expect(card).toContain("/approve");
    expect(card).toContain('"workflow": "refund-flow"');
  });

  it("takes a person's free-text answer by poll, as their words for the pause's interpreter", async () => {
    const sent = (await channel.send(sendAsk as never)) as { externalRef: string };
    fake.add(THREAD, { login: "alice", body: "the amount is 12 euros" });
    expect(await channel.poll(pollAsk(sent.externalRef) as never)).toMatchObject({
      kind: ChannelOutcomeKind.Replied,
      reply: "the amount is 12 euros",
      actor: { id: "alice" },
    });
  });

  it("takes it by webhook: the reply is recorded for the pause, as the verified sender", async () => {
    const app = new FakeApp();
    app.pauses.push({ pauseId: PAUSE, tenantId: "t1", externalRef: "acme/ledger#7:comment:1500" });
    const webhook = new GitHubWebhook(app, {
      writer: new FakeWriter(),
      reader: new FakeThread(app),
      channel: "github",
      secrets: [SECRET],
      clock: new VirtualClock(),
    });
    const result = await webhook.handle(
      signed(commentPayload({ body: "amount 12, currency EUR", login: "alice" })),
    );
    expect(result).toStrictEqual({ status: 200, result: "recorded" });
    expect(app.resumes).toHaveLength(1);
    expect(app.resumes[0]?.request).toStrictEqual({
      pauseId: PAUSE,
      reply: "amount 12, currency EUR",
    });
    expect(app.resumes[0]?.options).toStrictEqual({ tenantId: "t1", actor: { id: "alice" } });
  });

  it("an uninterpretable reply leaves the pause pending: the core's refusal is acknowledged, not a failure", async () => {
    const { PauseError } = await import("@agboss/core");
    const app = new FakeApp();
    const writer = new FakeWriter();
    app.pauses.push({
      pauseId: PAUSE,
      tenantId: "t1",
      externalRef: "acme/ledger#7:comment:1500",
      target: "agboss-hold-missing-input",
    });
    app.failures.push(new PauseError.UninterpretableReply("no value"));
    const webhook = new GitHubWebhook(app, {
      writer,
      reader: new FakeThread(app),
      channel: "github",
      secrets: [SECRET],
      clock: new VirtualClock(),
    });
    expect(
      await webhook.handle(signed(commentPayload({ body: "hm, let me think" }))),
    ).toStrictEqual({ status: 200, result: "uninterpretable" });
    expect(
      await webhook.handle(signed(commentPayload({ body: "```\n12\n```", commentId: 2001 }))),
    ).toStrictEqual({ status: 202, result: "only-code" });
    await webhook.settled();
    expect(writer.said).toHaveLength(1);
  });

  it("does not explain an unaddressed code-only reply for a non-missing-input pause", async () => {
    const app = new FakeApp();
    const writer = new FakeWriter();
    app.pauses.push({
      pauseId: PAUSE,
      tenantId: "t1",
      externalRef: "acme/ledger#7:comment:1500",
      target: "other-target",
    });
    const webhook = new GitHubWebhook(app, {
      writer,
      reader: new FakeThread(app),
      channel: "github",
      secrets: [SECRET],
      clock: new VirtualClock(),
    });
    expect(
      await webhook.handle(signed(commentPayload({ body: "```\n12\n```", commentId: 2002 }))),
    ).toStrictEqual({ status: 202, result: "only-code" });
    await webhook.settled();
    expect(writer.said).toHaveLength(0);
  });
});
