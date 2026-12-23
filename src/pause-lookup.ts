import { PauseStatus, type ListedPause, type PausesQuery } from "@agboss/core";
import { parseExternalRef } from "./external-ref.js";
import { issueKeyOf, type GitHubIssueRef } from "./issue-ref.js";
import type { GitHubWebhookApp, WebhookScope } from "./webhook-app.js";

/** The pause a comment answers: its id, its tenant, and whether it still waits for an answer. */
export interface FoundPause {
  readonly pauseId: string;
  readonly tenantId: string;
  readonly isOpen: boolean;
}

export interface LookupOptions {
  /** The `@Channel` whose pauses may be answered; absent: any. */
  readonly channel?: PausesQuery["channel"];
  /** The tenant a repository's pauses belong to, when the application knows it up front; absent: every tenant is searched. */
  readonly resolveTenantId?: (issue: GitHubIssueRef) => string | undefined;
}

const PAGE_LIMIT = 100;
const MAX_PAGES = 20;
const EVERY_STATUS = [
  PauseStatus.Pending,
  PauseStatus.Resolved,
  PauseStatus.Taken,
  PauseStatus.Cancelled,
];

function scopeOf(options: LookupOptions, issue: GitHubIssueRef): WebhookScope {
  const tenantId = options.resolveTenantId?.(issue);
  return tenantId === undefined ? { allTenants: true } : { tenantId };
}

/**
 * The pause a comment names by its id: one indexed lookup, which also says the pause's tenant and whether it is
 * closed. A pause asked through another channel, or whose card is on another thread or below the comment, is not found, and neither is one with no recorded card yet (fail closed).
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
    status: EVERY_STATUS,
  });
  const found = page.items.find((one) => one.pauseId === request.pauseId);
  if (found === undefined || !isOfChannel(found, options)) return undefined;
  // bound to the exact delivery: the pause's recorded card is on this thread and above this comment; none recorded, none answered
  return cardAbove(found, request) === undefined ? undefined : foundPause(found, request.pauseId);
}

/** A listing is not trusted to have filtered by the channel. */
const isOfChannel = (pause: ListedPause, { channel }: LookupOptions): boolean =>
  channel === undefined || pause.channel === channel;

const foundPause = ({ tenantId, status }: ListedPause, pauseId: string): FoundPause => ({
  pauseId,
  tenantId,
  isOpen: status === PauseStatus.Pending,
});

/** The card id a pause recorded, when its card is on the comment's thread (GitHub's names are case-insensitive, so is this) and above it. */
function cardAbove(
  pause: ListedPause,
  request: { issue: GitHubIssueRef; commentId: number },
): number | undefined {
  const ref = parseExternalRef(pause.externalRef);
  const isHere =
    ref !== undefined &&
    issueKeyOf(ref.issue).toLowerCase() === issueKeyOf(request.issue).toLowerCase();
  return isHere && ref.commentId < request.commentId ? ref.commentId : undefined;
}

/** Every open pause of the scope, page by page; `undefined` when there are more than the bound: the newest card may be among the rest. */
async function openPauses(
  app: GitHubWebhookApp,
  options: LookupOptions,
  issue: GitHubIssueRef,
): Promise<readonly ListedPause[] | undefined> {
  const pauses: ListedPause[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const listed = await app.listPauses({
      ...scopeOf(options, issue),
      includePauseIds: true,
      limit: PAGE_LIMIT,
      ...(options.channel === undefined ? {} : { channel: options.channel }),
      ...(cursor === undefined ? {} : { cursor }),
    });
    pauses.push(...listed.items);
    cursor = listed.nextCursor;
    if (cursor === undefined) return pauses;
  }
  return undefined;
}

/**
 * The pause a comment with no id answers: the open pause whose card is the newest one above the comment on its thread
 * (the pause's recorded `externalRef` says where its card is — never a text anyone can write). None when two pauses claim
 * that card, or when the open pauses are too many to read: an answer is never given to a guessed pause.
 */
export async function pauseAbove(
  app: GitHubWebhookApp,
  options: LookupOptions,
  request: { issue: GitHubIssueRef; commentId: number },
): Promise<FoundPause | undefined> {
  const listed = (await openPauses(app, options, request.issue)) ?? [];
  const cards = listed.flatMap((pause) => {
    const card = isOfChannel(pause, options) ? cardAbove(pause, request) : undefined;
    return card === undefined || pause.pauseId === undefined
      ? []
      : [{ card, found: foundPause(pause, pause.pauseId) }];
  });
  const newest = Math.max(...cards.map((one) => one.card));
  const [only, ...others] = cards.filter((one) => one.card === newest);
  return others.length === 0 ? only?.found : undefined;
}
