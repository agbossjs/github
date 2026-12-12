import { ChannelOutcomeKind } from "@agboss/core";
import {
  channelTransportContract,
  type ChannelTransportHarness,
} from "@agboss/core/testing/contracts";
import { TransportUser, type TransportAnswer } from "@agboss/core/testing/contracts";
import { describe, expect, it } from "vitest";
import { GitHubChannel, GitHubWebhook, type GitHubIssueRef } from "../src/index.js";
import { pauseIdOfCard } from "../src/marker.js";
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

const REPLACED = "fedcba9876543210fedcba9876543210";
const LOGINS = {
  [TransportUser.Authorized]: "alice",
  [TransportUser.Unauthorized]: "mallory",
} as const;

const commentOf = (answer: TransportAnswer): string =>
  `${answer.approve ? "/approve" : "/reject"} ${answer.pauseId}`;

channelTransportContract({
  name: "GitHub",
  async harness({ app, clock }): Promise<ChannelTransportHarness> {
    const fake = await new FakeGitHub().start();
    const client = await clientOver(fake, clock);
    const channel = new ContractChannel(client, client);
    // the application records, as the core does, where the pause's card is
    const recorded = {
      resume: (...args: Parameters<typeof app.resume>) => app.resume(...args),
      listPauses: async (query?: Parameters<typeof app.listPauses>[0]) => {
        const page = await app.listPauses(query);
        return {
          ...page,
          items: page.items.map((one) => ({ ...one, externalRef: sent.externalRef })),
        };
      },
    };
    const webhook = new GitHubWebhook(recorded, { secrets: [SECRET], clock });
    const cardsOf = (pauseId: string) =>
      fake.comments("acme", "ledger", 7).filter((one) => pauseIdOfCard(one.body) === pauseId);
    // the pause's card is on its thread, as `send` left it; so is the one a later send will replace
    const sent = (await channel.send(sendAsk({ pauseId: "0123456789abcdef0123456789abcdef" }))) as {
      externalRef: string;
    };
    await channel.send(sendAsk({ pauseId: REPLACED }));
    return {
      channel: channel,
      actorOf: (user) => ({ id: LOGINS[user] }),
      webhookRequest: (answer) =>
        signed(commentPayload({ login: LOGINS[answer.user], body: commentOf(answer) })),
      handle: async (request) => (await webhook.handle(request)).status,
      natFree: async (answer) => {
        fake.add(THREAD, { login: LOGINS[answer.user], body: commentOf(answer) });
        return await channel.poll(
          pollAsk({ pauseId: answer.pauseId, externalRef: sent.externalRef }),
        );
      },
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
