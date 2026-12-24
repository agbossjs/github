import { PauseStatus } from "@agboss/core";
import {
  findChannelPauses,
  type ChannelPause,
  type ChannelPauseQuery,
} from "@agboss/core/channel-transport";
import {
  nearestCard,
  SEVERAL,
  UNCLEAR,
  type CommentPlace,
  type RecordedCard,
} from "./card-thread.js";
import { parseExternalRef } from "./external-ref.js";
import type { GitHubReadPort } from "./github-read-port.js";
import { issueKeyOf, type GitHubIssueRef } from "./issue-ref.js";
import type { GitHubWebhookApp } from "./webhook-app.js";

/** The pause a comment answers: its id, its tenant and whether an answer can still reach it. */
export interface FoundPause {
  readonly pauseId: string;
  readonly tenantId: string;
  readonly isOpen: boolean;
  /** It waits for a missing value, not for a decision: words below its card are for it. */
  readonly takesValue: boolean;
  /** It is closed, and an older request of the thread is still open: words that name none may be for either. */
  readonly isBelowOpen?: true;
  /** The teams it is for; absent: none. */
  readonly assigneeGroups?: readonly string[];
}

/** The pause is there and its card's reference is not stored yet: a moment later the same comment can be bound to it. */
export class CardNotStoredError extends Error {
  constructor() {
    super("the request's card is not stored yet");
    this.name = "CardNotStoredError";
  }
}

export interface LookupOptions {
  /** Reads the thread, which shows the card nearest to a comment that names no request: the application's `GitHubClient`. */
  readonly reader: Pick<GitHubReadPort, "listComments">;
  /** The name of the `@Channel` whose pauses may be answered: a comment answers no pause asked through another one. */
  readonly channel: string;
  /** The tenant a repository's pauses belong to, when the application knows it up front; it goes before `allTenants`. */
  readonly resolveTenantId?: (issue: GitHubIssueRef) => string | undefined;
  /**
   * The webhook serves every tenant of an application with a `tenantContext`: the pause found says whose it is. Required there
   * for a repository `resolveTenantId` names no tenant of: without it the answers there are not taken, and with neither option the
   * webhook does not start.
   */
  readonly allTenants?: true;
}

/** Whether the webhook says whose pauses it looks up: where the application has a `tenantContext` it does not start without. */
export const isTenantNamed = ({
  resolveTenantId,
  allTenants,
}: Pick<LookupOptions, "resolveTenantId" | "allTenants">): boolean =>
  resolveTenantId !== undefined || allTenants === true;

const PAGE_LIMIT = 100;
const MAX_PAGES = 20;

function scopeOf(
  options: LookupOptions,
  issue: GitHubIssueRef,
): Pick<ChannelPauseQuery, "tenantId" | "allTenants"> {
  const tenantId = options.resolveTenantId?.(issue);
  if (tenantId !== undefined) return { tenantId };
  return options.allTenants === true ? { allTenants: true } : {};
}

/** The pause of this id, open or closed, when it was asked through the webhook's channel. */
async function storedPause(
  app: GitHubWebhookApp,
  options: LookupOptions,
  issue: GitHubIssueRef,
  pauseId: string,
): Promise<ChannelPause | undefined> {
  const page = await findChannelPauses(app, {
    ...scopeOf(options, issue),
    channel: options.channel,
    pauseId,
  });
  const found = page.items.find((one) => one.pauseId === pauseId);
  if (found === undefined || !isOfChannel(found, options)) return undefined;
  if (found.externalRef === undefined && found.status === PauseStatus.Pending)
    throw new CardNotStoredError();
  return found;
}

/**
 * The pause a comment names by its id: one indexed lookup, which also says the pause's tenant and whether it is
 * closed. A pause asked through another channel, or whose card is on another thread or below the comment, is not found
 * (fail closed).
 */
export async function pauseById(
  app: GitHubWebhookApp,
  options: LookupOptions,
  request: CommentPlace & { readonly pauseId: string },
): Promise<FoundPause | undefined> {
  const { issue, pauseId } = request;
  const found = await storedPause(app, options, issue, pauseId);
  // bound to the exact delivery: the pause's recorded card is on this thread and above this comment; none recorded, none answered
  if (found === undefined || cardAbove(found, request) === undefined) return undefined;
  return foundPause(found);
}

/** A lookup is not trusted to have filtered by the channel. */
const isOfChannel = (pause: ChannelPause, { channel }: LookupOptions): boolean =>
  pause.channel === channel;

/** The target of the core's `HoldMissingInputTask`. */
const MISSING_INPUT_TARGET = "agboss-hold-missing-input";

const foundPause = (pause: ChannelPause): FoundPause => ({
  pauseId: pause.pauseId,
  tenantId: pause.tenantId,
  isOpen: pause.status === PauseStatus.Pending,
  takesValue: pause.target === MISSING_INPUT_TARGET,
  ...(pause.assigneeGroups === undefined ? {} : { assigneeGroups: pause.assigneeGroups }),
});

/** The card id a pause recorded, when its card is on the comment's thread (GitHub's names are case-insensitive, so is this) and above it. */
function cardAbove(pause: ChannelPause, request: CommentPlace): number | undefined {
  const ref = parseExternalRef(pause.externalRef);
  const isHere =
    ref !== undefined &&
    issueKeyOf(ref.issue).toLowerCase() === issueKeyOf(request.issue).toLowerCase();
  return isHere && ref.commentId < request.commentId ? ref.commentId : undefined;
}

/** A pause with its card, when that is on the comment's thread and above it. */
function recordedCard(
  pause: ChannelPause,
  request: CommentPlace,
): RecordedCard<FoundPause> | undefined {
  const commentId = cardAbove(pause, request);
  return commentId === undefined ? undefined : { commentId, pause: foundPause(pause) };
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

/** An open pause's card above the comment, and when the pause was asked. */
interface OpenCard extends RecordedCard<FoundPause> {
  readonly askedAt: Date;
}

/** The one open card above the comment, as the application recorded it; `SEVERAL`: more; `UNCLEAR`: two pauses claim it, or there are too many to read. */
async function onlyOpenCard(
  app: GitHubWebhookApp,
  options: LookupOptions,
  request: CommentPlace,
): Promise<OpenCard | typeof UNCLEAR | typeof SEVERAL | undefined> {
  const listed = await openPauses(app, options, request.issue);
  if (listed === undefined) return UNCLEAR;
  const cards = listed.flatMap((one) => {
    const card = isOfChannel(one, options) ? recordedCard(one, request) : undefined;
    return card === undefined ? [] : [{ ...card, askedAt: one.askedAt }];
  });
  const [only, ...others] = cards;
  if (others.length === 0) return only;
  return others.every((one) => one.commentId === only?.commentId) ? UNCLEAR : SEVERAL;
}

/**
 * The pause a comment with no id answers: the one whose card is the nearest above it, open or closed, so that words written
 * for a request that has just closed, or delivered twice, never reach an older one (`nearestCard`). `UNCLEAR` when that
 * cannot be told, `SEVERAL` when another request was open together with the open one. `isMeant`: the comment is for the channel, so it is looked at on a thread with no open request too, to say
 * that its request is closed.
 */
export async function pauseAbove(
  app: GitHubWebhookApp,
  options: LookupOptions,
  request: CommentPlace,
  isMeant: boolean,
): Promise<FoundPause | typeof UNCLEAR | typeof SEVERAL | undefined> {
  const open = await onlyOpenCard(app, options, request);
  if (open === UNCLEAR || open === SEVERAL) return open;
  if (open === undefined && !isMeant) return undefined;
  const nearest = await nearestCard(options.reader, request, open, async (pauseId) => {
    const found = await storedPause(app, options, request.issue, pauseId);
    return found && recordedCard(found, request);
  });
  const isOther = typeof nearest === "object" && open !== undefined && nearest !== open.pause;
  return isOther ? { ...nearest, isBelowOpen: true } : nearest;
}
