import type { ListedPause, Page, PausesQuery, ResumeOptions, ResumeRequest } from "@agboss/core";

/** A listing's scope as the webhook names it: one tenant, or every tenant. */
export type WebhookScope =
  | { readonly tenantId?: string; readonly allTenants?: never }
  | { readonly allTenants: true; readonly tenantId?: never };

/**
 * What the webhook calls on the application: an application of `createApp` is one (tenanted or not). An answer is recorded
 * for a worker to go on with (`enqueueResume`, which runs nothing), so no delivery waits for a run. On a tenanted application the pause's tenant is read from the listing by the pause's id.
 */
export interface GitHubWebhookApp {
  enqueueResume(request: ResumeRequest, options?: ResumeOptions): Promise<unknown>;
  listPauses(query?: PausesQuery & WebhookScope): Promise<Page<ListedPause>>;
  /** Where the webhook finds the application's `Clock`, when none is given, and its `RateLimitRepository`. */
  resolve<T>(token: abstract new (...args: never[]) => T): T;
}

/** Fails the webhook's start on an application that cannot record an answer for a worker (a core before 0.1.4). */
export function assertQueuesAnswers(app: Partial<GitHubWebhookApp>): void {
  if (typeof app.enqueueResume !== "function")
    throw new TypeError("the GitHub webhook needs app.enqueueResume (@agboss/core 0.1.4 or newer)");
}
