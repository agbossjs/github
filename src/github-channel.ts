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

/** How many pauses are remembered as logged; past it one may be logged again. */
const TAKEN_BACK_LIMIT = 10_000;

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

  /** The pauses whose answer was logged as taken back, by this instance. */
  readonly #takenBack = new Set<string>();

  constructor(
    protected readonly writer: GitHubWritePort,
    protected readonly reader: GitHubReadPort,
    /**
     * Where a notice that names no card, and a poll that passes over an answer, say so (`deps: [..., Logger, Clock]`, both);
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
    const posted =
      (await cards.find(issue, ask.pauseId)) ??
      (await this.writer.createComment(issue, renderCard(ask)));
    if (ask.replaces !== undefined)
      await cards.applyFound(issue, ask.replaces.pauseId, replacedUpdate());
    return ChannelOutcome.awaitReply({ externalRef: externalRefOf(issue, posted.id) });
  }

  /** NAT-free mode: reads the thread through the read-only port; never writes there. */
  poll(ask: ChannelPollAsk<TTarget>): Promise<ChannelPollOutcome<TTarget>> {
    return pollThread<TTarget>(this.reader, ask, this.answerRules(), () => {
      this.#logTakenBack(ask.pauseId);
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

  /** Once for a pause: every poll finds the same comments. The log has no word of them. */
  #logTakenBack(pauseId: string): void {
    if (this.#takenBack.has(pauseId)) return;
    if (this.#takenBack.size >= TAKEN_BACK_LIMIT) this.#takenBack.clear();
    this.#takenBack.add(pauseId);
    const message = `pause ${pauseId}: an answer is not taken, its author then wrote a comment that cannot be read as one; nobody was told`;
    this.#log(LogLevel.Warn, "github.answer-taken-back", message);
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
