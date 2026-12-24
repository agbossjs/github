import {
  Clock,
  PauseRespondent,
  PauseStatus,
  type ListedPause,
  type Page,
  type PausesQuery,
  type ResumeOptions,
  type ResumeRequest,
} from "@agboss/core";
import { VirtualClock } from "@agboss/core/testing";
import { ASKED_AT } from "./asks.js";
import { FakeLimits } from "./fake-limits.js";
import type { GitHubWebhookApp, WebhookScope } from "../../src/index.js";

export interface FakePause {
  readonly pauseId: string;
  readonly tenantId: string;
  readonly externalRef?: string;
  /** The `@Channel` it was asked through. */
  readonly channel?: string;
  /** Default: still open. */
  readonly status?: PauseStatus;
  readonly askedAt?: Date;
  /** Its card is not on the thread any more. */
  readonly isCardDeleted?: boolean;
  /** What somebody edited its card to. */
  readonly cardBody?: string;
  /** The listing leaves its id out (as for an owner's pause). */
  readonly isIdHidden?: boolean;
}

export interface SeenCall {
  readonly request: ResumeRequest;
  readonly options: ResumeOptions | undefined;
}

/** The application the webhook calls: the pauses it lists, and what recording an answer does (scripted). */
export class FakeApp implements GitHubWebhookApp {
  readonly clock = new VirtualClock();
  /** The store of the bindings, shared by every webhook on this application, as by its instances. */
  readonly limits = new FakeLimits(this.clock);
  readonly pauses: FakePause[] = [];
  readonly queries: (PausesQuery & WebhookScope)[] = [];
  readonly resumes: SeenCall[] = [];
  /** What the next answers throw, in order; none left: they succeed. */
  readonly failures: unknown[] = [];
  /** The page size the listing uses (to prove the webhook follows cursors). */
  pageSize = 100;
  /** The listing ignores the `pauseId` it is asked for and the channel (a store that does not filter). */
  isSloppy = false;

  listPauses(query: PausesQuery & WebhookScope = {}): Promise<Page<ListedPause>> {
    this.queries.push(query);
    const scoped = this.pauses.filter((one) => this.#isAsked(one, query));
    const from = Number(query.cursor ?? "0");
    const items = scoped.slice(from, from + this.pageSize).map(
      (one) =>
        ({
          status: PauseStatus.Pending,
          askedAt: ASKED_AT,
          ...one,
          ...(one.isIdHidden === true ? { pauseId: undefined } : {}),
          respondent: PauseRespondent.Delegate,
        }) as Partial<ListedPause> as ListedPause,
    );
    const next = from + this.pageSize;
    return Promise.resolve({
      items,
      ...(next < scoped.length ? { nextCursor: String(next) } : {}),
    });
  }

  resolve<T>(token: abstract new (...args: never[]) => T): T {
    return (token === (Clock as unknown) ? this.clock : this.limits) as T;
  }

  enqueueResume(request: ResumeRequest, options?: ResumeOptions): Promise<unknown> {
    this.resumes.push({ request, options });
    const failure = this.failures.shift();
    return failure === undefined
      ? Promise.resolve({})
      : Promise.reject(failure instanceof Error ? failure : new Error("scripted failure"));
  }

  #isAsked(one: FakePause, query: PausesQuery & WebhookScope): boolean {
    const isTenants = query.tenantId === undefined || one.tenantId === query.tenantId;
    const statuses = [query.status ?? PauseStatus.Pending].flat();
    if (!isTenants || !statuses.includes(one.status ?? PauseStatus.Pending)) return false;
    if (this.isSloppy) return true;
    return (
      (query.pauseId === undefined || one.pauseId === query.pauseId) &&
      (query.channel === undefined || one.channel === query.channel)
    );
  }
}
