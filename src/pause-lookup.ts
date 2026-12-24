import { PauseStatus, type ListedPause, type PausesQuery } from "@agboss/core";
import { hours } from "@agboss/core/units";
import { nearestCard, UNREADABLE, type ShownCard } from "./card-thread.js";
import { parseExternalRef } from "./external-ref.js";
import type { GitHubReadPort } from "./github-read-port.js";
import { issueKeyOf, type GitHubIssueRef } from "./issue-ref.js";
import type { GitHubWebhookApp, WebhookScope } from "./webhook-app.js";

/** The pause a comment answers: its id, its tenant, and whether it still waits for an answer. */
export interface FoundPause {
  readonly pauseId: string;
  readonly tenantId: string;
  readonly isOpen: boolean;
}

/** Which pause is meant cannot be told: nothing is answered. */
export const UNCLEAR = "unclear";

/** The pause is there and its card's reference is not stored yet: a moment later the same comment can be bound to it. */
export class CardNotStoredError extends Error {
  constructor() {
    super("the request's card is not stored yet");
    this.name = "CardNotStoredError";
  }
}

/** Where a comment is on GitHub. */
export interface CommentPlace {
  readonly issue: GitHubIssueRef;
  readonly commentId: number;
}

export interface LookupOptions {
  /** Reads the thread, which shows the card nearest to a comment that names no request: the application's `GitHubClient`. */
  readonly reader: Pick<GitHubReadPort, "listComments">;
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

/** The pause of this id, open or closed, when it was asked through the webhook's channel. */
async function storedPause(
  app: GitHubWebhookApp,
  options: LookupOptions,
  issue: GitHubIssueRef,
  pauseId: string,
): Promise<ListedPause | undefined> {
  const page = await app.listPauses({
    ...scopeOf(options, issue),
    pauseId,
    includePauseIds: true,
    status: EVERY_STATUS,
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
  return foundPause(found, pauseId);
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
function cardAbove(pause: ListedPause, request: CommentPlace): number | undefined {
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

/** An open pause's card above the comment, and when it was asked. */
interface OpenCard {
  readonly commentId: number;
  readonly askedAt: Date;
}

/** The newest open card above the comment, as the application recorded it; `UNCLEAR`: two pauses claim it, or there are too many to read. */
async function newestOpenCard(
  app: GitHubWebhookApp,
  options: LookupOptions,
  request: CommentPlace,
): Promise<OpenCard | typeof UNCLEAR | undefined> {
  const listed = await openPauses(app, options, request.issue);
  if (listed === undefined) return UNCLEAR;
  const cards = listed.flatMap((pause) => {
    const commentId = isOfChannel(pause, options) ? cardAbove(pause, request) : undefined;
    return commentId === undefined ? [] : [{ commentId, askedAt: pause.askedAt }];
  });
  const newest = Math.max(...cards.map((one) => one.commentId));
  const [only, ...others] = cards.filter((one) => one.commentId === newest);
  return others.length === 0 ? only : UNCLEAR;
}

/** GitHub's clock may be behind the application's: a card is looked for from this long before its pause was asked. */
const CLOCK_MARGIN = hours(1);

/** The nearest card the thread shows; `UNCLEAR` when the newest `open` one is nearer: a card was deleted or changed. */
async function shownCard(
  options: LookupOptions,
  request: CommentPlace,
  open: OpenCard | undefined,
): Promise<ShownCard | typeof UNCLEAR | undefined> {
  const since = open && new Date(open.askedAt.getTime() - CLOCK_MARGIN);
  const card = await nearestCard(options.reader, request, since);
  if (card === UNREADABLE) return UNCLEAR;
  return (card?.commentId ?? 0) < (open?.commentId ?? 0) ? UNCLEAR : card;
}

/**
 * The pause a comment with no id answers: the one whose card is the nearest above it, open or closed, so that words written
 * for a request that has just closed, or delivered twice, never reach an older one. The thread says which card is the
 * nearest; the application's own record says that this is the card of the pause it names, for anyone can write a comment that
 * looks like a card. `UNCLEAR` when the two do not agree. `isMeant`: the comment is for the channel, so it is looked at on a
 * thread with no open request too, to say that its request is closed.
 */
export async function pauseAbove(
  app: GitHubWebhookApp,
  options: LookupOptions,
  request: CommentPlace,
  isMeant: boolean,
): Promise<FoundPause | typeof UNCLEAR | undefined> {
  const open = await newestOpenCard(app, options, request);
  if (open === UNCLEAR) return UNCLEAR;
  if (open === undefined && !isMeant) return undefined;
  const card = await shownCard(options, request, open);
  if (card === UNCLEAR || card === undefined) return card;
  const found = await storedPause(app, options, request.issue, card.pauseId);
  // another channel's card, or none of ours: the comment is not for this channel
  if (found === undefined) return undefined;
  return cardAbove(found, request) === card.commentId ? foundPause(found, card.pauseId) : UNCLEAR;
}
