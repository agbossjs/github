import type { ResumeOptions, ResumeRequest } from "@agboss/core";
import type { ChannelTransportApp } from "@agboss/core/testing/contracts";
import type { GitHubWebhookApp } from "../../src/index.js";

/** The contract's fake application records an answer in `resume` only (agbossjs/agboss#1520); the webhook queues it. */
export const queueing = (app: ChannelTransportApp): GitHubWebhookApp => ({
  enqueueResume: (request: ResumeRequest, options?: ResumeOptions) => app.resume(request, options),
  listPauses: (query) => app.listPauses(query),
  resolve: (token) => app.resolve(token),
});
