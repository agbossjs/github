import {
  PauseRespondent,
  PauseStatus,
  type ListedPause,
  type Page,
  type PausesQuery,
  type ResumeOptions,
  type ResumeRequest,
} from "@agboss/core";
import type { GitHubWebhookApp, WebhookScope } from "../../src/index.js";

export interface FakePause {
  readonly pauseId: string;
  readonly tenantId: string;
  readonly externalRef?: string;
  /** The listing leaves its id out (as for an owner's pause). */
  readonly isIdHidden?: boolean;
}

export interface SeenCall {
  readonly request: ResumeRequest;
  readonly options: ResumeOptions | undefined;
}

/** The application the webhook calls: the pauses it lists, and what a resume does (scripted). */
export class FakeApp implements GitHubWebhookApp {
  readonly pauses: FakePause[] = [];
  readonly queries: (PausesQuery & WebhookScope)[] = [];
  readonly resumes: SeenCall[] = [];
  /** What the next resumes throw, in order; none left: they succeed. */
  readonly failures: unknown[] = [];
  /** The page size the listing uses (to prove the webhook follows cursors). */
  pageSize = 100;
  /** The listing ignores the `pauseId` it is asked for (a store that does not filter). */
  isSloppy = false;

  listPauses(query: PausesQuery & WebhookScope = {}): Promise<Page<ListedPause>> {
    this.queries.push(query);
    const scoped = this.pauses.filter(
      (one) =>
        (this.isSloppy || query.pauseId === undefined || one.pauseId === query.pauseId) &&
        (query.tenantId === undefined || one.tenantId === query.tenantId),
    );
    const from = Number(query.cursor ?? "0");
    const items = scoped.slice(from, from + this.pageSize).map(
      (one) =>
        ({
          ...one,
          ...(one.isIdHidden === true ? { pauseId: undefined } : {}),
          respondent: PauseRespondent.Delegate,
          status: PauseStatus.Pending,
        }) as Partial<ListedPause> as ListedPause,
    );
    const next = from + this.pageSize;
    return Promise.resolve({
      items,
      ...(next < scoped.length ? { nextCursor: String(next) } : {}),
    });
  }

  resume(request: ResumeRequest, options?: ResumeOptions): Promise<unknown> {
    this.resumes.push({ request, options });
    const failure = this.failures.shift();
    return failure === undefined
      ? Promise.resolve({})
      : Promise.reject(failure instanceof Error ? failure : new Error("scripted failure"));
  }
}
