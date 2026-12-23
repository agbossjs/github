import type { IncomingMessage, ServerResponse } from "node:http";
import type { SecretValue } from "./github-settings.js";
import { GitHubWebhook, type GitHubWebhookSettings, type WebhookResult } from "./github-webhook.js";
import { readBody } from "./read-body.js";
import type { GitHubWebhookApp } from "./webhook-app.js";

export interface GitHubWebhookListenerOptions extends Omit<GitHubWebhookSettings, "secrets"> {
  /** The webhook's secret (`secret("GITHUB_WEBHOOK_SECRET")` resolved by `defineEnv`), or two while it is rotated. */
  readonly secret: SecretValue | string | readonly (SecretValue | string)[];
  /** The path it serves; default: any. */
  readonly base?: string;
  /** The largest body read, in bytes; over it `413` and nothing run. Default 1 MiB. */
  readonly maxBodySize?: number;
}

/** The shape `@agboss/core/http` mounts (agbossjs/agboss#1617): it takes the request itself, and bounds the body as it reads it. */
export interface GitHubWebhookListener {
  readonly kind: "node-http";
  /** `http.createServer(listener.handle)`. */
  readonly handle: (req: IncomingMessage, res: ServerResponse) => void;
  /** Resolves once the deliveries in flight are handled and their people told: await it before closing the application. */
  readonly settled: () => Promise<void>;
}

const DEFAULT_MAX_BODY = 1024 * 1024;

const secretsOf = (given: GitHubWebhookListenerOptions["secret"]): readonly string[] =>
  (Array.isArray(given)
    ? (given as readonly (SecretValue | string)[])
    : [given as SecretValue | string]
  ).map((one) => (typeof one === "string" ? one : one.reveal()));

function write(res: ServerResponse, { status, result }: WebhookResult): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ result }));
}

/**
 * `http.createServer(githubWebhookListener(app, { secret, writer }).handle)`: GitHub's `issue_comment` webhook, signed with
 * `X-Hub-Signature-256`, answering the pause its comment answers. Symmetric with `mcpHttpListener`, and not a
 * `@ChannelListener` (which is the application's subscriber to pause notices, outbound).
 */
export function githubWebhookListener(
  app: GitHubWebhookApp,
  options: GitHubWebhookListenerOptions,
): GitHubWebhookListener {
  const { secret, base, maxBodySize, ...rest } = options;
  const webhook = new GitHubWebhook(app, { ...rest, secrets: secretsOf(secret) });
  const limit = maxBodySize ?? DEFAULT_MAX_BODY;
  const inFlight = new Set<Promise<void>>();

  const serve = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    write(res, await answerOf(req));
  };

  const answerOf = async (req: IncomingMessage): Promise<WebhookResult> => {
    if (base !== undefined && new URL(req.url ?? "/", "http://x").pathname !== base)
      return { status: 404, result: "not-found" };
    if (req.method !== "POST") return { status: 405, result: "method-not-allowed" };
    const body = await readBody(req, limit);
    if (body === undefined) return webhook.refuse({ status: 413, result: "too-large" });
    return webhook.handle({ headers: req.headers, body });
  };

  return {
    kind: "node-http",
    handle: (req, res) => {
      const running = serve(req, res)
        .catch((error: unknown) => {
          // nothing here may reject again: an aborted client, a failed read or a throwing onError is told, never unhandled
          try {
            options.onError?.(error);
            if (!res.headersSent && !res.destroyed) write(res, { status: 500, result: "failed" });
          } catch {
            res.destroy();
          }
        })
        .finally(() => inFlight.delete(running));
      inFlight.add(running);
    },
    settled: async () => {
      await Promise.allSettled([...inFlight]);
      await webhook.settled();
    },
  };
}
