import type { W3CTraceContext } from "@agboss/core";
import { isAddressed } from "./addressed.js";
import type { AnswerRecorder } from "./answer-recorder.js";
import type { Verdict } from "./answer-refusal.js";
import { isUsable, readComment, type GitHubAnswer, type ReadComment } from "./answer.js";
import type { GitHubAnswerRules } from "./answer-rules.js";
import { SEVERAL, UNCLEAR, type CommentPlace } from "./card-thread.js";
import type { CommentBinding } from "./comment-binding.js";
import { isHeard } from "./eligibility.js";
import type { Explanations } from "./explanations.js";
import type { FailedAnswers } from "./failed-answers.js";
import type { GitHubComment } from "./github-comment.js";
import { issueKeyOf } from "./issue-ref.js";
import { pauseAbove, pauseById, type FoundPause, type LookupOptions } from "./pause-lookup.js";
import type { Addressee } from "./person-teller.js";
import type { StandingComment } from "./standing-comment.js";
import { NOT_USABLE, notClear, WITHDRAWN } from "./unusable-answer.js";
import type { GitHubWebhookApp } from "./webhook-app.js";
import type { IssueCommentEvent } from "./webhook-payload.js";

const verdict = (status: number, result: string): Verdict => ({ status, result });

export interface AnswererOptions extends LookupOptions {
  /**
   * The login the channel comments as: `my-app[bot]` for a GitHub App, the user of a token. With it, a comment that
   * mentions the bot and is not taken is told why, and a comment that opens with the mention is read without it.
   */
  readonly botLogin?: string;
}

/** What a comment is told apart by: who wrote it where, and whether it is clearly meant for the bot that asked `pauseId`. */
interface Commenter extends Addressee {
  readonly comment: GitHubComment;
  readonly at: CommentPlace;
  isMeant(pauseId: string): boolean;
}

/**
 * Records what a comment says as the answer of the pause it belongs to, as the person GitHub says wrote it; whether that
 * person may answer is the core's. Someone whose answer to a pause of this channel is not taken is told why, when it was
 * clearly meant for the bot: a command, or a comment that `isAddressed`. Any other talk on the thread is passed over.
 * An answer lost for a reason of ours is told whoever it was meant for. How often a person is told: `Explanations`.
 */
export class CommentAnswerer {
  constructor(
    private readonly app: GitHubWebhookApp,
    private readonly options: AnswererOptions,
    private readonly rules: GitHubAnswerRules,
    private readonly explanations: Explanations,
    private readonly checks: {
      readonly binding: CommentBinding;
      readonly standing: StandingComment;
      readonly failed: FailedAnswers;
    },
    private readonly recorder: AnswerRecorder,
  ) {}

  /** What came of the comment; throws when its answer could not be recorded. */
  async answer(
    { comment, sender, issue }: IssueCommentEvent,
    traceContext: W3CTraceContext | undefined,
  ): Promise<Verdict> {
    const read = readComment(comment, this.rules, this.options.botLogin);
    if (read === undefined) return verdict(202, "no-answer");
    // the actor is the sender GitHub names; a comment whose author is anyone else is refused, not trusted
    if (sender.login !== comment.login || sender.type !== comment.authorType)
      return verdict(202, "sender-mismatch");
    if (!isHeard(comment, this.rules))
      return read.isCommand ? verdict(202, "refused") : verdict(202, "not-heard");
    const commenter = {
      issue,
      comment,
      login: sender.login,
      at: { issue, commentId: comment.id },
      isMeant: (pauseId: string) =>
        read.isCommand || isAddressed(comment.body, pauseId, this.options.botLogin),
    };
    try {
      return await this.#answerAs(commenter, read, traceContext);
    } catch (error) {
      this.checks.standing.failed(issue, comment.id);
      throw error;
    }
  }

  async #answerAs(
    person: Commenter,
    read: ReadComment,
    traceContext: W3CTraceContext | undefined,
  ): Promise<Verdict> {
    const isMeant = person.isMeant(String(read.pauseId ?? read.quoted[0]));
    let found: FoundPause | typeof UNCLEAR | typeof SEVERAL | undefined;
    try {
      found = await this.#find(read, person.at, isMeant);
    } catch (error) {
      // whether the thread has an ask of ours is not known: only a comment meant for the bot is told
      const { pauseId } = read;
      const { comment } = person;
      return this.checks.failed.endOf(error, { person, comment, pauseId, isTold: isMeant });
    }
    if (found === UNCLEAR || found === SEVERAL)
      // an answer in words that one request alone would have taken is not lost in silence
      return this.#unclear(person, isMeant || (found === SEVERAL && isUsable(read.answer)));
    // "thanks!" below a closed request is for nobody
    if (found === undefined || (!found.isOpen && !person.isMeant(found.pauseId)))
      return verdict(202, "no-pause");
    return this.#answerPause(found, read.answer, person, traceContext);
  }

  /** Which request is meant cannot be told: nothing is recorded, and the person is asked to name it when `isTold`. */
  #unclear(person: Commenter, isTold: boolean): Verdict {
    const unclear = notClear(this.options.channel);
    if (isTold) this.explanations.explain(person, issueKeyOf(person.issue), unclear);
    return unclear;
  }

  async #find(
    { pauseId, quoted }: ReadComment,
    at: CommentPlace,
    isMeant: boolean,
  ): Promise<FoundPause | typeof UNCLEAR | typeof SEVERAL | undefined> {
    if (pauseId !== undefined) return pauseById(this.app, this.options, { ...at, pauseId });
    const found = await pauseAbove(this.app, this.options, at, isMeant);
    switch (found) {
      case undefined:
      case UNCLEAR:
      case SEVERAL:
        return found;
    }
    // a quote of the closed one's card says that it is meant, and talk below it is for nobody
    if (found.isBelowOpen === true && isMeant && quoted.length === 0) return UNCLEAR;
    // a quote shows text from outside too: it can only say that the nearest card is not the one meant
    return quoted.every((one) => one === found.pauseId) ? found : UNCLEAR;
  }

  async #answerPause(
    found: FoundPause,
    answer: ReadComment["answer"],
    person: Commenter,
    traceContext: W3CTraceContext | undefined,
  ): Promise<Verdict> {
    const isMeant = person.isMeant(found.pauseId);
    if (!isUsable(answer)) {
      const told = NOT_USABLE[answer.kind];
      if (isMeant || found.takesValue) this.explanations.explain(person, found.pauseId, told);
      return told;
    }
    const { pauseId } = found;
    const told = await this.#record(found, answer, person, traceContext).catch((error: unknown) =>
      this.checks.failed.endOf(error, { person, comment: person.comment, pauseId, isTold: true }),
    );
    if (told.result === "recorded") this.explanations.recovered();
    else if (isMeant && told.text !== undefined) this.explanations.explain(person, pauseId, told);
    return told;
  }

  async #record(
    found: FoundPause,
    answer: GitHubAnswer,
    { issue, comment, login }: Commenter,
    traceContext: W3CTraceContext | undefined,
  ): Promise<Verdict> {
    const { binding, standing } = this.checks;
    if (!(await standing.holds(issue, comment))) return WITHDRAWN;
    // the same comment, delivered again, never answers a second request
    if (!(await binding.bind(issue, comment.id, found.pauseId)))
      return notClear(this.options.channel);
    return this.recorder.record(found, answer, login, traceContext);
  }
}
