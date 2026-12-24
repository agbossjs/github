import {
  Clock,
  PauseClosedReason,
  PauseError,
  PauseKind,
  PauseStatus,
  type Page,
  type ResumeOptions,
  type ResumeRequest,
} from "@agboss/core";
import type { ChannelPause, ChannelPauseQuery } from "@agboss/core/channel-transport";
import { VirtualClock } from "@agboss/core/testing";
import type { GitHubWebhookApp } from "../../src/index.js";
import { ASKED_AT } from "./asks.js";
import type { FakePauses } from "./channel-pauses.setup.js";
import { FakeLimits } from "./fake-limits.js";

export interface FakePause {
  readonly pauseId: string;
  readonly tenantId: string;
  readonly externalRef?: string;
  /** The `@Channel` it was asked through; default `github`. */
  readonly channel?: string;
  /** The target name; default `refund-tool-approval`. */
  readonly target?: string;
  /** Default: still open. */
  readonly status?: PauseStatus;
  readonly askedAt?: Date;
  /** Its card is not on the thread any more. */
  readonly isCardDeleted?: boolean;
  /** The teams it is for. */
  readonly assigneeGroups?: readonly string[];
  /** What somebody edited its card to. */
  readonly cardBody?: string;
}

export interface SeenCall {
  readonly request: ResumeRequest;
  readonly options: ResumeOptions | undefined;
}

/** The application the webhook calls: the pauses it has, and what recording an answer does (scripted). */
export class FakeApp implements GitHubWebhookApp, FakePauses {
  readonly clock = new VirtualClock();
  /** The store of the bindings, shared by every webhook on this application, as by its instances. */
  readonly limits = new FakeLimits(this.clock);
  readonly pauses: FakePause[] = [];
  readonly queries: ChannelPauseQuery[] = [];
  readonly resumes: SeenCall[] = [];
  /** The pauses whose answer was recorded. */
  readonly taken: string[] = [];
  /** What the next answers throw, in order; none left: they succeed. */
  readonly failures: unknown[] = [];
  /** The page size the lookup uses (to prove the webhook follows cursors). */
  pageSize = 100;
  /** The lookup ignores the `pauseId` it is asked for and the channel (a store that does not filter). */
  isSloppy = false;

  findPauses(query: ChannelPauseQuery): Promise<Page<ChannelPause>> {
    this.queries.push(query);
    const asked = this.pauses.map(found).filter((one) => this.#isAsked(one, query));
    const from = Number(query.cursor ?? "0");
    const next = from + this.pageSize;
    return Promise.resolve({
      items: asked.slice(from, next),
      ...(next < asked.length ? { nextCursor: String(next) } : {}),
    });
  }

  resolve<T>(token: abstract new (...args: never[]) => T): T {
    return (token === (Clock as unknown) ? this.clock : this.limits) as T;
  }

  enqueueResume(request: ResumeRequest, options?: ResumeOptions): Promise<unknown> {
    this.resumes.push({ request, options });
    const failure = this.failures.shift() ?? this.#closedOf(request);
    if (failure === undefined) this.taken.push(request.pauseId);
    return failure === undefined
      ? Promise.resolve({})
      : Promise.reject(failure instanceof Error ? failure : new Error("scripted failure"));
  }

  #closedOf({ pauseId }: ResumeRequest): Error | undefined {
    const pause = this.pauses.find((one) => one.pauseId === pauseId);
    if (pause?.status === undefined || pause.status === PauseStatus.Pending) return undefined;
    const { tenantId } = pause;
    const reason =
      pause.status === PauseStatus.Cancelled
        ? PauseClosedReason.Cancelled
        : PauseClosedReason.Answered;
    return new PauseError.Closed({ pauseId: pause.pauseId, tenantId, reason });
  }

  /** As the core looks up: by its id whatever its status, else the open ones. */
  #isAsked(one: ChannelPause, query: ChannelPauseQuery): boolean {
    if (query.tenantId !== undefined && one.tenantId !== query.tenantId) return false;
    if (query.pauseId === undefined && one.status !== PauseStatus.Pending) return false;
    if (this.isSloppy) return true;
    return (
      (query.pauseId === undefined || one.pauseId === query.pauseId) &&
      one.channel === query.channel
    );
  }
}

const found = (one: FakePause): ChannelPause => ({
  kind: PauseKind.Approval,
  target: "refund-tool-approval",
  channel: "github",
  status: PauseStatus.Pending,
  askedAt: ASKED_AT,
  ...one,
});
