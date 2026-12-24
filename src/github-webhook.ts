import { Clock, RateLimitRepository, type W3CTraceContext } from "@agboss/core";
import { assertTakesChannelAnswers } from "@agboss/core/channel-transport";
import { UNCONFIRMED } from "./answer-refusal.js";
import { AnswerRecorder } from "./answer-recorder.js";
import { CommentAnswerer, type AnswererOptions } from "./comment-answerer.js";
import { CommentBinding } from "./comment-binding.js";
import { answerRulesOf, type GitHubAnswerRules } from "./answer-rules.js";
import { DeliveryLedger, DeliveryVerdict } from "./delivery-ledger.js";
import { Explanations } from "./explanations.js";
import { FailedAnswers } from "./failed-answers.js";
import { reportInbound, traceContextOf } from "./inbound-report.js";
import { headerOf, type Headers } from "./request-headers.js";
import { isTenantNamed } from "./pause-lookup.js";
import { PersonTeller } from "./person-teller.js";
import { isValidSignature } from "./signature.js";
import { StandingComment } from "./standing-comment.js";
import type { GitHubReadPort } from "./github-read-port.js";
import type { GitHubWritePort } from "./github-write-port.js";
import type { GitHubWebhookApp } from "./webhook-app.js";
import { parseIssueCommentEvent } from "./webhook-payload.js";

/** What the webhook did with a delivery: the HTTP status GitHub is answered with, and a word for the log. */
export interface WebhookResult {
  readonly status: number;
  readonly result: string;
}

/** A request as the webhook takes it: its headers (names in any case) and the raw body the signature covers. */
export interface WebhookRequest {
  readonly headers: Headers;
  readonly body: Uint8Array | string;
}

export interface GitHubWebhookSettings extends AnswererOptions {
  /** The secrets a signature may be made with: one, or two during a rotation. Never empty. */
  readonly secrets: readonly string[];
  /** Comments on the thread when an answer is not taken, so that the person knows why: the application's `GitHubClient`. */
  readonly writer: Pick<GitHubWritePort, "createComment">;
  /** Reads the thread, and asks whether a person is of a team a pause is for: the application's `GitHubClient`. */
  readonly reader: Pick<GitHubReadPort, "listComments" | "isTeamMember">;
  readonly rules?: Partial<GitHubAnswerRules>;
  readonly clock?: Clock;
  /**
   * The name of the `@Channel` whose pauses this webhook answers: a comment answers no pause asked through another one.
   * The inbound metric (#1612) is told of it too.
   */
  readonly channel: string;
  /** Told of an error that was the webhook's own (a 500, a team that could not be asked, a comment to a person that could not be posted): never carries a body or a header. */
  readonly onError?: (error: unknown) => void;
}

/** How long a delivery id is remembered, and how many are. */
const LEDGER_AGE_MS = 24 * 60 * 60 * 1000;
const LEDGER_SIZE = 10_000;

const reply = (status: number, result: string): WebhookResult => ({ status, result });
const REPLAYED = reply(200, "replayed");

/**
 * What a redelivery may still change: the store was down, or the request was not found (its card may not be stored yet). One that is
 * let go is sent again only when somebody presses Redeliver, and then it is tried again.
 */
const isUnsettled = ({ status, result }: WebhookResult): boolean =>
  status >= 500 || result === "no-pause" || result === UNCONFIRMED;

/** What a second copy of a delivery is told once the first has ended: a repeat, unless there is nothing to repeat. */
const repeatOf = (first: WebhookResult): WebhookResult => (first.status >= 500 ? first : REPLAYED);

/**
 * The signed-webhook half of the channel: the delivery as GitHub sent it in, the pause answered (or the delivery
 * refused) out. Order matters and is fixed: the signature over the raw bytes first — nothing of an unsigned request is
 * read, remembered or answered but a 401 —, then the delivery id (a repeated one is never handled twice), then the event. An answer is
 * recorded with `app.enqueueResume` and a worker goes on with it: a 200 says that it is durable, can never be taken, or could not be confirmed in time.
 * Built on an instance whose recorded answers nobody continues, or with no tenant named where the application has many, it throws.
 */
export class GitHubWebhook {
  readonly #ledger: DeliveryLedger;
  readonly #answerer: CommentAnswerer;
  readonly #teller: PersonTeller;
  /** The deliveries being handled: a second copy of one ends as the first does. */
  readonly #running = new Map<string, Promise<WebhookResult>>();
  readonly #clock: Clock;

  constructor(
    private readonly app: GitHubWebhookApp,
    private readonly settings: GitHubWebhookSettings,
  ) {
    if (settings.secrets.length === 0 || settings.secrets.some((one) => one === ""))
      throw new TypeError("the GitHub webhook needs a non-empty secret");
    assertTakesChannelAnswers(app, { isTenantNamed: isTenantNamed(settings) });
    const clock = settings.clock ?? app.resolve(Clock);
    this.#clock = clock;
    this.#ledger = new DeliveryLedger(clock, LEDGER_AGE_MS, LEDGER_SIZE);
    this.#teller = new PersonTeller(settings.writer, (error) => settings.onError?.(error));
    const rules = answerRulesOf(settings.rules);
    const { reader } = settings;
    const binding = new CommentBinding(app.resolve(RateLimitRepository));
    const explanations = new Explanations(this.#teller);
    const onError = (error: unknown): void => settings.onError?.(error);
    const failed = new FailedAnswers(clock, explanations, onError);
    const checks = { binding, standing: new StandingComment(reader, clock), failed };
    const recorder = new AnswerRecorder(app, { reader, clock, onError });
    this.#answerer = new CommentAnswerer(app, settings, rules, explanations, checks, recorder);
  }

  /** Handles one delivery and tells the inbound metric of it once (#1612), whatever came of it. */
  async handle(request: WebhookRequest): Promise<WebhookResult> {
    const startedAt = this.#clock.monotonicNow();
    let answered = reply(500, "failed");
    try {
      answered = await this.#handle(request);
      return answered;
    } finally {
      this.#report(startedAt, answered);
    }
  }

  async #handle(request: WebhookRequest): Promise<WebhookResult> {
    const body = typeof request.body === "string" ? Buffer.from(request.body) : request.body;
    if (
      !isValidSignature(
        this.settings.secrets,
        headerOf(request.headers, "x-hub-signature-256"),
        body,
      )
    )
      return reply(401, "unsigned");
    const delivery = headerOf(request.headers, "x-github-delivery");
    if (delivery === undefined || delivery === "" || delivery.length > 128)
      return reply(400, "no-delivery-id");
    const running = this.#running.get(delivery);
    if (running !== undefined) return repeatOf(await running);
    if (this.#ledger.claim(delivery) === DeliveryVerdict.Duplicate) return REPLAYED;
    const work = this.#once(delivery, request, body).finally(() => this.#running.delete(delivery));
    this.#running.set(delivery, work);
    return work;
  }

  /** Handles a delivery claimed in the ledger; given back when it failed or found no request, so a redelivery runs again. */
  async #once(
    delivery: string,
    { headers }: WebhookRequest,
    body: Uint8Array,
  ): Promise<WebhookResult> {
    let outcome = reply(500, "failed");
    try {
      outcome = await this.#process(
        headerOf(headers, "x-github-event"),
        body,
        traceContextOf(headers),
      );
    } catch (error) {
      this.settings.onError?.(error);
    } finally {
      if (isUnsettled(outcome)) this.#ledger.release(delivery);
      else this.#ledger.keep(delivery);
    }
    return outcome;
  }

  /** Resolves once every person told so far has been: await it, after the deliveries, before closing the application. */
  settled(): Promise<void> {
    return this.#teller.settled();
  }

  /** Tells the metric of a delivery refused before its body was read; gives the refusal back. */
  refuse(result: WebhookResult): WebhookResult {
    this.#report(this.#clock.monotonicNow(), result);
    return result;
  }

  #report(startedAt: number, answered: WebhookResult): void {
    reportInbound(this.app, this.#clock, this.settings.channel, startedAt, answered);
  }

  async #process(
    event: string | undefined,
    body: Uint8Array,
    traceContext: W3CTraceContext | undefined,
  ): Promise<WebhookResult> {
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
    if (parsed.action !== "created") return reply(202, "ignored-action");
    const { status, result } = await this.#answerer.answer(parsed, traceContext);
    return reply(status, result);
  }
}
