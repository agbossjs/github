import type { W3CTraceContext } from "@agboss/core";
import { actorOf } from "./actor.js";
import { CLOSED, refusalOf, type Verdict } from "./answer-refusal.js";
import { readComment, type GitHubAnswer, type ReadComment } from "./answer.js";
import type { GitHubAnswerRules } from "./answer-rules.js";
import { isHeard } from "./eligibility.js";
import { UNCLEAR, type CommentPlace } from "./card-thread.js";
import type { CommentBinding } from "./comment-binding.js";
import { pauseAbove, pauseById, type FoundPause, type LookupOptions } from "./pause-lookup.js";
import type { Addressee, PersonTeller } from "./person-teller.js";
import type { GitHubWebhookApp } from "./webhook-app.js";
import type { IssueCommentEvent } from "./webhook-payload.js";

const verdict = (status: number, result: string): Verdict => ({ status, result });

/** The words are for a request, and nobody can say which: never guessed. The channel is named: another one of the thread may have taken them. */
const notClear = (channel: string | undefined): Verdict & { readonly text: string } => ({
  status: 202,
  result: UNCLEAR,
  text: `Nothing was recorded${channel === undefined ? "" : ` for the channel "${channel}"`}: I cannot tell which of its requests you mean. Please name it: \`/approve <id>\` or \`/reject <id>\`, with the id on its card.`,
});

/** GitHub sends a failed delivery again only when somebody asks it to, so the person is asked to. */
const NOT_RECORDED = "Your answer was not recorded. Please comment again.";

/** The pause a comment answers, and where the comment is. */
interface BoundPause extends FoundPause {
  readonly at: CommentPlace;
}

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
    private readonly binding: CommentBinding,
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
    return this.#answerAt(at, read, { issue, login: sender.login }, traceContext);
  }

  async #answerAt(
    at: CommentPlace,
    { answer, pauseId }: ReadComment,
    person: Addressee,
    traceContext: W3CTraceContext | undefined,
  ): Promise<Verdict> {
    const isCommand = answer.kind === "decision";
    const found = await (pauseId === undefined
      ? pauseAbove(this.app, this.lookup, at, isCommand)
      : pauseById(this.app, this.lookup, { ...at, pauseId }));
    if (found === UNCLEAR) {
      const unclear = notClear(this.lookup.channel);
      if (isCommand) this.teller.tell(person, unclear.text);
      return unclear;
    }
    // "thanks!" below a closed request is for nobody
    if (found === undefined || (!found.isOpen && !isCommand)) return verdict(202, "no-pause");
    return this.#answerPause({ ...found, at }, answer, person, traceContext);
  }

  async #answerPause(
    found: BoundPause,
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
    { pauseId, tenantId, at }: BoundPause,
    answer: GitHubAnswer,
    login: string,
    traceContext: W3CTraceContext | undefined,
  ): Promise<Verdict> {
    // the same comment, delivered again, never answers a second request
    if (!(await this.binding.bind(at.issue, at.commentId, pauseId)))
      return notClear(this.lookup.channel);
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
