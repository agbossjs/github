import { PauseStatus } from "@agboss/core";
import {
  findChannelPauses,
  type ChannelPause,
  type ChannelPauseQuery,
} from "@agboss/core/channel-transport";
import { parseExternalRef } from "./external-ref.js";
import { issueKeyOf, type GitHubIssueRef } from "./issue-ref.js";
import type { GitHubWebhookApp } from "./webhook-app.js";

/** The pause a comment answers: its id, its tenant, and whether it still waits for an answer. */
export interface FoundPause {
  readonly pauseId: string;
  readonly tenantId: string;
  readonly isOpen: boolean;
}

export interface LookupOptions {
  /** The name of the `@Channel` whose pauses may be answered: a comment answers no pause asked through another one. */
  readonly channel: string;
  /** The tenant a repository's pauses belong to, when the application knows it up front; absent: every tenant is searched. */
  readonly resolveTenantId?: (issue: GitHubIssueRef) => string | undefined;
}

const PAGE_LIMIT = 100;
const MAX_PAGES = 20;

function scopeOf(
  options: LookupOptions,
  issue: GitHubIssueRef,
): Pick<ChannelPauseQuery, "tenantId"> {
  const tenantId = options.resolveTenantId?.(issue);
  return tenantId === undefined ? {} : { tenantId };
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
  const page = await findChannelPauses(app, {
    ...scopeOf(options, request.issue),
    pauseId: request.pauseId,
  });
  const found = page.items.find((one) => one.pauseId === request.pauseId);
  if (found === undefined || !isOfChannel(found, options)) return undefined;
  // bound to the exact delivery: the pause's recorded card is on this thread and above this comment; none recorded, none answered
  return cardAbove(found, request) === undefined ? undefined : foundPause(found);
}

/** A lookup is not trusted to have filtered by the channel. */
const isOfChannel = (pause: ChannelPause, { channel }: LookupOptions): boolean =>
  pause.channel === channel;

const foundPause = ({ pauseId, tenantId, status }: ChannelPause): FoundPause => ({
  pauseId,
  tenantId,
  isOpen: status === PauseStatus.Pending,
});

/** The card id a pause recorded, when its card is on the comment's thread (GitHub's names are case-insensitive, so is this) and above it. */
function cardAbove(
  pause: ChannelPause,
  request: { issue: GitHubIssueRef; commentId: number },
): number | undefined {
  const ref = parseExternalRef(pause.externalRef);
  const isHere =
    ref !== undefined &&
    issueKeyOf(ref.issue).toLowerCase() === issueKeyOf(request.issue).toLowerCase();
  return isHere && ref.commentId < request.commentId ? ref.commentId : undefined;
}

/** Every open pause of the channel, page by page; `undefined` when there are more than the bound: the newest card may be among the rest. */
async function openPauses(
  app: GitHubWebhookApp,
  options: LookupOptions,
  issue: GitHubIssueRef,
): Promise<readonly ChannelPause[] | undefined> {
  const pauses: ChannelPause[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const listed = await findChannelPauses(app, {
      ...scopeOf(options, issue),
      channel: options.channel,
      limit: PAGE_LIMIT,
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
 * (the pause's `externalRef`, as `send` returned it, says where its card is — never a text anyone can write). None when two pauses claim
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
    return card === undefined ? [] : [{ card, found: foundPause(pause) }];
  });
  const newest = Math.max(...cards.map((one) => one.card));
  const [only, ...others] = cards.filter((one) => one.card === newest);
  return others.length === 0 ? only?.found : undefined;
}
