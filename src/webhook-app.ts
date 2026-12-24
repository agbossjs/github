import type { ResumeOptions, ResumeRequest } from "@agboss/core";

/**
 * What the webhook calls on the application: an application of `createApp` is one (tenanted or not). An answer is recorded
 * for a worker to go on with (`enqueueResume`, which runs nothing), so no delivery waits for a run. Give the webhook that
 * very application, not an object that wraps it: the core finds a comment's pause (`findChannelPauses`) by the instance.
 */
export interface GitHubWebhookApp {
  enqueueResume(request: ResumeRequest, options?: ResumeOptions): Promise<unknown>;
  /** Where the webhook finds the application's `Clock`, when none is given, and its `RateLimitRepository`. */
  resolve<T>(token: abstract new (...args: never[]) => T): T;
}
