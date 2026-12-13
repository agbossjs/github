import { generateKeyPairSync } from "node:crypto";
import { VirtualClock, testSecret } from "@agboss/core/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GitHubApiError, GitHubClient, type GitHubSettings } from "../src/index.js";
import { clientOver, ioTurns, TOKEN } from "./support/client.js";
import { FakeGitHub } from "./support/fake-github.js";

const THREAD = { owner: "acme", repo: "ledger", number: 7 };
let fake: FakeGitHub;

beforeEach(async () => {
  fake = await new FakeGitHub().start();
});
afterEach(async () => {
  await fake.stop();
});

describe("comments", () => {
  it("are created, and edited, as the personal token", async () => {
    const client = await clientOver(fake);
    const { id } = await client.createComment(THREAD, "hello");
    await client.updateComment(THREAD, id, "edited");
    expect(fake.comments("acme", "ledger", 7).map((one) => one.body)).toStrictEqual(["edited"]);
    expect(fake.requests.map((one) => one.authorization)).toStrictEqual([
      `Bearer ${TOKEN}`,
      `Bearer ${TOKEN}`,
    ]);
    expect(fake.edits.get(id)).toBe(1);
  });

  it("are listed oldest first, with the `since` GitHub filters by", async () => {
    const client = await clientOver(fake);
    fake.add(THREAD, { login: "alice", body: "early" });
    const late = fake.add(THREAD, { login: "alice", body: "late" });
    const listing = await client.listComments({
      issue: THREAD,
      since: new Date(Date.parse(late.created_at)),
    });
    expect(listing.comments.map((one) => one.body)).toStrictEqual(["late"]);
    expect(listing.comments[0]).toMatchObject({
      login: "alice",
      authorType: "User",
      association: "MEMBER",
    });
    expect(fake.requests[0]?.path).toContain(
      `since=${new Date(Date.parse(late.created_at)).toISOString()}`,
    );
  });

  it("are read across pages", async () => {
    const client = await clientOver(fake);
    for (let i = 0; i < 250; i += 1) fake.add(THREAD, { login: "alice", body: `c${String(i)}` });
    const listing = await client.listComments({ issue: THREAD });
    expect(listing.comments).toHaveLength(250);
    expect(listing.comments.at(-1)?.body).toBe("c249");
    expect(fake.count("GET", "/repos/acme/ledger/issues/7/comments")).toBe(3);
  });

  it("fail closed, not truncated, when a thread has more than a listing reads", async () => {
    const client = await clientOver(fake);
    for (let i = 0; i < 1001; i += 1) fake.add(THREAD, { login: "alice", body: "x" });
    await expect(client.listComments({ issue: THREAD })).rejects.toBeInstanceOf(GitHubApiError);
  });

  it("refuse a reference that is no repository before any call is made", async () => {
    const client = await clientOver(fake);
    await expect(client.createComment({ ...THREAD, repo: "../x" }, "b")).rejects.toThrow(TypeError);
    await expect(client.listComments({ issue: { ...THREAD, number: 0 } })).rejects.toThrow(
      TypeError,
    );
    await expect(client.updateComment(THREAD, 0, "b")).rejects.toThrow(TypeError);
    expect(fake.requests).toHaveLength(0);
  });

  it("refuse an answer that is no comment", async () => {
    const client = await clientOver(fake);
    fake.scripted.push({ status: 200 });
    await expect(client.listComments({ issue: THREAD })).rejects.toBeInstanceOf(GitHubApiError);
    await expect(client.createComment(THREAD, "x")).resolves.toBeDefined();
  });
});

describe("a conditional read", () => {
  it("sends the last ETag and takes a 304 as 'unchanged', with the comments it had", async () => {
    const client = await clientOver(fake);
    fake.add(THREAD, { login: "alice", body: "one" });
    const first = await client.listComments({ issue: THREAD });
    const second = await client.listComments({ issue: THREAD });
    expect(first.isUnchanged).toBe(false);
    expect(second.isUnchanged).toBe(true);
    expect(second.comments).toStrictEqual(first.comments);
    expect(fake.requests[0]?.ifNoneMatch).toBeUndefined();
    expect(fake.requests[1]?.ifNoneMatch).toMatch(/^W\/"/u);
    expect(fake.requests.map((one) => one.status)).toStrictEqual([200, 304]);
  });

  it("reads again, in full, when the thread changed", async () => {
    const client = await clientOver(fake);
    fake.add(THREAD, { login: "alice", body: "one" });
    await client.listComments({ issue: THREAD });
    fake.add(THREAD, { login: "alice", body: "two" });
    const again = await client.listComments({ issue: THREAD });
    expect(again.isUnchanged).toBe(false);
    expect(again.comments).toHaveLength(2);
  });

  it("is per client: a restarted one asks in full and finds the same comments", async () => {
    fake.add(THREAD, { login: "alice", body: "one" });
    const before = await (await clientOver(fake)).listComments({ issue: THREAD });
    const after = await (await clientOver(fake)).listComments({ issue: THREAD });
    expect(after.isUnchanged).toBe(false);
    expect(after.comments).toStrictEqual(before.comments);
  });
});

describe("rate limits", () => {
  it("waits out a short Retry-After on the application's clock and retries", async () => {
    const clock = new VirtualClock();
    const client = await clientOver(fake, clock);
    fake.scripted.push({ status: 429, headers: { "retry-after": "3" } });
    const done = client.createComment(THREAD, "x");
    await ioTurns();
    await clock.advance("3s");
    await expect(done).resolves.toMatchObject({ id: expect.any(Number) as number });
    expect(fake.requests.map((one) => one.status)).toStrictEqual([429, 201]);
  });

  it("waits out a secondary-limit 403 and a primary one's reset", async () => {
    const clock = new VirtualClock();
    const client = await clientOver(fake, clock);
    const reset = String(Math.floor(clock.now().getTime() / 1000) + 4);
    fake.scripted.push({
      status: 403,
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset },
    });
    const done = client.createComment(THREAD, "x");
    await ioTurns();
    await clock.advance("4s");
    await expect(done).resolves.toBeDefined();
  });

  it("throws, with the delay, a wait longer than ten seconds, and spends no retry on it", async () => {
    const client = await clientOver(fake);
    fake.scripted.push({ status: 429, headers: { "retry-after": "120" } });
    const error = await client.createComment(THREAD, "x").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GitHubApiError);
    expect(error).toMatchObject({ status: 429, retryAfterMs: 120_000 });
    expect(fake.requests).toHaveLength(1);
  });

  it("gives up after three limited attempts", async () => {
    const clock = new VirtualClock();
    const client = await clientOver(fake, clock);
    for (let i = 0; i < 3; i += 1)
      fake.scripted.push({ status: 429, headers: { "retry-after": "1" } });
    const done = client.createComment(THREAD, "x").catch((caught: unknown) => caught);
    await ioTurns();
    await clock.advance("1s");
    await ioTurns();
    await clock.advance("1s");
    expect(await done).toMatchObject({ status: 429, retryAfterMs: 1000 });
    expect(fake.requests).toHaveLength(3);
  });

  it("is not fooled by a 403 that is no rate limit", async () => {
    const client = await clientOver(fake);
    fake.scripted.push({ status: 403 });
    await expect(client.createComment(THREAD, "x")).rejects.toMatchObject({ status: 403 });
    expect(fake.requests).toHaveLength(1);
  });
});

describe("errors", () => {
  it("name the call and the status, never the token, the path or the body", async () => {
    const client = await clientOver(fake);
    fake.scripted.push({ status: 500 });
    const error = await client
      .createComment(THREAD, "secret body")
      .catch((caught: unknown) => caught);
    const { message: text } = error as Error;
    expect(text).toBe("GitHub answered POST with status 500");
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("secret body");
    expect(text).not.toContain("ledger");
  });

  it("do not follow a redirect with the token", async () => {
    const client = await clientOver(fake);
    fake.scripted.push({ status: 301, headers: { location: "http://127.0.0.1:1/steal" } });
    await expect(client.createComment(THREAD, "x")).rejects.toBeDefined();
    expect(fake.requests).toHaveLength(1);
  });
});

describe("the API's origin", () => {
  const settings = (apiUrl: string | undefined): GitHubSettings => ({
    auth: { kind: "token", token: testSecret(TOKEN) },
    ...(apiUrl === undefined ? {} : { apiUrl }),
  });

  it.each([
    "http://api.github.com",
    "ftp://x.example",
    "https://u:p@api.github.com",
    "https://api.github.com/?x=1",
    "not a url",
  ])("refuses %s: the token goes only over https (or to a loopback fake)", (url) => {
    expect(() => new GitHubClient(settings(url), new VirtualClock())).toThrow();
  });

  it.each([
    undefined,
    "https://api.github.com",
    "https://ghe.example.com/api/v3/",
    "http://localhost:3000",
    "http://127.0.0.1:9",
    "http://[::1]:9",
  ])("takes %s", (url) => {
    expect(new GitHubClient(settings(url), new VirtualClock())).toBeInstanceOf(GitHubClient);
  });
});

describe("a GitHub App", () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const app = (clock: VirtualClock): GitHubClient =>
    new GitHubClient(
      {
        auth: { kind: "app", appId: "42", installationId: "9", privateKey: testSecret(pem) },
        apiUrl: fake.url,
      },
      clock,
    );

  it("exchanges its JWT for an installation token once and calls with it", async () => {
    const client = app(new VirtualClock());
    await client.createComment(THREAD, "a");
    await client.createComment(THREAD, "b");
    const [exchange, first, second] = fake.requests;
    expect(exchange?.path).toBe("/app/installations/9/access_tokens");
    expect(exchange?.authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/u);
    expect(first?.authorization).toBe("Bearer inst-token-1");
    expect(second?.authorization).toBe("Bearer inst-token-1");
    expect(fake.count("POST", "/app/installations")).toBe(1);
  });

  it("asks once for any number of calls at the same time", async () => {
    const client = app(new VirtualClock());
    await Promise.all([1, 2, 3].map((n) => client.createComment(THREAD, String(n))));
    expect(fake.count("POST", "/app/installations")).toBe(1);
  });

  it("renews the token a minute before it ends", async () => {
    const clock = new VirtualClock();
    const client = app(clock);
    fake.installationToken = {
      token: "t1",
      expiresAt: new Date(clock.now().getTime() + 10 * 60_000).toISOString(),
    };
    await client.createComment(THREAD, "a");
    await clock.advance("8m");
    await client.createComment(THREAD, "b");
    expect(fake.count("POST", "/app/installations")).toBe(1);
    fake.installationToken = { token: "t2", expiresAt: "2099-01-01T00:00:00Z" };
    await clock.advance("1m");
    await client.createComment(THREAD, "c");
    expect(fake.count("POST", "/app/installations")).toBe(2);
    expect(fake.requests.at(-1)?.authorization).toBe("Bearer t2");
  });

  it("drops a token GitHub rejects and calls again with a new one, once", async () => {
    const client = app(new VirtualClock());
    await client.createComment(THREAD, "a");
    fake.installationToken = { token: "t2", expiresAt: "2099-01-01T00:00:00Z" };
    fake.accepted = ["Bearer t2"];
    await client.createComment(THREAD, "b");
    expect(fake.requests.map((one) => one.status)).toStrictEqual([201, 201, 401, 201, 201]);
    fake.accepted = ["Bearer nothing"];
    await expect(client.createComment(THREAD, "c")).rejects.toMatchObject({ status: 401 });
  });

  it("refuses an answer with no usable token", async () => {
    const client = app(new VirtualClock());
    fake.installationToken = { token: "", expiresAt: "2099-01-01T00:00:00Z" };
    await expect(client.createComment(THREAD, "a")).rejects.toThrow(TypeError);
    fake.installationToken = { token: "t", expiresAt: "never" };
    await expect(client.createComment(THREAD, "a")).rejects.toThrow(TypeError);
  });
});
