import type { Clock } from "@agboss/core";
import { seconds, type Milliseconds } from "@agboss/core/units";
import { GitHubApiError } from "./github-api-error.js";

/** One call to GitHub's REST API. */
export interface HttpCall {
  readonly method: "GET" | "POST" | "PATCH";
  /** The path under the API origin, with its query: built by this package from checked parts only. */
  readonly path: string;
  readonly body?: unknown;
  /** The ETag of an earlier answer: sent as `If-None-Match`, so an unchanged resource answers `304` and costs no rate-limit point. */
  readonly etag?: string;
  /** The whole `Authorization` header value. */
  readonly authorization: string;
  readonly signal?: AbortSignal;
}

export interface HttpAnswer {
  /** 200, 201, 204 or 304: every other status is thrown as a `GitHubApiError`. */
  readonly status: number;
  readonly etag?: string;
  readonly json?: unknown;
}

/** The longest wait for a rate limit the call itself sits out (on the application's clock); a longer one is the caller's to retry. */
const MAX_WAIT_MS = seconds(10);
const MAX_ATTEMPTS = 3;
/** A call GitHub does not answer within this long is abandoned (the call's own `signal` may end it sooner). */
const CALL_TIMEOUT_MS = seconds(30);

/** How long GitHub asked us to wait; `undefined` when this answer is no rate limit. */
/** A response read in full: its status and headers, and its JSON when it carries data. */
interface Received {
  readonly status: number;
  readonly headers: Headers;
  readonly json?: unknown;
}

function rateLimitWait(response: Received, nowMs: number): number | undefined {
  const { status, headers } = response;
  if (status !== 429 && status !== 403) return undefined;
  const retryAfter = Number(headers.get("retry-after"));
  if (headers.get("retry-after") !== null && Number.isFinite(retryAfter))
    return Math.max(retryAfter, 0) * 1000;
  if (status === 403 && headers.get("x-ratelimit-remaining") === "0") {
    const reset = Number(headers.get("x-ratelimit-reset"));
    return Number.isFinite(reset) ? Math.max(reset * 1000 - nowMs, 0) : undefined;
  }
  return status === 429 ? 1000 : undefined;
}

async function jsonOf(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new GitHubApiError("GitHub's answer was not JSON", response.status);
  }
}

/**
 * The HTTP layer of `GitHubClient`: `fetch` with the headers GitHub asks for, no redirects (a credential is never
 * forwarded), a deadline, and the rate limits honoured on the application's clock — a `Retry-After` up to ten seconds is
 * waited out (twice at most), a longer one thrown with its delay so the caller's own backoff takes it.
 */
export class GitHubHttp {
  constructor(
    private readonly origin: string,
    private readonly clock: Clock,
  ) {}

  async send(call: HttpCall): Promise<HttpAnswer> {
    for (let attempt = 1; ; attempt += 1) {
      const response = await this.#attempt(call);
      const wait = rateLimitWait(response, this.clock.now().getTime());
      if (wait === undefined) return answerOf(call, response);
      if (wait > MAX_WAIT_MS || attempt >= MAX_ATTEMPTS)
        throw new GitHubApiError("GitHub's rate limit is reached", response.status, wait);
      await this.clock.sleep(wait as Milliseconds, call.signal);
    }
  }

  /** One request, answer read in full, under a deadline kept on the application's clock. */
  async #attempt(call: HttpCall): Promise<Received> {
    const deadline = new AbortController();
    const finished = new AbortController();
    void this.clock.sleep(CALL_TIMEOUT_MS, finished.signal).then(() => {
      if (!finished.signal.aborted) deadline.abort();
    });
    try {
      const response = await this.#fetch(
        call,
        call.signal === undefined
          ? deadline.signal
          : AbortSignal.any([call.signal, deadline.signal]),
      );
      const isData = response.status === 200 || response.status === 201;
      return {
        status: response.status,
        headers: response.headers,
        ...(isData ? { json: await jsonOf(response) } : {}),
      };
    } finally {
      finished.abort();
    }
  }

  #fetch(call: HttpCall, signal: AbortSignal): Promise<Response> {
    return fetch(`${this.origin}${call.path}`, {
      method: call.method,
      redirect: "error",
      signal,
      headers: {
        accept: "application/vnd.github+json",
        authorization: call.authorization,
        "user-agent": "agboss-github",
        "x-github-api-version": "2022-11-28",
        ...(call.body === undefined ? {} : { "content-type": "application/json" }),
        ...(call.etag === undefined ? {} : { "if-none-match": call.etag }),
      },
      ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
    });
  }
}

function answerOf(call: HttpCall, received: Received): HttpAnswer {
  const { status } = received;
  if (status === 304 && call.etag !== undefined) return { status };
  if (status < 200 || status > 299)
    throw new GitHubApiError(
      `GitHub answered ${call.method} with status ${String(status)}`,
      status,
    );
  const etag = received.headers.get("etag");
  return {
    status,
    ...(etag === null ? {} : { etag }),
    ...(received.json === undefined ? {} : { json: received.json }),
  };
}
