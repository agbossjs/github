import type { W3CTraceContext } from "@agboss/core";
import { actorOf } from "./actor.js";
import { CLOSED, refusalOf, type Verdict } from "./answer-refusal.js";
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

/**
 * Records what a comment says as the answer of the pause it belongs to, as the person GitHub says wrote it; whether that
 * person may answer is the core's. Someone whose answer to a pause of this channel is not taken is told why; a comment
 * that belongs to no pause of ours is left alone, for the thread may be another application's too.
 */
export class CommentAnswerer {
  constructor(
    private readonly app: GitHubWebhookApp,
    private readonly lookup: LookupOptions,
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
      return verdict(403, "sender-mismatch");
    if (!isHeard(comment, this.rules))
      return read.answer.kind === "decision" ? verdict(403, "refused") : verdict(202, "not-heard");
    const at = { issue, commentId: comment.id };
    const { pauseId } = read;
    const found = await (pauseId === undefined
      ? pauseAbove(this.app, this.lookup, at)
      : pauseById(this.app, this.lookup, { ...at, pauseId }));
    if (found === undefined) return verdict(202, "no-pause");
    return this.#answerPause(found, read.answer, { issue, login: sender.login }, traceContext);
  }

  async #answerPause(
    found: FoundPause,
    answer: GitHubAnswer,
    person: Addressee,
    traceContext: W3CTraceContext | undefined,
  ): Promise<Verdict> {
    try {
      const told = found.isOpen
        ? await this.#record(found, answer, person.login, traceContext)
        : CLOSED;
      if (told.text !== undefined) this.teller.tell(person, told.text);
      return told;
    } catch (error) {
      this.teller.tell(person, NOT_RECORDED);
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
