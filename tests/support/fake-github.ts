import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** One call the fake saw: what a test asserts a header or a path on. */
export interface SeenRequest {
  readonly method: string;
  readonly path: string;
  readonly authorization: string | undefined;
  readonly ifNoneMatch: string | undefined;
  /** What the fake answered. */
  status: number;
}

export interface FakeComment {
  id: number;
  body: string;
  user: { login: string; type: string };
  author_association: string;
  created_at: string;
  updated_at: string;
}

export interface NewComment {
  readonly login: string;
  readonly body: string;
  readonly association?: string;
  readonly type?: string;
  /** Written, then edited: `updated_at` differs from `created_at`. */
  readonly isEdited?: boolean;
}

/** The author of the comments the app writes (a person's token): a user, an owner of the repository. */
export const BOT_LOGIN = "agboss-bot";

const COMMENTS = /^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)\/comments$/u;
const COMMENT = /^\/repos\/([^/]+)\/([^/]+)\/issues\/comments\/(\d+)$/u;
const MEMBERSHIP = /^\/orgs\/([^/]+)\/teams\/([^/]+)\/memberships\/([^/]+)$/u;
const TEAM = /^\/orgs\/([^/]+)\/teams\/([^/]+)$/u;
const TOKEN = /^\/app\/installations\/([^/]+)\/access_tokens$/u;

/**
 * A fake of GitHub's REST API on a loopback port, in memory: issue comments (listing with `since` and pages, create,
 * update), conditional reads (`ETag` / `If-None-Match` / `304`), App installation tokens, and the failures a test
 * scripts (rate limits, a rejected token). No network beyond localhost.
 */
export class FakeGitHub {
  readonly requests: SeenRequest[] = [];
  /** Edits made to comments, by comment id. */
  readonly edits = new Map<number, number>();
  /** The next answers to give instead of the real ones. */
  readonly scripted: { status: number; headers?: Record<string, string> }[] = [];
  /** The people of each team (`org/slug`), with how GitHub lists them. */
  readonly teams = new Map<string, Record<string, "active" | "pending">>();
  /** What GitHub answers about any team instead (no permission, a failure). */
  teamStatus: number | undefined;
  /** The token an installation call hands out, and when it ends. */
  installationToken = { token: "inst-token-1", expiresAt: "2099-01-01T00:00:00Z" };
  /** The `Authorization` values the fake accepts; empty: all. */
  accepted: string[] = [];
  #server: Server | undefined;
  #nextId = 1000;
  #clock = Date.parse("2026-01-05T09:00:00Z");
  readonly #threads = new Map<string, FakeComment[]>();

  get url(): string {
    const address = this.#server?.address() as AddressInfo | null | undefined;
    if (address === null || address === undefined)
      throw new Error("the fake GitHub is not listening");
    return `http://127.0.0.1:${String(address.port)}`;
  }

  async start(): Promise<this> {
    this.#server = createServer((req, res) => {
      this.#serve(req, res).catch(() => {
        res.writeHead(500).end();
      });
    });
    await new Promise<void>((resolve) => this.#server?.listen(0, "127.0.0.1", resolve));
    return this;
  }

  async stop(): Promise<void> {
    const server = this.#server;
    if (server === undefined) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) =>
      server.close(() => {
        resolve();
      }),
    );
  }

  /** The thread `owner/repo#number`'s comments. */
  comments(owner: string, repo: string, number: number): FakeComment[] {
    const key = `${owner}/${repo}#${String(number)}`;
    const found = this.#threads.get(key) ?? [];
    this.#threads.set(key, found);
    return found;
  }

  /** A person writes a comment; its id. */
  add(thread: { owner: string; repo: string; number: number }, one: NewComment): FakeComment {
    const created = this.#tick();
    const comment: FakeComment = {
      id: this.#nextId++,
      body: one.body,
      user: { login: one.login, type: one.type ?? "User" },
      author_association: one.association ?? "MEMBER",
      created_at: created,
      updated_at: one.isEdited === true ? this.#tick() : created,
    };
    this.comments(thread.owner, thread.repo, thread.number).push(comment);
    return comment;
  }

  /** How many calls of `method` went to a path starting with `prefix`. */
  count(method: string, prefix: string): number {
    return this.requests.filter((one) => one.method === method && one.path.startsWith(prefix))
      .length;
  }

  #tick(): string {
    this.#clock += 1000;
    return new Date(this.#clock).toISOString().replace(".000Z", "Z");
  }

  async #serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://fake");
    const seen: SeenRequest = {
      method: req.method ?? "GET",
      path: `${url.pathname}${url.search}`,
      authorization: req.headers.authorization,
      ifNoneMatch: req.headers["if-none-match"],
      status: 0,
    };
    this.requests.push(seen);
    const raw = await bodyOf(req);
    const answer = this.scripted.shift() ?? this.#answer(seen, url, raw, req);
    seen.status = answer.status;
    const body = "body" in answer ? answer.body : undefined;
    res.writeHead(answer.status, {
      ...(answer.headers ?? {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  }

  #answer(
    seen: SeenRequest,
    url: URL,
    raw: string,
    req: IncomingMessage,
  ): { status: number; headers?: Record<string, string>; body?: unknown } {
    const isExchange = TOKEN.test(url.pathname);
    const isRejected =
      !isExchange && this.accepted.length > 0 && !this.accepted.includes(seen.authorization ?? "");
    return isRejected ? { status: 401 } : this.#route(seen, url, raw, req);
  }

  #route(
    seen: SeenRequest,
    url: URL,
    raw: string,
    req: IncomingMessage,
  ): { status: number; headers?: Record<string, string>; body?: unknown } {
    const token = TOKEN.exec(url.pathname);
    if (token !== null && seen.method === "POST")
      return {
        status: 201,
        body: { token: this.installationToken.token, expires_at: this.installationToken.expiresAt },
      };
    const list = COMMENTS.exec(url.pathname);
    if (list !== null) return this.#comments(list, seen.method, url, raw, req);
    const one = COMMENT.exec(url.pathname);
    if (one !== null && seen.method === "PATCH") return this.#update(one, raw);
    return seen.method === "GET" ? this.#team(url.pathname) : { status: 404, body: {} };
  }

  #team(path: string): { status: number; body?: unknown } {
    const member = MEMBERSHIP.exec(path);
    if (member !== null) return this.#membership(member);
    const [, org = "", slug = ""] = TEAM.exec(path) ?? [];
    const isThere = this.teams.has(`${org}/${slug}`);
    return isThere ? { status: this.teamStatus ?? 200, body: { slug } } : { status: 404, body: {} };
  }

  #membership([, org = "", slug = "", login = ""]: RegExpExecArray): {
    status: number;
    body?: unknown;
  } {
    if (this.teamStatus !== undefined) return { status: this.teamStatus, body: {} };
    const state = this.teams.get(`${org}/${slug}`)?.[login];
    return state === undefined
      ? { status: 404, body: {} }
      : { status: 200, body: { state, role: "member" } };
  }

  #comments(
    match: RegExpExecArray,
    method: string,
    url: URL,
    raw: string,
    req: IncomingMessage,
  ): { status: number; headers?: Record<string, string>; body?: unknown } {
    const [, owner = "", repo = "", number = ""] = match;
    const thread = this.comments(owner, repo, Number(number));
    if (method === "POST") {
      const { body } = JSON.parse(raw) as { body: string };
      const created = this.#tick();
      const comment: FakeComment = {
        id: this.#nextId++,
        body,
        user: { login: BOT_LOGIN, type: "User" },
        author_association: "OWNER",
        created_at: created,
        updated_at: created,
      };
      thread.push(comment);
      return { status: 201, body: comment };
    }
    const since = url.searchParams.get("since");
    const per = Number(url.searchParams.get("per_page") ?? "30");
    const page = Number(url.searchParams.get("page") ?? "1");
    const visible = thread.filter(
      (one) => since === null || Date.parse(one.updated_at) >= Date.parse(since),
    );
    const body = visible.slice((page - 1) * per, page * per);
    const etag = `W/"${createHash("sha1").update(JSON.stringify(body)).digest("hex")}"`;
    if (req.headers["if-none-match"] === etag) return { status: 304, headers: { etag } };
    return { status: 200, headers: { etag }, body };
  }

  #update(match: RegExpExecArray, raw: string): { status: number; body?: unknown } {
    const id = Number(match[3]);
    const found = [...this.#threads.values()].flat().find((one) => one.id === id);
    if (found === undefined) return { status: 404, body: {} };
    found.body = (JSON.parse(raw) as { body: string }).body;
    found.updated_at = this.#tick();
    this.edits.set(id, (this.edits.get(id) ?? 0) + 1);
    return { status: 200, body: found };
  }
}

async function bodyOf(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req)
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return Buffer.concat(chunks).toString("utf8");
}
