import type { Clock, ResumeOptions, ResumeRequest } from "@agboss/core";

/**
 * What the webhook calls on the application: an application of `createApp` is one (tenanted or not). An answer is recorded
 * for a worker to go on with (`enqueueResume`, which runs nothing), so no delivery waits for a run. Give the webhook that
 * very application, not an object that wraps it: the core finds a comment's pause (`findChannelPauses`) by the instance.
 */
export interface GitHubWebhookApp {
  enqueueResume(request: ResumeRequest, options?: ResumeOptions): Promise<unknown>;
  /** Present on a real application: where the webhook finds the application's `Clock` when none is given. */
  resolve?(token: typeof Clock): Clock;
}

/** Fails the webhook's start on an application that cannot record an answer for a worker (a core before 0.1.4). */
export function assertQueuesAnswers(app: Partial<GitHubWebhookApp>): void {
  if (typeof app.enqueueResume !== "function")
    throw new TypeError("the GitHub webhook needs app.enqueueResume (@agboss/core 0.1.4 or newer)");
}
