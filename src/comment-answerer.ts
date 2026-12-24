import type { W3CTraceContext } from "@agboss/core";
import { actorOf } from "./actor.js";
import { isAddressed } from "./addressed.js";
import { refusalOf, type Verdict } from "./answer-refusal.js";
import { readComment, type GitHubAnswer } from "./answer.js";
import type { GitHubAnswerRules } from "./answer-rules.js";
import { isHeard } from "./eligibility.js";
import { pauseAbove, pauseById, type FoundPause, type LookupOptions } from "./pause-lookup.js";
import type { Addressee, PersonTeller } from "./person-teller.js";
import type { GitHubWebhookApp } from "./webhook-app.js";
import type { IssueCommentEvent } from "./webhook-payload.js";

const verdict = (status: number, result: string): Verdict => ({ status, result });

/** GitHub sends a failed delivery again only when somebody asks it to, so the person is asked to. */
const NOT_RECORDED = "Your answer was not recorded. Please comment again.";

export interface AnswererOptions extends LookupOptions {
  /**
   * The login the channel comments as: `my-app[bot]` for a GitHub App, the user of a token. With it, a comment that
   * mentions the bot and is not taken is told why; without it, only one that quotes the card or names its id is.
   */
  readonly botLogin?: string;
}

/** Who commented, and whether they are told when their answer is not taken. */
interface Commenter extends Addressee {
  readonly isTold: boolean;
}

/**
 * Records what a comment says as the answer of the pause it belongs to, as the person GitHub says wrote it; whether that
 * person may answer is the core's. Someone whose answer to a pause of this channel is not taken is told why, when it was
 * clearly meant for the bot: a command, or a comment that `isAddressed`. Any other talk on the thread is passed over.
 */
export class CommentAnswerer {
  constructor(
    private readonly app: GitHubWebhookApp,
    private readonly options: AnswererOptions,
    private readonly rules: GitHubAnswerRules,
    private readonly teller: PersonTeller,
  ) {}

  /** What came of the comment; throws when its answer could not be recorded. */
  async answer(
    { comment, sender, issue }: IssueCommentEvent,
    traceContext: W3CTraceContext | undefined,
  ): Promise<Verdict> {
    const read = readComment(comment, this.rules);
    if (read === undefined) return verdict(202, "no-answer");
    // the actor is the sender GitHub names; a comment whose author is anyone else is refused, not trusted
    if (sender.login !== comment.login || sender.type !== comment.authorType)
      return verdict(202, "sender-mismatch");
    if (!isHeard(comment, this.rules))
      return read.answer.kind === "decision" ? verdict(202, "refused") : verdict(202, "not-heard");
    const at = { issue, commentId: comment.id };
    const { pauseId } = read;
    const found = await (pauseId === undefined
      ? pauseAbove(this.app, this.options, at)
      : pauseById(this.app, this.options, { ...at, pauseId }));
    if (found === undefined) return verdict(202, "no-pause");
    const isTold =
      read.answer.kind === "decision" ||
      isAddressed(comment.body, found.pauseId, this.options.botLogin);
    return this.#answerPause(
      found,
      read.answer,
      { issue, login: sender.login, isTold },
      traceContext,
    );
  }

  async #answerPause(
    found: FoundPause,
    answer: GitHubAnswer,
    person: Commenter,
    traceContext: W3CTraceContext | undefined,
  ): Promise<Verdict> {
    try {
      const told = await this.#record(found, answer, person.login, traceContext);
      if (person.isTold && told.text !== undefined) this.teller.tell(person, told.text);
      return told;
    } catch (error) {
      if (person.isTold) this.teller.tell(person, NOT_RECORDED);
      throw error;
    }
  }

  async #record(
    { pauseId, tenantId }: FoundPause,
    answer: GitHubAnswer,
    login: string,
    traceContext: W3CTraceContext | undefined,
  ): Promise<Verdict> {
    const said =
      answer.kind === "decision" ? { decision: answer.decision } : { reply: answer.reply };
    try {
      await this.app.enqueueResume(
        { pauseId, ...said },
        {
          tenantId,
          actor: actorOf(login),
          ...(traceContext === undefined ? {} : { traceContext }),
        },
      );
      return verdict(200, "recorded");
    } catch (error) {
      const refusal = refusalOf(error);
      if (refusal === undefined) throw error;
      return refusal;
    }
  }
}
