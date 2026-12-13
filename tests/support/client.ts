import { VirtualClock, testSecret } from "@agboss/core/testing";
import { GitHubClient, type GitHubSettings } from "../../src/index.js";
import { FakeGitHub } from "./fake-github.js";

export const TOKEN = "ghp_test_token_value";

/** A client over a fake GitHub on a loopback port, authenticated with a personal token. */
export async function clientOver(
  fake: FakeGitHub,
  clock = new VirtualClock(),
): Promise<GitHubClient> {
  await Promise.resolve();
  const settings: GitHubSettings = {
    auth: { kind: "token", token: testSecret(TOKEN) },
    apiUrl: fake.url,
  };
  return new GitHubClient(settings, clock);
}

/** Lets the real I/O of a call to the fake finish and the call reach its next wait on the virtual clock. */
export async function ioTurns(turns = 25): Promise<void> {
  for (let turn = 0; turn < turns; turn += 1)
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
}
