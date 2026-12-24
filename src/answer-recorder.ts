import type { Clock, W3CTraceContext } from "@agboss/core";
import { seconds } from "@agboss/core/units";
import { REFUSED, refusalOf, UNCHECKED, type Verdict } from "./answer-refusal.js";
import type { GitHubAnswer } from "./answer.js";
import type { GitHubReadPort } from "./github-read-port.js";
import { membershipOf, withDeadline, type Membership } from "./membership.js";
import type { FoundPause } from "./pause-lookup.js";
import type { GitHubWebhookApp } from "./webhook-app.js";

/** GitHub gives a delivery 10 seconds: the lookup of a team leaves the rest of them to the recording. */
const LOOKUP_LIMIT = seconds(3);

export interface RecorderOptions {
  /** Asks whether the person is of a team the pause is for. */
  readonly reader: Pick<GitHubReadPort, "isTeamMember">;
  readonly clock: Clock;
  readonly onError?: (error: unknown) => void;
}

/** Records an answer as the person GitHub verified, a member of the teams it lists them in. */
export class AnswerRecorder {
  constructor(
    private readonly app: GitHubWebhookApp,
    private readonly options: RecorderOptions,
  ) {}

  /** What came of it; throws what a later comment may mend. */
  async record(
    pause: FoundPause,
    answer: GitHubAnswer,
    login: string,
    traceContext: W3CTraceContext | undefined,
  ): Promise<Verdict> {
    const said =
      answer.kind === "decision" ? { decision: answer.decision } : { reply: answer.reply };
    const { actor, isUnchecked } = await this.#personOf(pause, login);
    try {
      await this.app.enqueueResume(
        { pauseId: pause.pauseId, ...said },
        {
          tenantId: pause.tenantId,
          actor,
          ...(traceContext === undefined ? {} : { traceContext }),
        },
      );
      return { status: 200, result: "recorded" };
    } catch (error) {
      const refusal = refusalOf(error);
      if (refusal === undefined) throw error;
      return isUnchecked && refusal.result === REFUSED ? UNCHECKED : refusal;
    }
  }

  #personOf({ assigneeGroups = [] }: FoundPause, login: string): Promise<Membership> {
    const { clock, reader, onError } = this.options;
    return withDeadline(clock, LOOKUP_LIMIT, (signal) =>
      membershipOf(
        { reader, signal, ...(onError === undefined ? {} : { onError }) },
        login,
        assigneeGroups,
      ),
    );
  }
}
