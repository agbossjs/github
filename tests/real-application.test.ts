/**
 * The channel, the webhook and the core together, with nothing faked but GitHub: the hold policy asks for a missing input
 * through the real channel, a person's comment answers it, and a worker pays the order. The application masks phones,
 * which the id of a comment reads like.
 */
import { Channel, HoldMissingInputTask, Injectable, PauseStatus } from "@agboss/core";
import { findChannelPauses } from "@agboss/core/channel-transport";
import { testWith, type TestApp } from "@agboss/core/testing";
import { days, seconds } from "@agboss/core/units";
import { beforeEach, describe, expect } from "vitest";
import {
  GitHubChannel,
  GitHubReadPort,
  GitHubWebhook,
  GitHubWritePort,
  type CommentListing,
  type GitHubIssueRef,
} from "../src/index.js";
import { askApplication, askedApp, sqliteFilePerTest, world } from "./support/ask-application.js";
import { THREAD } from "./support/target.js";
import { commentPayload, SECRET, signed, written } from "./support/webhook.js";

const CARD_ID = 2_501_234_567;
const ORDER = { orderId: "o-1", amount: 7 };
const posted: string[] = [];

@Injectable({ effect: "writes-external" })
class Writer extends GitHubWritePort {
  createComment(_issue: GitHubIssueRef, body: string): Promise<{ id: number }> {
    posted.push(body);
    return Promise.resolve({ id: CARD_ID });
  }
  updateComment(): Promise<void> {
    return Promise.resolve();
  }
}

@Injectable({ effect: "reads" })
class Reader extends GitHubReadPort {
  isTeamMember(): Promise<boolean> {
    return Promise.resolve(false);
  }
  listComments(): Promise<CommentListing> {
    return Promise.resolve({
      comments: [
        ...posted.slice(0, 1).map((body) => ({ id: CARD_ID, body, login: "agboss" })),
        ...[...written].map(([id, { login, body }]) => ({ id, body, login })),
      ].map((one) => ({
        ...one,
        authorType: "User",
        association: "MEMBER",
        createdAt: "2026-01-05T09:00:00Z",
        updatedAt: "2026-01-05T09:00:00Z",
        isViaApp: false,
      })),
      isUnchanged: false,
    });
  }
}

@Channel({
  name: "missing-input-github",
  description: "Asks for a missing node input on an issue",
  target: HoldMissingInputTask,
  ttl: days(1),
  deps: [GitHubWritePort, GitHubReadPort],
})
class MissingInputGitHub extends GitHubChannel<HoldMissingInputTask> {
  protected override issueOf(): GitHubIssueRef {
    return THREAD;
  }
}

sqliteFilePerTest();
const test = testWith(askApplication(MissingInputGitHub, [Writer, Reader]));
beforeEach(() => {
  written.clear();
  posted.length = 0;
});

/** The asking application, its webhook, and a comment on the card's thread. */
async function asked(app: TestApp, recoverApp: () => Promise<TestApp>) {
  const { restarted, askStatus } = await askedApp(app, recoverApp);
  const errors: unknown[] = [];
  const webhook = new GitHubWebhook(restarted, {
    secrets: [SECRET],
    writer: new Writer(),
    reader: new Reader(),
    channel: "missing-input-github",
    onError: (error) => errors.push(error),
  });
  const { items } = await findChannelPauses(restarted, { channel: "missing-input-github" });
  return {
    askStatus,
    errors,
    pauseId: items[0]?.pauseId ?? "",
    externalRef: items[0]?.externalRef,
    comment: async (after: number, body: string) =>
      (await webhook.handle(signed(commentPayload({ commentId: CARD_ID + after, body })))).result,
    told: async () => {
      await webhook.settled();
      return posted.slice(1); // after the card
    },
  };
}

describe("a missing input asked on GitHub, on a real application", () => {
  test("the card says what is missing and what to write, with no /approve; the comment pays the order", async ({
    app,
    recoverApp,
    clock,
  }) => {
    const ask = await asked(app, recoverApp);
    expect(ask.externalRef).toBe(`acme/ledger#7:comment:${String(CARD_ID)}`);
    expect(posted[0]).toContain("orderId: the order id; amount: the amount");
    expect(posted[0]).toContain("Reply in a comment below with:\n\n```text\na JSON object: {");
    expect(posted[0]).not.toContain("/approve");

    expect(await ask.comment(1, JSON.stringify({ order: ORDER }))).toBe("recorded");
    expect(await ask.askStatus()).not.toBe(PauseStatus.Pending);
    expect(world.paid).toStrictEqual([]); // recorded, and run by nobody yet

    await clock.advance(seconds(31));
    await expect.poll(() => world.paid).toStrictEqual([ORDER]);
    expect(await ask.told()).toStrictEqual([]);
    expect(ask.errors).toStrictEqual([]);
  });

  test("a comment nobody can read leaves the pause open for the next one; one that quotes the card is told what to write", async ({
    app,
    recoverApp,
  }) => {
    const ask = await asked(app, recoverApp);
    expect(await ask.comment(1, "amount 12, currency EUR")).toBe("uninterpretable");
    expect(await ask.told()).toStrictEqual([]);
    const quote = String(posted[0]).replace(/^/gmu, "> ");
    expect(await ask.comment(2, `${quote}\n\namount 12, currency EUR`)).toBe("uninterpretable");
    expect(await ask.askStatus()).toBe(PauseStatus.Pending);
    const [told] = await ask.told();
    expect(told).toContain('{"order": {"orderId": <text>, "amount": <whole number>}}');
    expect(await ask.comment(3, JSON.stringify({ order: ORDER }))).toBe("recorded");
    expect(await ask.askStatus()).not.toBe(PauseStatus.Pending);
  });

  test("a command cannot supply the value: it is acknowledged, told so, and the pause stays open", async ({
    app,
    recoverApp,
  }) => {
    const ask = await asked(app, recoverApp);
    expect(await ask.comment(1, `/approve ${ask.pauseId}`)).toBe("not-taken");
    expect((await ask.told())[0]).toContain("This request does not take that answer.");
    expect(await ask.askStatus()).toBe(PauseStatus.Pending);
    expect(ask.errors).toStrictEqual([]);
  });

  test("a comment is acknowledged once its answer is recorded, whatever the run does after; the next is told so", async ({
    app,
    recoverApp,
    clock,
  }) => {
    const ask = await asked(app, recoverApp);
    let runs = 0;
    world.onPay = () => {
      runs += 1;
      throw new Error("bank down");
    };
    const answer = JSON.stringify({ order: ORDER });
    expect(await ask.comment(1, answer)).toBe("recorded");
    await clock.advance(seconds(31));
    await expect.poll(() => runs).toBeGreaterThan(0);
    expect(await ask.comment(2, `/approve ${ask.pauseId}`)).toBe("already-answered");
    expect((await ask.told())[0]).toContain(
      "This request was already answered. This comment changed nothing.",
    );
  });
});
