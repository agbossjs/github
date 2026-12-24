import { ValidationError, type Clock } from "@agboss/core";
import { channelRefusalOf, ChannelRefusalReason } from "@agboss/core/channel-transport";
import { verdictOf, type Verdict } from "./answer-refusal.js";
import type { Explanations } from "./explanations.js";
import type { GitHubComment } from "./github-comment.js";
import type { Addressee } from "./person-teller.js";

/**
 * GitHub sends a failed delivery again only when somebody presses Redeliver, so nobody is told that we keep trying: the card says
 * whether the answer was recorded, for it may be.
 */
const NOT_CHECKED =
  "We could not check your answer, and GitHub does not send it again by itself. Look at the card before you answer again.";
const NOT_KNOWN =
  "We do not know whether your answer was saved. Look at the card before you answer again.";

/** An answer that failed: who wrote it, in which comment, for which request. */
export interface FailedComment {
  readonly person: Addressee;
  readonly comment: GitHubComment;
  /** Absent: only the thread is known. */
  readonly pauseId?: string | undefined;
  /** Whether the words are known to be an answer; other people's talk is told nothing. */
  readonly isTold: boolean;
}

/** How many repositories are remembered; past it one may be reported again. */
const REPOSITORIES_LIMIT = 10_000;

/** A refusal for good is the same at any time. */
const ANY_TIME = new Date(0);

/** The core refused the person, at any time and for good. */
export function isPersonRefused(error: unknown): boolean {
  const refusal = channelRefusalOf(error, { answeredAt: ANY_TIME, now: ANY_TIME });
  return refusal?.reason === ChannelRefusalReason.WrongPerson;
}

/** How an answer ends that the lookup or the core did not take, by the comment's own age: the same at every delivery. */
export class FailedAnswers {
  /** The repositories nobody named a tenant for, as reported. */
  readonly #noTenant = new Set<string>();

  constructor(
    private readonly clock: Pick<Clock, "now">,
    private readonly explanations: Explanations,
    private readonly onError: (error: unknown) => void,
  ) {}

  /**
   * The verdict of a refusal, or of an answer that failed for `ANSWER_RETRY_FOR` and is let go, its person told. Throws the error of
   * one that a redelivery may mend, its person told as well.
   */
  endOf(error: unknown, { person, comment, pauseId, isTold }: FailedComment): Verdict {
    if (error instanceof ValidationError.TenantRequired) return this.#withoutTenant(error, person);
    const answeredAt = new Date(comment.createdAt);
    const refusal = channelRefusalOf(error, { answeredAt, now: this.clock.now() });
    if (refusal === undefined || refusal.mayPass === true) {
      const text = refusal === undefined ? NOT_KNOWN : NOT_CHECKED;
      if (isTold) this.explanations.tellLost(person, pauseId, text);
      throw error;
    }
    const verdict = verdictOf(refusal);
    if (refusal.reason !== ChannelRefusalReason.NotPossibleNow) return verdict;
    this.onError(error);
    if (isTold) this.explanations.tellUnconfirmed(person, comment.id, verdict);
    return { status: verdict.status, result: verdict.result };
  }
  /** `resolveTenantId` names no tenant for the repository, so it has no request of ours: reported once, and nobody is told. */
  #withoutTenant(error: unknown, { issue }: Addressee): Verdict {
    const key = `${issue.owner}/${issue.repo}`;
    // Stryker disable next-line MethodExpression: #noTenant is private; toUpperCase() equates the same case-insensitive ASCII owner/repo keys
    const repository = key.toLowerCase();
    if (!this.#noTenant.has(repository)) {
      if (this.#noTenant.size >= REPOSITORIES_LIMIT) this.#noTenant.clear();
      this.#noTenant.add(repository);
      this.onError(error);
    }
    return { status: 202, result: "no-pause" };
  }
}
