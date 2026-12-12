import type { ListedPause, PausesQuery } from "@agboss/core";
import { parseExternalRef, refPrefixOf } from "./external-ref.js";
import type { GitHubIssueRef } from "./issue-ref.js";
import type { GitHubWebhookApp, WebhookScope } from "./webhook-app.js";

/** The pause a comment answers: its id, and its tenant. */
export interface FoundPause {
  readonly pauseId: string;
  readonly tenantId: string;
}

export interface LookupOptions {
  readonly channel?: PausesQuery["channel"];
  /** The tenant a repository's pauses belong to, when the application knows it up front; absent: every tenant is searched. */
  readonly resolveTenantId?: (issue: GitHubIssueRef) => string | undefined;
}

const PAGE_LIMIT = 100;
const MAX_PAGES = 20;

function scopeOf(options: LookupOptions, issue: GitHubIssueRef): WebhookScope {
  const tenantId = options.resolveTenantId?.(issue);
  return tenantId === undefined ? { allTenants: true } : { tenantId };
}

/**
 * The pause a comment names by its id: one indexed lookup, which also says the pause's tenant. A pause whose card is
 * on another thread, or below the comment, is not found, and neither is one with no recorded card yet (fail closed).
 */
export async function pauseById(
  app: GitHubWebhookApp,
  options: LookupOptions,
  request: { issue: GitHubIssueRef; pauseId: string; commentId: number },
): Promise<FoundPause | undefined> {
  const page = await app.listPauses({
    ...scopeOf(options, request.issue),
    pauseId: request.pauseId,
    includePauseIds: true,
  });
  const found = page.items.find((one) => one.pauseId === request.pauseId);
  if (found === undefined) return undefined;
  // bound to the exact delivery: the pause's recorded card is on this thread and above this comment; none recorded, none answered
  return cardAbove(found, request.issue, request.commentId) < 0
    ? undefined
    : { pauseId: request.pauseId, tenantId: found.tenantId };
}

function cardAbove(pause: ListedPause, issue: GitHubIssueRef, commentId: number): number {
  const ref = parseExternalRef(pause.externalRef);
  const isHere = ref !== undefined && refPrefixOf(issue) === refPrefixOf(ref.issue);
  return isHere && ref.commentId < commentId ? ref.commentId : -1;
}

/** Every open pause of the scope with a recorded card, page by page (bounded). */
async function* openPauses(
  app: GitHubWebhookApp,
  options: LookupOptions,
  issue: GitHubIssueRef,
): AsyncGenerator<ListedPause> {
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const listed = await app.listPauses({
      ...scopeOf(options, issue),
      includePauseIds: true,
      limit: PAGE_LIMIT,
      ...(options.channel === undefined ? {} : { channel: options.channel }),
      ...(cursor === undefined ? {} : { cursor }),
    });
    yield* listed.items;
    cursor = listed.nextCursor;
    if (cursor === undefined) return;
  }
}

/**
 * The pause a comment with no id answers: the open pause whose card is the newest one above the comment on its thread
 * (the pause's recorded `externalRef` says where its card is — never a text anyone can write).
 */
export async function pauseAbove(
  app: GitHubWebhookApp,
  options: LookupOptions,
  request: { issue: GitHubIssueRef; commentId: number },
): Promise<FoundPause | undefined> {
  let best: FoundPause | undefined;
  let bestCard = -1;
  for await (const pause of openPauses(app, options, request.issue)) {
    const card = cardAbove(pause, request.issue, request.commentId);
    if (card > bestCard && pause.pauseId !== undefined) {
      best = { pauseId: pause.pauseId, tenantId: pause.tenantId };
      bestCard = card;
    }
  }
  return best;
}
