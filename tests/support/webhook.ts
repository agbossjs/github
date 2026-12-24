import { signatureOf } from "../../src/index.js";

export const SECRET = "webhook-secret-value";

export interface Delivery {
  readonly event?: string;
  readonly id?: string | null;
  readonly secret?: string;
}

export interface CommentPayload {
  readonly action?: string;
  readonly login?: string;
  readonly body?: string;
  readonly association?: string;
  readonly type?: string;
  readonly commentId?: number;
  readonly issue?: number;
  readonly repo?: string;
  readonly owner?: string;
  readonly isEdited?: boolean;
  /** When it was written; default five seconds after the tests' clocks begin. */
  readonly at?: Date;
  /** The acting user when it is not the comment's author. */
  readonly sender?: { login: string; type?: string };
}

const DEFAULTS = {
  action: "created",
  login: "alice",
  body: "/approve",
  association: "MEMBER",
  type: "User",
  commentId: 2000,
  issue: 7,
  repo: "ledger",
  owner: "acme",
  isEdited: false,
};

/** The comments written so far, by id: GitHub delivers one that is on its thread. `FakeThread` shows them. */
export const written = new Map<
  number,
  { readonly thread: string; readonly login: string; readonly body: string }
>();

/** An `issue_comment` payload as GitHub sends it. */
export function commentPayload(over: CommentPayload = {}): string {
  const one = { ...DEFAULTS, ...over };
  const at = over.at?.toISOString() ?? "2026-01-05T09:00:05Z";
  const { login, body } = one;
  const thread = `${one.owner}/${one.repo}#${String(one.issue)}`.toLowerCase();
  written.set(one.commentId, { thread, login, body });
  return JSON.stringify({
    action: one.action,
    issue: { number: one.issue },
    repository: { name: one.repo, owner: { login: one.owner } },
    sender: { login: over.sender?.login ?? one.login, type: over.sender?.type ?? one.type },
    comment: {
      id: one.commentId,
      body: one.body,
      user: { login: one.login, type: one.type },
      author_association: one.association,
      created_at: at,
      updated_at: one.isEdited ? "2026-01-05T09:00:09Z" : at,
    },
  });
}

/** A delivery signed with the secret, as GitHub signs it. */
export function signed(
  body: string,
  delivery: Delivery = {},
): { headers: Record<string, string>; body: string } {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-hub-signature-256": signatureOf(delivery.secret ?? SECRET, Buffer.from(body)),
    "x-github-event": delivery.event ?? "issue_comment",
  };
  if (delivery.id !== null)
    headers["x-github-delivery"] = delivery.id ?? `d-${String(Math.random())}`;
  return { headers, body };
}
