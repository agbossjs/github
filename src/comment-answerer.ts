import type { W3CTraceContext } from "@agboss/core";
import { actorOf } from "./actor.js";
import { isAddressed } from "./addressed.js";
import { refusalOf, type Verdict } from "./answer-refusal.js";
import { isMixedCommand, readComment, type GitHubAnswer, type ReadComment } from "./answer.js";
import type { GitHubAnswerRules } from "./answer-rules.js";
import { UNCLEAR, type CommentPlace } from "./card-thread.js";
import type { CommentBinding } from "./comment-binding.js";
import { isHeard } from "./eligibility.js";
import { issueKeyOf } from "./issue-ref.js";
import { pauseAbove, pauseById, type FoundPause, type LookupOptions } from "./pause-lookup.js";
import type { Addressee, PersonTeller } from "./person-teller.js";
import { SaidNotes } from "./said-notes.js";
import type { GitHubWebhookApp } from "./webhook-app.js";
import type { IssueCommentEvent } from "./webhook-payload.js";

const verdict = (status: number, result: string): Verdict => ({ status, result });

/** GitHub sends a failed delivery again only when somebody asks it to, so the person is asked to. */
const NOT_RECORDED = "This was not recorded. Please comment again.";

/** The words are for a request, and nobody can say which: never guessed. The channel is named: another one of the thread may have taken them. */
const notClear = (channel: string): Verdict => ({
  status: 202,
  result: UNCLEAR,
  text: `Nothing was recorded for the channel "${channel}": I cannot tell which of its requests you mean. Please name it: \`/approve <id>\`, \`/reject <id>\` or \`/answer <id> <your answer>\`, with the id on its card.`,
});

/** With more lines than its own a command is only words, and most requests take no words: how to write it is said too. */
const withHint = (answer: GitHubAnswer, told: Verdict): Verdict =>
  isMixedCommand(answer) && told.result === "uninterpretable"
    ? {
        ...told,
        text: `${String(told.text)}\n\nA command is one line, with nothing below it: \`/approve <your reason>\` or \`/reject <your reason>\`.`,
      }
    : told;

export interface AnswererOptions extends LookupOptions {
  /**
   * The login the channel comments as: `my-app[bot]` for a GitHub App, the user of a token. With it, a comment that
   * mentions the bot and is not taken is told why, and a comment that opens with the mention is read without it.
   */
  readonly botLogin?: string;
}

/** What a comment is told apart by: who wrote it where, and whether it is clearly meant for the bot that asked `pauseId`. */
interface Commenter extends Addressee {
  readonly at: CommentPlace;
  isMeant(pauseId: string): boolean;
}

/**
 * Records what a comment says as the answer of the pause it belongs to, as the person GitHub says wrote it; whether that
 * person may answer is the core's. Someone whose answer to a pause of this channel is not taken is told why, when it was
 * clearly meant for the bot: a command, or a comment that `isAddressed`. Any other talk on the thread is passed over.
 * An answer lost for a reason of ours is told whoever it was meant for, once for an ask and an outage. A person is told
 * once for a request why their words were not taken, so that a robot with an account like a person's gets no second
 * answer to answer.
 */
export class CommentAnswerer {
  readonly #lost = new SaidNotes();
  readonly #explained = new SaidNotes();

  constructor(
    private readonly app: GitHubWebhookApp,
    private readonly options: AnswererOptions,
    private readonly rules: GitHubAnswerRules,
    private readonly teller: PersonTeller,
    private readonly binding: CommentBinding,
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
      login: sender.login,
      at: { issue, commentId: comment.id },
      isMeant: (pauseId: string) =>
        read.isCommand || isAddressed(comment.body, pauseId, this.options.botLogin),
    };
    return this.#answerAs(commenter, read, traceContext);
  }

  async #answerAs(
    person: Commenter,
    read: ReadComment,
    traceContext: W3CTraceContext | undefined,
  ): Promise<Verdict> {
    const isMeant = person.isMeant(String(read.pauseId ?? read.quoted[0]));
    let found: FoundPause | typeof UNCLEAR | undefined;
    try {
      found = await this.#find(read, person.at, isMeant);
    } catch (error) {
      // whether the thread has an ask of ours is not known: only a comment meant for the bot is told
      if (isMeant) this.#tellLost(person, read.pauseId);
      throw error;
    }
    if (found === UNCLEAR) {
      const unclear = notClear(this.options.channel);
      if (isMeant) this.#explain(person, issueKeyOf(person.issue), unclear);
      return unclear;
    }
    // "thanks!" below a closed request is for nobody
    if (found === undefined || (!found.isOpen && !person.isMeant(found.pauseId)))
      return verdict(202, "no-pause");
    return this.#answerPause(found, read.answer, person, traceContext);
  }

  async #find(
    { pauseId, quoted }: ReadComment,
    at: CommentPlace,
    isMeant: boolean,
  ): Promise<FoundPause | typeof UNCLEAR | undefined> {
    if (pauseId !== undefined) return pauseById(this.app, this.options, { ...at, pauseId });
    const found = await pauseAbove(this.app, this.options, at, isMeant);
    if (found === undefined || found === UNCLEAR) return found;
    // a quote shows text from outside too: it can only say that the nearest card is not the one meant
    return quoted.every((one) => one === found.pauseId) ? found : UNCLEAR;
  }

  async #answerPause(
    found: FoundPause,
    answer: GitHubAnswer,
    person: Commenter,
    traceContext: W3CTraceContext | undefined,
  ): Promise<Verdict> {
    try {
      const told = await this.#record(found, answer, person, traceContext);
      if (told.text === undefined) this.#lost.clear();
      else if (person.isMeant(found.pauseId))
        this.#explain(person, found.pauseId, withHint(answer, told));
      return told;
    } catch (error) {
      this.#tellLost(person, found.pauseId);
      throw error;
    }
  }

  /** Says why the words were not taken, once for the person and the request (`about`; the thread, when none is known). */
  #explain(person: Addressee, about: string, { text = "" }: Verdict): void {
    const key = `${person.login} ${about}`;
    if (this.#explained.has(key)) return;
    this.#explained.add(key);
    this.teller.tell(person, text, () => {
      this.#explained.remove(key);
    });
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
    { login, at }: Commenter,
    traceContext: W3CTraceContext | undefined,
  ): Promise<Verdict> {
    // the same comment, delivered again, never answers a second request
    if (!(await this.binding.bind(at.issue, at.commentId, pauseId)))
      return notClear(this.options.channel);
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
