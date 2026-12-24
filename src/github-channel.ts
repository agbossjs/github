import {
  ChannelOutcome,
  LogLevel,
  type ChannelAsk,
  type ChannelHandler,
  type ChannelPauseAnswerNotTakenEvent,
  type ChannelPauseClosedEvent,
  type ChannelPauseExpiringEvent,
  type ChannelPauseJoinFailedEvent,
  type ChannelPauseReassignedEvent,
  type ChannelPauseTimeoutChangedEvent,
  type ChannelPollAsk,
  type ChannelPollOutcome,
  type ChannelVerifies,
  type Clock,
  type Logger,
  type PauseInputOf,
} from "@agboss/core";
import { DEFAULT_ANSWER_RULES, type GitHubAnswerRules } from "./answer-rules.js";
import { CardEditor } from "./card-editor.js";
import { renderCard } from "./card.js";
import { externalRefOf, parseExternalRef } from "./external-ref.js";
import { pollThread } from "./github-poll.js";
import { GitHubApiError } from "./github-api-error.js";
import type { GitHubReadPort } from "./github-read-port.js";
import type { GitHubWritePort } from "./github-write-port.js";
import { checkedIssueRef, type GitHubIssueRef } from "./issue-ref.js";
import {
  closedUpdate,
  expiringUpdate,
  joinFailedUpdate,
  notTakenUpdate,
  reassignedUpdate,
  replacedUpdate,
  timeoutUpdate,
} from "./notice-update.js";

/** How many log entries are remembered; past it one may be written again. */
const LOGGED_LIMIT = 10_000;

/** What a channel tells `issueOf`: the pause and what it asks. */
export interface GitHubAsk<TTarget> {
  readonly pauseId: string;
  readonly input: PauseInputOf<TTarget>;
}

/**
 * A pause channel that asks on a GitHub Issue or Pull Request. Extend it, say where a pause's question goes, and
 * declare the class with `@Channel({ name, target, ttl, pollInterval, deps: [GitHubWritePort, GitHubReadPort] })`.
 *
 * `send` posts a card (once per pause, however often it is retried); the notices keep that card true — each applied
 * once per `deliveryId`; answers come back through `githubWebhookListener` (signed webhooks) or through `poll`
 * (no inbound port: the channel reads the thread itself, through the read-only port). Whether the person may answer is
 * the target's `permitAnswer`; the channel only says who the person is.
 */
export abstract class GitHubChannel<TTarget> implements ChannelHandler<TTarget> {
  /** What the webhook and the poll verify of a person: membership of a team, asked at the time of the answer. It names no organisation. */
  readonly verifies: ChannelVerifies = { groups: true };

  /** What this instance logged of its polls: every poll of a pause meets the same again. */
  readonly #logged = new Set<string>();

  constructor(
    protected readonly writer: GitHubWritePort,
    protected readonly reader: GitHubReadPort,
    /**
     * Where a notice that names no card, and a poll that passes over an answer or cannot ask about a team, say so (`deps: [..., Logger, Clock]`, both);
     * absent: they say nothing.
     */
    protected readonly logger?: Logger,
    protected readonly clock?: Clock,
  ) {}

  /** The Issue or Pull Request the pause is asked on: from the pause's input (a repository and a number the workflow chose). */
  protected abstract issueOf(ask: GitHubAsk<TTarget>): GitHubIssueRef;

  /** What a comment must say to answer; override to map `/approve` and `/reject` onto a target other than a tool approval, or to narrow who is heard. */
  protected answerRules(): GitHubAnswerRules {
    return DEFAULT_ANSWER_RULES;
  }

  async send(ask: ChannelAsk<TTarget>): Promise<ChannelOutcome<TTarget>> {
    const issue = checkedIssueRef(this.issueOf(ask));
    const cards = this.#cards();
    // a retried send finds its own card instead of posting a second one: the pause's id is the key
    const { own, isBelowAnother } = await cards.look(issue, ask.pauseId);
    const posted =
      own ?? (await this.writer.createComment(issue, renderCard({ ...ask, isBelowAnother })));
    if (ask.replaces !== undefined)
      await cards.applyFound(issue, ask.replaces.pauseId, replacedUpdate());
    return ChannelOutcome.awaitReply({ externalRef: externalRefOf(issue, posted.id) });
  }

  /** NAT-free mode: reads the thread through the read-only port; never writes there. */
  poll(ask: ChannelPollAsk<TTarget>): Promise<ChannelPollOutcome<TTarget>> {
    return pollThread<TTarget>(this.reader, ask, this.answerRules(), {
      onTakenBack: () => {
        const why = "its author then wrote a comment that cannot be read as one; nobody was told";
        this.#logOnce(ask.pauseId, "github.answer-taken-back", `an answer is not taken, ${why}`);
      },
      onUnclear: () => {
        const why = "it names no request, and more than one may be meant; nobody was told";
        this.#logOnce(ask.pauseId, "github.answer-unclear", `an answer is not taken, ${why}`);
      },
      onError: (error) => {
        // the message of ours names no team, person or address; another's may
        const why = error instanceof GitHubApiError ? error.message : "the lookup failed";
        this.#logOnce(
          ask.pauseId,
          "github.team-unchecked",
          `nobody of its team can answer: ${why}`,
        );
      },
    });
  }

  async onPauseClosed(event: ChannelPauseClosedEvent<TTarget>): Promise<void> {
    await this.#edit(event, closedUpdate(event));
  }

  async onPauseTimeoutChanged(event: ChannelPauseTimeoutChangedEvent<TTarget>): Promise<void> {
    await this.#edit(event, timeoutUpdate(event));
  }

  async onPauseExpiring(event: ChannelPauseExpiringEvent<TTarget>): Promise<void> {
    await this.#edit(event, expiringUpdate(event));
  }

  async onPauseReassigned(event: ChannelPauseReassignedEvent<TTarget>): Promise<void> {
    await this.#edit(event, reassignedUpdate(event));
  }

  async onPauseAnswerNotTaken(event: ChannelPauseAnswerNotTakenEvent<TTarget>): Promise<void> {
    await this.#edit(event, notTakenUpdate(event));
  }

  async onPauseJoinFailed(event: ChannelPauseJoinFailedEvent<TTarget>): Promise<void> {
    await this.#edit(event, joinFailedUpdate());
  }

  #cards(): CardEditor {
    return new CardEditor(this.reader, this.writer);
  }

  /** Once for a pause and a message, without a word of a comment. */
  #logOnce(pauseId: string, code: string, what: string): void {
    const message = `pause ${pauseId}: ${what}`;
    if (this.#logged.has(message)) return;
    if (this.#logged.size >= LOGGED_LIMIT) this.#logged.clear();
    this.#logged.add(message);
    this.#log(LogLevel.Warn, code, message);
  }

  #log(level: LogLevel, code: string, message: string): void {
    if (this.logger === undefined || this.clock === undefined) return;
    this.logger.write({ level, code, message, time: this.clock.now() });
  }

  /** The card is the comment the pause's `externalRef` names, on any instance; a pause with none has no card to edit. */
  async #edit(
    event: { readonly pauseId: string; readonly deliveryId: string; readonly externalRef?: string },
    update: Parameters<CardEditor["apply"]>[1],
  ): Promise<void> {
    const ref = parseExternalRef(event.externalRef);
    if (ref === undefined) {
      const message = `pause ${event.pauseId}: its notice names no GitHub card, nothing edited`;
      this.#log(LogLevel.Info, "github.notice-without-card", message);
      return;
    }
    await this.#cards().apply(
      { ref, pauseId: event.pauseId, deliveryId: event.deliveryId },
      update,
    );
  }
}
