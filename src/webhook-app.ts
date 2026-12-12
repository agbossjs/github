import type {
  Clock,
  ListedPause,
  Page,
  PausesQuery,
  ResumeOptions,
  ResumeRequest,
} from "@agboss/core";

/** A listing's scope as the webhook names it: one tenant, or every tenant. */
export type WebhookScope =
  | { readonly tenantId?: string; readonly allTenants?: never }
  | { readonly allTenants: true; readonly tenantId?: never };

/**
 * What the webhook calls on the application: an application of `createApp` is one (tenanted or not), and so is the
 * core's contract fake. On a tenanted application the pause's tenant is read from the listing by the pause's id.
 */
export interface GitHubWebhookApp {
  resume(request: ResumeRequest, options?: ResumeOptions): Promise<unknown>;
  listPauses(query?: PausesQuery & WebhookScope): Promise<Page<ListedPause>>;
  /** Present on a real application: where the webhook finds the application's `Clock` when none is given. */
  resolve?(token: typeof Clock): Clock;
}
