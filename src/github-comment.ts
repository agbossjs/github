import { isRecord } from "./json.js";

/** One comment of an Issue or Pull Request, as much of GitHub's JSON as the channel reads. */
export interface GitHubComment {
  readonly id: number;
  readonly body: string;
  /** The author's login, as GitHub names it. */
  readonly login: string;
  /** `"User"`, `"Bot"`, `"Organization"` ...: only a `"User"` answers a pause. */
  readonly authorType: string;
  /** `OWNER`, `MEMBER`, `COLLABORATOR`, `CONTRIBUTOR`, `NONE` ...: how the author relates to the repository. */
  readonly association: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Written by a GitHub App with a person's token (`performed_via_github_app`): the person may not have seen it. */
  readonly isViaApp: boolean;
}

type Json = Readonly<Record<string, unknown>>;

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const isId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** The author of a comment: a login and a type; `undefined` for a ghost user (no login). */
function authorOf(raw: Json): { login: string; type: string } | undefined {
  const user = raw.user;
  const login = isRecord(user) ? textOf(user.login) : undefined;
  if (!isRecord(user) || login === undefined || login === "") return undefined;
  return { login, type: textOf(user.type) ?? "" };
}

/** A comment of GitHub's JSON (REST, or a webhook's `comment`); `undefined` when a field the channel relies on is not what it expects. */
export function parseComment(raw: unknown): GitHubComment | undefined {
  if (!isRecord(raw)) return undefined;
  const author = authorOf(raw);
  const { id } = raw;
  const body = textOf(raw.body);
  const createdAt = textOf(raw.created_at);
  const updatedAt = textOf(raw.updated_at);
  if (author === undefined || !isId(id)) return undefined;
  if (body === undefined || createdAt === undefined || updatedAt === undefined) return undefined;
  return {
    id,
    body,
    login: author.login,
    authorType: author.type,
    association: textOf(raw.author_association) ?? "NONE",
    createdAt,
    updatedAt,
    isViaApp: isRecord(raw.performed_via_github_app),
  };
}
