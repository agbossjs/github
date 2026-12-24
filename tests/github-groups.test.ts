/**
 * A review for a GitHub team, on a real application: the core takes the answer only of a person the channel verified, and the
 * channel asks GitHub at the time of the answer. Whatever goes wrong there makes no member.
 */
import {
  Channel,
  Injectable,
  LogLevel,
  PauseStatus,
  type LogEntry,
  type PauseAssignee,
} from "@agboss/core";
import { findChannelPauses } from "@agboss/core/channel-transport";
import { testWith, VirtualClock, type TestApp } from "@agboss/core/testing";
import { days, seconds } from "@agboss/core/units";
import { afterEach, beforeEach, describe, expect } from "vitest";
import {
  GitHubChannel,
  GitHubReadPort,
  GitHubWebhook,
  GitHubWritePort,
  type CommentListing,
  type GitHubClient,
  type GitHubIssueRef,
  type ListCommentsRequest,
  type TeamMemberRequest,
} from "../src/index.js";
import type { LookupOptions } from "../src/pause-lookup.js";
import { pollAsk } from "./support/asks.js";
import { clientOver } from "./support/client.js";
import { FakeGitHub } from "./support/fake-github.js";
import { ReviewTask, askReview, groupApplication } from "./support/group-application.js";
import { THREAD } from "./support/target.js";
import { commentPayload, SECRET, signed } from "./support/webhook.js";

const CHANNEL = "review-github";
const FINANCE = "acme/finance";
const REFUSED = "You may not answer this request.";
const UNCHECKED =
  "I could not check whether you may answer this request, so nothing was recorded. Please comment again.";

let fake: FakeGitHub;
let client: GitHubClient;

@Injectable({ effect: "writes-external" })
class Writer extends GitHubWritePort {
  createComment(issue: GitHubIssueRef, body: string): Promise<{ readonly id: number }> {
    return client.createComment(issue, body);
  }
  updateComment(issue: GitHubIssueRef, commentId: number, body: string): Promise<void> {
    return client.updateComment(issue, commentId, body);
  }
}

@Injectable({ effect: "reads" })
class Reader extends GitHubReadPort {
  listComments(request: ListCommentsRequest): Promise<CommentListing> {
    return client.listComments(request);
  }
  isTeamMember(request: TeamMemberRequest): Promise<boolean> {
    return client.isTeamMember(request);
  }
}

@Channel({
  name: CHANNEL,
  description: "Asks for a review on an issue",
  target: ReviewTask,
  ttl: days(1),
  deps: [GitHubWritePort, GitHubReadPort],
  pollInterval: seconds(30),
})
class ReviewGitHub extends GitHubChannel<ReviewTask> {
  protected override issueOf(): GitHubIssueRef {
    return THREAD;
  }
}

const test = testWith(groupApplication(ReviewGitHub, [Writer, Reader]), {
  allowNetwork: ["127.0.0.1"],
});

beforeEach(async () => {
  fake = await new FakeGitHub().start();
  client = await clientOver(fake);
});
afterEach(async () => {
  await fake.stop();
});

const comments = () => fake.comments(THREAD.owner, THREAD.repo, THREAD.number);

async function asked(
  app: TestApp,
  assignees: readonly PauseAssignee[] | undefined,
  scope: Pick<LookupOptions, "allTenants" | "resolveTenantId"> = { allTenants: true },
) {
  expect(await askReview(app, assignees)).toBe("paused");
  const errors: unknown[] = [];
  const webhook = new GitHubWebhook(app, {
    secrets: [SECRET],
    writer: client,
    reader: client,
    channel: CHANNEL,
    onError: (error) => errors.push(error),
    ...scope,
  });
  const query = { channel: CHANNEL, allTenants: true } as const;
  const { pauseId = "" } = (await findChannelPauses(app, query)).items[0] ?? {};
  return {
    pauseId,
    errors,
    card: () => comments()[0]?.body ?? "",
    say: async (login = "ann", body = "/approve") => {
      const { id } = fake.add(THREAD, { login, body });
      return webhook.handle(signed(commentPayload({ login, body, commentId: id })));
    },
    isOpen: async () => {
      const { items } = await findChannelPauses(app, { ...query, pauseId });
      return items[0]?.status === PauseStatus.Pending;
    },
    told: async () => {
      await webhook.settled();
      return comments().flatMap(({ body }) =>
        body.startsWith("<!-- agboss-note -->") ? [body.split("\n")[1]] : [],
      );
    },
  };
}
const teamCalls = () => fake.count("GET", "/orgs/");

describe("a review for a team is answered by its members, as GitHub lists them now", () => {
  test("a member answers; the card mentions the team", async ({ app }) => {
    fake.teams.set(FINANCE, { ann: "active" });
    const ask = await asked(app, [{ group: FINANCE }]);
    expect(ask.card()).toContain(`cc @${FINANCE}`);
    expect(await ask.say()).toStrictEqual({ status: 200, result: "recorded" });
    expect(await ask.isOpen()).toBe(false);
    expect(await ask.told()).toStrictEqual([]);
  });

  test("a member of the second team answers", async ({ app }) => {
    fake.teams.set("acme/risk", { ann: "active" });
    const ask = await asked(app, [{ group: FINANCE }, { group: "acme/risk" }]);
    expect((await ask.say()).result).toBe("recorded");
  });

  test("nobody else does, and is told so", async ({ app }) => {
    fake.teams.set(FINANCE, { bob: "active" });
    const ask = await asked(app, [{ group: FINANCE }]);
    expect(await ask.say()).toMatchObject({ status: 200, result: "refused" });
    expect(await ask.isOpen()).toBe(true);
    expect(await ask.told()).toStrictEqual([`@ann ${REFUSED}`]);
  });

  test("one who is invited is no member yet", async ({ app }) => {
    fake.teams.set(FINANCE, { ann: "pending" });
    const ask = await asked(app, [{ group: FINANCE }]);
    expect((await ask.say()).result).toBe("refused");
    expect(await ask.isOpen()).toBe(true);
  });

  test("membership is asked anew for every answer: one who left the team does not answer", async ({
    app,
  }) => {
    fake.teams.set(FINANCE, { ann: "active" });
    const ask = await asked(app, [{ group: FINANCE }]);
    expect((await ask.say("ann", '{"approved": "maybe"}')).result).not.toBe("recorded");
    fake.teams.set(FINANCE, {});
    expect((await ask.say()).result).toBe("refused");
    expect(await ask.isOpen()).toBe(true);
    expect(teamCalls()).toBe(3); // the last asks too whether the team is there
  });

  test("a plain text is a person: a team's name as one lets no member in", async ({ app }) => {
    fake.teams.set(FINANCE, { ann: "active" });
    const ask = await asked(app, [FINANCE]);
    expect((await ask.say()).result).toBe("refused");
    expect(teamCalls()).toBe(0);
  });

  test("a group that names no team has no member, and GitHub is not asked", async ({ app }) => {
    const ask = await asked(app, [{ group: "acme/../users" }]);
    expect(ask.card()).not.toContain("cc @");
    expect((await ask.say()).result).toBe("refused");
    expect(teamCalls()).toBe(0);
  });

  test("an organisation fails at the ask: the channel verifies none", async ({ app }) => {
    const review = askReview(app, [{ id: "ann", orgId: "acme" }]);
    expect(await review.catch(() => "failed")).not.toBe("paused");
    expect(comments()).toStrictEqual([]);
  });
});

describe("a team GitHub says nothing of has no member", () => {
  for (const status of [401, 403, 500, 503])
    test(`GitHub answers ${String(status)}: nothing is recorded, the person is told to comment again, and then answers`, async ({
      app,
    }) => {
      fake.teams.set(FINANCE, { ann: "active" });
      const ask = await asked(app, [{ group: FINANCE }]);
      fake.teamStatus = status;
      expect(await ask.say()).toMatchObject({ status: 200, result: "unchecked" });
      expect(await ask.isOpen()).toBe(true);
      expect(await ask.told()).toStrictEqual([`@ann ${UNCHECKED}`]);
      expect(ask.errors).toHaveLength(1);
      fake.teamStatus = undefined;
      expect((await ask.say()).result).toBe("recorded");
    });

  test("a team that is gone, or not to be seen, is told to the operator, and its member is not told that they may not answer", async ({
    app,
  }) => {
    const ask = await asked(app, [{ group: FINANCE }]);
    expect((await ask.say()).result).toBe("unchecked");
    expect(await ask.isOpen()).toBe(true);
    expect(await ask.told()).toStrictEqual([`@ann ${UNCHECKED}`]);
    expect(ask.errors.map(String)).toStrictEqual([
      "GitHubApiError: a team that a pause names does not exist, or the token cannot see it",
    ]);
  });

  test("a person named beside the team answers all the same", async ({ app }) => {
    const ask = await asked(app, ["ann", { group: FINANCE }]);
    fake.teamStatus = 403;
    expect((await ask.say()).result).toBe("recorded");
  });
});

describe("a repository the application names no tenant for", () => {
  test("has no request: a command there is acknowledged, its writer told nothing false, and the operator told once", async ({
    app,
  }) => {
    const ask = await asked(app, undefined, { resolveTenantId: () => undefined });
    for (const body of ["/approve", `/approve ${ask.pauseId}`, "just talk"])
      expect(await ask.say("ann", body)).toMatchObject({ status: 202, result: "no-pause" });
    expect(await ask.isOpen()).toBe(true);
    expect(await ask.told()).toStrictEqual([]);
    expect(ask.errors).toHaveLength(1);
  });
});

describe("a team by poll", () => {
  const poll = async (
    assignees: readonly PauseAssignee[],
    app: TestApp,
    pass: () => Promise<void>,
  ) => {
    const ask = await asked(app, assignees);
    fake.add(THREAD, { login: "ann", body: "/approve" });
    await pass();
    return ask;
  };

  test("a member's comment is taken", async ({ app, clock }) => {
    fake.teams.set(FINANCE, { ann: "active" });
    const ask = await poll([{ group: FINANCE }], app, () => clock.advance(seconds(31)));
    await expect.poll(() => ask.isOpen()).toBe(false);
  });

  test("a member's comment is offered again when GitHub's team lookup failed", async ({
    app,
    clock,
  }) => {
    fake.teams.set(FINANCE, { ann: "active" });
    fake.teamStatus = 503;
    const ask = await poll([{ group: FINANCE }], app, () => clock.advance(seconds(31)));
    await expect.poll(teamCalls).toBe(1);
    expect(await ask.isOpen()).toBe(true);
    fake.teamStatus = undefined;
    await expect
      .poll(async () => {
        await clock.advance(seconds(31));
        return ask.isOpen();
      })
      .toBe(false);
  });

  test("a team that is gone is logged once for the pause, by a channel with a logger", async ({
    app,
  }) => {
    const ask = await asked(app, [{ group: FINANCE }]);
    const externalRef = `acme/ledger#7:comment:${String(comments()[0]?.id)}`;
    fake.add(THREAD, { login: "ann", body: "/approve" });
    const entries: LogEntry[] = [];
    const logger = { write: (entry: LogEntry) => entries.push(entry) };
    const channel = new ReviewGitHub(client, client, logger, new VirtualClock());
    const polled = [];
    for (const attempt of [1, 2])
      polled.push(
        await channel.poll(pollAsk({ pauseId: ask.pauseId, externalRef, attempt }) as never),
      );
    expect(polled[0]).toMatchObject({ actor: { id: "ann" } });
    expect(entries).toMatchObject([{ level: LogLevel.Warn, code: "github.team-unchecked" }]);
    expect(entries[0]?.message).toContain("does not exist, or the token cannot see it");
    expect(entries[0]?.message).not.toMatch(/finance|\bann\b/u);
  });

  test("another person's is not, whatever team somebody writes into the card", async ({
    app,
    clock,
  }) => {
    fake.teams.set("evil/team", { ann: "active" });
    const ask = await poll([{ group: FINANCE }], app, async () => {
      const [card] = comments();
      if (card !== undefined) card.body = card.body.replace(FINANCE, "evil/team");
      await clock.advance(seconds(31));
    });
    await expect.poll(teamCalls).toBe(1);
    expect(await ask.isOpen()).toBe(true);
  });
});

describe("the tenants a webhook serves", () => {
  test("with neither a tenant nor allTenants the webhook does not start: whoever deploys it finds out", async ({
    app,
  }) => {
    await app.ready();
    const settings = { secrets: [SECRET], writer: client, reader: client, channel: CHANNEL };
    expect(() => new GitHubWebhook(app, settings)).toThrow(/^\[channel\.tenant-not-named\]/u);
  });

  test("resolveTenantId goes before allTenants: its own pauses are answered", async ({ app }) => {
    const ask = await asked(app, undefined, { resolveTenantId: () => "acme", allTenants: true });
    expect((await ask.say()).result).toBe("recorded");
  });

  test("and never another tenant's", async ({ app }) => {
    const ask = await asked(app, undefined, { resolveTenantId: () => "beta", allTenants: true });
    expect((await ask.say("ann", `/approve ${ask.pauseId}`)).result).toBe("no-pause");
    expect(await ask.isOpen()).toBe(true);
  });

  test("membershipOf skips lookups with no groups and withDeadline aborts on deadline or early finish", async () => {
    const { membershipOf, withDeadline } = await import("../src/membership.js");
    const { AnswerRecorder } = await import("../src/answer-recorder.js");
    const { PauseError } = await import("@agboss/core");
    const controller = new AbortController();
    const res = await membershipOf({ reader: client, signal: controller.signal }, "ann", []);
    expect(res.isUnchecked).toBe(false);
    expect(Object.isFrozen(res.actor)).toBe(false);

    const clock = new VirtualClock();
    let seenSignal: AbortSignal | undefined;
    const deadlinePromise = withDeadline(clock, seconds(3), (signal) => {
      seenSignal = signal;
      return new Promise<string>((resolve) => {
        signal.addEventListener("abort", () => {
          resolve("aborted");
        });
      });
    });
    await clock.advance(seconds(3));
    expect(await deadlinePromise).toBe("aborted");
    expect(seenSignal?.aborted).toBe(true);

    let earlySignal: AbortSignal | undefined;
    const earlyClock = {
      sleep: (_ms: unknown, signal?: AbortSignal) => {
        earlySignal = signal;
        return new Promise<void>(() => undefined);
      },
    };
    await withDeadline(earlyClock, seconds(3), () => Promise.resolve("ok"));
    expect(earlySignal?.aborted).toBe(true);

    const failingReader = { isTeamMember: () => Promise.reject(new Error("down")) };
    const boom = new PauseError.UnknownPause({ message: "gone" });
    const { FakeApp } = await import("./support/fake-app.js");
    const fakeApp = new FakeApp();
    fakeApp.failures.push(boom);
    const recorder = new AnswerRecorder(fakeApp, { reader: failingReader, clock });
    await expect(
      recorder.record(
        {
          pauseId: "a".repeat(32),
          tenantId: "acme",
          isOpen: true,
          takesValue: false,
          assigneeGroups: [FINANCE],
        },
        { kind: "reply", reply: "ok" },
        "ann",
        undefined,
      ),
    ).rejects.toBe(boom);

    const seenActors: unknown[] = [];
    const spyApp = new FakeApp();
    spyApp.enqueueResume = (_req: unknown, opts?: { actor?: unknown }) => {
      seenActors.push(opts?.actor);
      return Promise.resolve({});
    };
    const spyRecorder = new AnswerRecorder(spyApp, { reader: failingReader, clock });
    await spyRecorder.record(
      { pauseId: "b".repeat(32), tenantId: "acme", isOpen: true, takesValue: false },
      { kind: "reply", reply: "ok" },
      "ann",
      undefined,
    );
    expect(Object.isFrozen(seenActors[0])).toBe(false);

    const mixedReader = {
      isTeamMember: ({ slug }: TeamMemberRequest) =>
        slug === "finance" ? Promise.resolve(true) : Promise.reject(new Error("down")),
    };
    const mixed = await membershipOf({ reader: mixedReader, signal: controller.signal }, "ann", [
      FINANCE,
      "acme/risk",
    ]);
    expect(mixed.isUnchecked).toBe(false);
  });

  test("isPersonRefused handles unknown errors and FailedAnswers tracks missing-tenant repos up to its limit", async () => {
    const { ValidationError } = await import("@agboss/core");
    const { Explanations } = await import("../src/explanations.js");
    const { FailedAnswers, isPersonRefused } = await import("../src/failed-answers.js");
    const { PersonTeller } = await import("../src/person-teller.js");
    expect(isPersonRefused(new Error("boom"))).toBe(false);

    const reported: unknown[] = [];
    const teller = new PersonTeller(
      { createComment: () => Promise.resolve({ id: 1 }) },
      () => undefined,
    );
    const failed = new FailedAnswers(new VirtualClock(), new Explanations(teller), (error) =>
      reported.push(error),
    );
    const comment = {
      id: 1,
      body: "/approve",
      login: "ann",
      authorType: "User",
      association: "MEMBER",
      createdAt: "2026-01-05T09:00:00Z",
      updatedAt: "2026-01-05T09:00:00Z",
      isViaApp: false,
    };
    const report = (repo: string) => {
      const issue = { owner: "acme", repo, number: 1 };
      failed.endOf(
        new ValidationError.TenantRequired({ message: "no tenant", operation: "findPauses" }),
        {
          person: { issue, login: "ann" },
          comment,
          isTold: false,
        },
      );
    };
    report("r0");
    report("r1");
    report("r0");
    expect(reported).toHaveLength(2);
    for (let i = 2; i < 10_000; i += 1) report(`r${String(i)}`);
    expect(reported).toHaveLength(10_000);
    report("r0");
    expect(reported).toHaveLength(10_000);
    report("r10000");
    expect(reported).toHaveLength(10_001);
    report("r0");
    expect(reported).toHaveLength(10_002);
  });
});
