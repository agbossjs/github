import type {
  CommentListing,
  GitHubComment,
  ListCommentsRequest,
  TeamMemberRequest,
} from "../../src/index.js";
import { parseExternalRef } from "../../src/external-ref.js";
import { issueKeyOf } from "../../src/issue-ref.js";
import { renderCard, updatedCard } from "../../src/card.js";
import { openingOf } from "../../src/marker.js";
import { closedUpdate } from "../../src/notice-update.js";
import { ASKED_AT } from "./asks.js";
import type { FakeApp, FakePause } from "./fake-app.js";
import { written } from "./webhook.js";

const threadOf = (issue: ListCommentsRequest["issue"]): string => issueKeyOf(issue).toLowerCase();

/** A comment on the thread: by default a stranger's, never edited. */
interface Written {
  readonly id: number;
  readonly body: string;
  readonly at?: Date;
  readonly login?: string;
  readonly isEdited?: boolean;
  /** When it was edited last; default, when it was: a minute after it was written. */
  readonly editedAt?: Date;
}

/** The account the channel writes its cards with. */
export const CHANNEL_LOGIN = "agboss";

/** The threads as GitHub shows them: the card of every pause of the application, open or closed, and what a test adds. */
export class FakeThread {
  readonly requests: ListCommentsRequest[] = [];
  /** What people (and strangers) wrote on every thread. */
  readonly others: Written[] = [];
  /** What the next listings throw, in order. */
  readonly failures: Error[] = [];

  /** What was asked about teams. */
  readonly teamRequests: TeamMemberRequest[] = [];
  /** What GitHub says of a person and a team; default: not of it. */
  onTeam: (request: TeamMemberRequest) => Promise<boolean> = () => Promise.resolve(false);

  /** The delivered comments that somebody deleted since. */
  readonly deleted = new Set<number>();

  constructor(private readonly app: FakeApp) {
    written.clear();
  }

  isTeamMember(request: TeamMemberRequest): Promise<boolean> {
    this.teamRequests.push(request);
    return this.onTeam(request);
  }

  listComments(request: ListCommentsRequest): Promise<CommentListing> {
    this.requests.push(request);
    const failure = this.failures.shift();
    if (failure !== undefined) return Promise.reject(failure);
    const cards = this.app.pauses.flatMap((one): Written[] => {
      const ref = parseExternalRef(one.externalRef);
      if (ref === undefined || one.isCardDeleted === true) return [];
      if (threadOf(ref.issue) !== threadOf(request.issue)) return [];
      return [
        {
          id: ref.commentId,
          body: one.cardBody ?? cardOf(one),
          at: one.askedAt,
          login: CHANNEL_LOGIN,
        },
      ];
    });
    const delivered = [...written].flatMap(([id, { thread, login, body }]): Written[] => {
      const isShown = thread === threadOf(request.issue) && !this.deleted.has(id);
      return isShown && !this.others.some((one) => one.id === id) ? [{ id, login, body }] : [];
    });
    const comments = [...cards, ...delivered, ...this.others]
      .filter(({ at = ASKED_AT }) => at >= (request.since ?? new Date(0)))
      .map(commentOf);
    return Promise.resolve({ comments, isUnchanged: false });
  }
}

/** The card as the channel wrote it, and edited it when the pause closed. */
const cardOf = ({ pauseId, closedAt }: FakePause): string =>
  closedAt === undefined
    ? openingOf(pauseId)
    : updatedCard(
        renderCard({ pauseId, input: 1 }),
        closedUpdate({ reason: "answered", closedAt }),
      );

const commentOf = ({
  id,
  body,
  login = "mallory",
  isEdited,
  editedAt,
  at = ASKED_AT,
}: Written): GitHubComment => ({
  id,
  body,
  login,
  authorType: "User",
  association: "MEMBER",
  createdAt: at.toISOString(),
  updatedAt: (editedAt ?? new Date(at.getTime() + (isEdited === true ? 60_000 : 0))).toISOString(),
  isViaApp: false,
});
