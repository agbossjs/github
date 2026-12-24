import { ChannelOutcomeKind } from "@agboss/core";
import {
  channelTransportContract,
  type ChannelTransportContext,
  type ChannelTransportHarness,
} from "@agboss/core/testing/contracts";
import {
  TransportDelivery,
  TransportUser,
  type TransportAnswer,
} from "@agboss/core/testing/contracts";
import { describe, expect, it } from "vitest";
import { GitHubChannel, GitHubWebhook, type GitHubIssueRef } from "../src/index.js";
import { NOTE_OPENING, pauseIdOfCard } from "../src/marker.js";
import { pollAsk, sendAsk } from "./support/asks.js";
import { clientOver } from "./support/client.js";
import { FakeGitHub } from "./support/fake-github.js";
import { commentPayload, SECRET, signed } from "./support/webhook.js";
import { THREAD, type RefundTask } from "./support/target.js";

/** The contract's inputs name no repository: this channel asks on one fixed thread. */
class ContractChannel extends GitHubChannel<RefundTask> {
  protected override issueOf(): GitHubIssueRef {
    return THREAD;
  }
}

/** Another thread of the same repository: where an answer is not on the pause's card. */
const ELSEWHERE = { ...THREAD, number: 8 };

const REPLACED = "fedcba9876543210fedcba9876543210";
const LOGINS = {
  [TransportUser.Authorized]: "alice",
  [TransportUser.Unauthorized]: "mallory",
} as const;

/**
 * Told of a comment that failed and may be recorded: GitHub never sends one again by itself, so its writer must hear of it at once.
 * The contract has a vendor that repeats it, and nobody told until its time is up.
 */
const NOT_KNOWN =
  "We do not know whether your answer was saved. Look at the card before you answer again.";

const isOffCard = (answer: TransportAnswer): boolean =>
  answer.delivery === TransportDelivery.OffCard;

const commentOf = (answer: TransportAnswer): string =>
  `${answer.approve ? "/approve" : "/reject"} ${answer.pauseId}`;

channelTransportContract({
  name: "GitHub",
  async harness({
    app,
    clock,
    channel: channelName,
    isTenantNamed,
  }: ChannelTransportContext): Promise<ChannelTransportHarness> {
    const fake = await new FakeGitHub().start();
    const client = await clientOver(fake, clock);
    const channel = new ContractChannel(client, client);
    const webhook = new GitHubWebhook(app, {
      writer: client,
      reader: client,
      secrets: [SECRET],
      clock,
      channel: channelName,
      ...(isTenantNamed ? { allTenants: true } : {}),
    });
    const cardsOf = (pauseId: string) =>
      fake.comments("acme", "ledger", 7).filter((one) => pauseIdOfCard(one.body) === pauseId);
    // the pause's card is on its thread, as `send` left it; so is the one a later send will replace
    const sent = (await channel.send(sendAsk({ pauseId: "0123456789abcdef0123456789abcdef" }))) as {
      externalRef: string;
    };
    await channel.send(sendAsk({ pauseId: REPLACED }));
    const poll = (pauseId: string) =>
      channel.poll(pollAsk({ pauseId, externalRef: sent.externalRef }));
    let polled = "";
    return {
      channel,
      externalRef: sent.externalRef,
      anotherPod: () => new ContractChannel(client, client),
      actorOf: (user) => ({ id: LOGINS[user] }),
      webhookRequest: (answer) => {
        const issue = isOffCard(answer) ? ELSEWHERE : THREAD;
        const said = { login: LOGINS[answer.user], body: commentOf(answer) };
        const { id } = fake.add(issue, said);
        return signed(
          commentPayload({ ...said, commentId: id, issue: issue.number, at: clock.now() }),
        );
      },
      redelivery: (request) => request, // GitHub stamps no delivery
      handle: async (request) => {
        const { status } = await webhook.handle(request);
        await webhook.settled(); // its person was told
        return status;
      },
      natFree: async (answer) => {
        fake.add(isOffCard(answer) ? ELSEWHERE : THREAD, {
          login: LOGINS[answer.user],
          body: commentOf(answer),
        });
        polled = answer.pauseId;
        return await poll(polled);
      },
      natFreeAgain: () => poll(polled),
      told: () =>
        fake
          .comments("acme", "ledger", THREAD.number)
          .map((one) => one.body)
          .filter((body) => body.startsWith(NOTE_OPENING))
          // once: said again, the contract hears it
          .filter((_, i, all) => i !== all.findIndex((one) => one.includes(NOT_KNOWN))),
      upstreamEdits: (pauseId) =>
        cardsOf(pauseId).reduce((sum, one) => sum + (fake.edits.get(one.id) ?? 0), 0),
      isReplaced: (pauseId) =>
        cardsOf(pauseId).every((one) => one.body.includes("Replaced by a newer request")),
      close: () => fake.stop(),
    };
  },
});

describe("GitHub channel", () => {
  it("resolves via signed webhook and read-only ETag PollLook", async () => {
    const fake = await new FakeGitHub().start();
    try {
      const client = await clientOver(fake);
      const channel = new ContractChannel(client, client);
      const { externalRef } = (await channel.send(sendAsk())) as { externalRef: string };
      fake.add(THREAD, { login: "alice", body: "/approve ship it" });
      const polled = await channel.poll(pollAsk({ externalRef }));
      expect(polled).toMatchObject({
        kind: ChannelOutcomeKind.Decided,
        decision: { approved: true, reason: "ship it" },
        actor: { id: "alice" },
      });
      const again = await channel.poll(pollAsk({ externalRef }));
      expect(again).toStrictEqual(polled);
      const reads = fake.requests.filter((one) => one.method === "GET").map((one) => one.status);
      expect(reads.slice(-2)).toStrictEqual([200, 304]);
      expect(fake.requests.filter((one) => one.method !== "GET")).toHaveLength(1);
    } finally {
      await fake.stop();
    }
  });
});
