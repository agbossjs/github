import type { W3CTraceContext } from "@agboss/core";
import { actorOf } from "./actor.js";
import { isAddressed } from "./addressed.js";
import { refusalOf, type Verdict } from "./answer-refusal.js";
import { readComment, type GitHubAnswer, type ReadComment } from "./answer.js";
import type { GitHubAnswerRules } from "./answer-rules.js";
import { isHeard } from "./eligibility.js";
import { issueKeyOf, type GitHubIssueRef } from "./issue-ref.js";
import { OutageNotes } from "./outage-notes.js";
import { pauseAbove, pauseById, type FoundPause, type LookupOptions } from "./pause-lookup.js";
import type { Addressee, PersonTeller } from "./person-teller.js";
import type { GitHubWebhookApp } from "./webhook-app.js";
import type { IssueCommentEvent } from "./webhook-payload.js";

const verdict = (status: number, result: string): Verdict => ({ status, result });

/** GitHub sends a failed delivery again only when somebody asks it to, so the person is asked to. */
const NOT_RECORDED = "This was not recorded. Please comment again.";

export interface AnswererOptions extends LookupOptions {
  /**
   * The login the channel comments as: `my-app[bot]` for a GitHub App, the user of a token. With it, a comment that
   * mentions the bot and is not taken is told why, and a comment that opens with the mention is read without it.
   */
  readonly botLogin?: string;
}

/** What a comment is told apart by: who wrote it where, and whether it is clearly meant for the bot. */
interface Commenter extends Addressee {
  readonly isMeant: boolean;
}

/**
 * Records what a comment says as the answer of the pause it belongs to, as the person GitHub says wrote it; whether that
 * person may answer is the core's. Someone whose answer to a pause of this channel is not taken is told why, when it was
 * clearly meant for the bot: a command, or a comment that `isAddressed`. Any other talk on the thread is passed over.
 * An answer lost for a reason of ours is told whoever it was meant for, once for an ask and an outage.
 */
export class CommentAnswerer {
  readonly #lost = new OutageNotes();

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
    const read = readComment(comment, this.rules, this.options.botLogin);
    if (read === undefined) return verdict(202, "no-answer");
    // the actor is the sender GitHub names; a comment whose author is anyone else is refused, not trusted
    if (sender.login !== comment.login || sender.type !== comment.authorType)
      return verdict(202, "sender-mismatch");
    if (!isHeard(comment, this.rules))
      return read.answer.kind === "decision" ? verdict(202, "refused") : verdict(202, "not-heard");
    const person = { issue, login: sender.login };
    const isMeant = (pauseId: string): boolean =>
      read.answer.kind === "decision" || isAddressed(comment.body, pauseId, this.options.botLogin);
    let found: FoundPause | undefined;
    try {
      found = await this.#find(read, { issue, commentId: comment.id });
    } catch (error) {
      // whether the thread has an ask of ours is not known: only a comment meant for the bot is told
      if (isMeant(String(read.pauseId))) this.#tellLost(person, read.pauseId);
      throw error;
    }
    if (found === undefined) return verdict(202, "no-pause");
    const commenter = { ...person, isMeant: isMeant(found.pauseId) };
    return this.#answerPause(found, read.answer, commenter, traceContext);
  }

  #find(
    { pauseId }: ReadComment,
    at: { issue: GitHubIssueRef; commentId: number },
  ): Promise<FoundPause | undefined> {
    return pauseId === undefined
      ? pauseAbove(this.app, this.options, at)
      : pauseById(this.app, this.options, { ...at, pauseId });
  }

  async #answerPause(
    found: FoundPause,
    answer: GitHubAnswer,
    person: Commenter,
    traceContext: W3CTraceContext | undefined,
  ): Promise<Verdict> {
    try {
      const told = await this.#record(found, answer, person.login, traceContext);
      if (told.text === undefined) this.#lost.clear();
      else if (person.isMeant) this.teller.tell(person, told.text);
      return told;
    } catch (error) {
      this.#tellLost(person, found.pauseId);
      throw error;
    }
  }

  /** Asks to comment again, once for the ask in this outage; `pauseId` absent: the ask is not known, the thread is. */
  #tellLost(person: Addressee, pauseId: string | undefined): void {
    const thread = issueKeyOf(person.issue);
    const ask = pauseId ?? thread;
    if (this.#lost.has(ask) || this.#lost.has(thread)) return;
    this.#lost.add(ask);
    this.teller.tell(person, NOT_RECORDED, () => {
      this.#lost.remove(ask);
    });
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
