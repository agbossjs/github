import { Clock } from "@agboss/core";
import { actorOf } from "./actor.js";
import { readComment } from "./answer.js";
import { answerRulesOf, type GitHubAnswerRules } from "./answer-rules.js";
import { DeliveryLedger, DeliveryVerdict } from "./delivery-ledger.js";
import { isHeard } from "./eligibility.js";
import { pauseAbove, pauseById, type FoundPause, type LookupOptions } from "./pause-lookup.js";
import { statusOfRefusal } from "./resume-status.js";
import { isValidSignature } from "./signature.js";
import type { GitHubWebhookApp } from "./webhook-app.js";
import { parseIssueCommentEvent, type IssueCommentEvent } from "./webhook-payload.js";

/** What the webhook did with a delivery: the HTTP status GitHub is answered with, and a word for the log. */
export interface WebhookResult {
  readonly status: number;
  readonly result: string;
}

/** A request as the webhook takes it: its headers (names in any case) and the raw body the signature covers. */
export interface WebhookRequest {
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly body: Uint8Array | string;
}

export interface GitHubWebhookSettings extends LookupOptions {
  /** The secrets a signature may be made with: one, or two during a rotation. Never empty. */
  readonly secrets: readonly string[];
  readonly rules?: Partial<GitHubAnswerRules>;
  readonly clock?: Clock;
  /** Told of an error that was the webhook's own (a 500): never carries a body or a header. */
  readonly onError?: (error: unknown) => void;
}

/** How long a delivery id is remembered, and how many are. */
const LEDGER_AGE_MS = 24 * 60 * 60 * 1000;
const LEDGER_SIZE = 10_000;

const reply = (status: number, result: string): WebhookResult => ({ status, result });

function headerOf(request: WebhookRequest, name: string): string | undefined {
  const entry = Object.entries(request.headers).find(([key]) => key.toLowerCase() === name);
  const value = entry?.[1];
  return typeof value === "string" ? value : value?.[0];
}

/**
 * The signed-webhook half of the channel: the delivery as GitHub sent it in, the pause answered (or the delivery
 * refused) out. Order matters and is fixed: the signature over the raw bytes first — nothing of an unsigned request is
 * read, remembered or answered but a 401 —, then the delivery id (a repeated one is refused, never handled twice), then the
 * event; a comment answers a pause only as the person GitHub says wrote it, and whether that person may is the core's.
 */
export class GitHubWebhook {
  readonly #ledger: DeliveryLedger;
  readonly #rules: GitHubAnswerRules;

  constructor(
    private readonly app: GitHubWebhookApp,
    private readonly settings: GitHubWebhookSettings,
  ) {
    if (settings.secrets.length === 0 || settings.secrets.some((one) => one === ""))
      throw new TypeError("the GitHub webhook needs a non-empty secret");
    const clock = settings.clock ?? app.resolve?.(Clock);
    if (clock === undefined)
      throw new TypeError("the GitHub webhook needs the application's Clock");
    this.#ledger = new DeliveryLedger(clock, LEDGER_AGE_MS, LEDGER_SIZE);
    this.#rules = answerRulesOf(settings.rules);
  }

  async handle(request: WebhookRequest): Promise<WebhookResult> {
    const body = typeof request.body === "string" ? Buffer.from(request.body) : request.body;
    if (!isValidSignature(this.settings.secrets, headerOf(request, "x-hub-signature-256"), body))
      return reply(401, "unsigned");
    const delivery = headerOf(request, "x-github-delivery");
    if (delivery === undefined || delivery === "" || delivery.length > 128)
      return reply(400, "no-delivery-id");
    if (this.#ledger.claim(delivery) === DeliveryVerdict.Duplicate) return reply(409, "replayed");
    let outcome = reply(500, "failed");
    try {
      outcome = await this.#process(headerOf(request, "x-github-event"), body);
    } catch (error) {
      this.settings.onError?.(error);
    } finally {
      if (outcome.status >= 500) this.#ledger.release(delivery);
      else this.#ledger.keep(delivery);
    }
    return outcome;
  }

  async #process(event: string | undefined, body: Uint8Array): Promise<WebhookResult> {
    if (event === "ping") return reply(200, "pong");
    if (event !== "issue_comment") return reply(202, "ignored-event");
    let payload: unknown;
    try {
      payload = JSON.parse(Buffer.from(body).toString("utf8"));
    } catch {
      return reply(400, "not-json");
    }
    const parsed = parseIssueCommentEvent(payload);
    if (parsed === undefined) return reply(400, "malformed");
    return parsed.action === "created" ? this.#answer(parsed) : reply(202, "ignored-action");
  }

  async #answer(parsed: IssueCommentEvent): Promise<WebhookResult> {
    const read = readComment(parsed.comment, this.#rules);
    if (read === undefined) return reply(202, "no-answer");
    // the actor is the sender GitHub names; a comment whose author is anyone else is refused, not trusted
    const { sender } = parsed;
    const isSame =
      sender.login === parsed.comment.login && sender.type === parsed.comment.authorType;
    if (!isSame) return reply(403, "sender-mismatch");
    if (!isHeard(parsed.comment, this.#rules))
      return read.answer.kind === "decision" ? reply(403, "refused") : reply(202, "not-heard");
    const found = await this.#locate(parsed.issue, parsed.comment.id, read.pauseId);
    if (found === undefined) return reply(read.pauseId === undefined ? 202 : 404, "no-pause");
    return this.#resume(found, read.answer, actorOf(parsed.sender.login));
  }

  #locate(
    issue: Parameters<typeof pauseById>[2]["issue"],
    commentId: number,
    pauseId: string | undefined,
  ): Promise<FoundPause | undefined> {
    return pauseId === undefined
      ? pauseAbove(this.app, this.settings, { issue, commentId })
      : pauseById(this.app, this.settings, { issue, pauseId, commentId });
  }

  async #resume(
    found: FoundPause,
    answer: NonNullable<ReturnType<typeof readComment>>["answer"],
    actor: ReturnType<typeof actorOf>,
  ): Promise<WebhookResult> {
    const request =
      answer.kind === "decision"
        ? { pauseId: found.pauseId, decision: answer.decision }
        : { pauseId: found.pauseId, reply: answer.reply };
    try {
      await this.app.resume(request, { tenantId: found.tenantId, actor });
      return reply(200, "resumed");
    } catch (error) {
      const refusal = statusOfRefusal(error);
      if (refusal === undefined) throw error;
      return refusal;
    }
  }
}
