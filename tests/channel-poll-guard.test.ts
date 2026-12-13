import { Channel, provide } from "@agboss/core";
import { testUnit, testSecret } from "@agboss/core/testing";
import { days, seconds } from "@agboss/core/units";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  GITHUB_SETTINGS,
  GitHubClient,
  GitHubReadPort,
  GitHubWritePort,
  type GitHubSettings,
} from "../src/index.js";
import { PAUSE, pollAsk, sendAsk } from "./support/asks.js";
import { TOKEN } from "./support/client.js";
import { FakeGitHub } from "./support/fake-github.js";
import { RefundChannel, RefundTask, THREAD } from "./support/target.js";

/** A channel whose poll breaks the rule: it writes. */
@Channel({
  name: "writing-github-channel",
  description: "A poll that writes",
  target: RefundTask,
  ttl: days(1),
  pollInterval: seconds(30),
  deps: [GitHubWritePort, GitHubReadPort],
})
class WritingChannel extends RefundChannel {
  override async poll(): ReturnType<RefundChannel["poll"]> {
    await this.writer.createComment(THREAD, "a poll must not write");
    return { kind: "await-reply" } as never;
  }
}

let fake: FakeGitHub;
let settings: GitHubSettings;

beforeEach(async () => {
  fake = await new FakeGitHub().start();
  settings = { auth: { kind: "token", token: testSecret(TOKEN) }, apiUrl: fake.url };
});
afterEach(async () => {
  await fake.stop();
});

const options = () => ({
  services: [GitHubClient, provide(GITHUB_SETTINGS, settings)],
  allowNetwork: ["localhost"],
});

describe("testUnit(Channel): poll in the read-only scope", () => {
  it("lets the channel send through its writing port and poll through its reading one", async () => {
    const unit = testUnit(RefundChannel, options());
    const sent = await unit.run((channel) => channel.send(sendAsk()));
    fake.add(THREAD, { login: "alice", body: "/approve" });
    const { externalRef } = sent.output as { externalRef: string };
    const polled = await unit.run((channel) => channel.poll(pollAsk({ externalRef })));
    expect(polled.output).toMatchObject({ kind: "decided", actor: { id: "alice" } });
    expect(PAUSE).toHaveLength(32);
  });

  it("refuses a poll that writes through the writing port, and nothing reaches GitHub", async () => {
    const unit = testUnit(WritingChannel, options());
    await expect(unit.run((channel) => channel.poll())).rejects.toThrow(
      /poll|read-only|writes-external/u,
    );
    expect(fake.requests).toStrictEqual([]);
  });
});
