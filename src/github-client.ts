import { AllowAmbientEffects, AllowInProcessState, Clock, Injectable } from "@agboss/core";
import { apiOriginOf } from "./api-origin.js";
import { EtagCache } from "./etag-cache.js";
import { GitHubApiError } from "./github-api-error.js";
import { GitHubCredentials } from "./github-credentials.js";
import { GitHubHttp, type HttpAnswer, type HttpCall } from "./github-http.js";
import {
  GitHubReadPort,
  type CommentListing,
  type ListCommentsRequest,
  type TeamMemberRequest,
} from "./github-read-port.js";
import { GITHUB_SETTINGS, type GitHubSettings } from "./github-settings.js";
import { GitHubWritePort } from "./github-write-port.js";
import { checkedIssueRef, type GitHubIssueRef } from "./issue-ref.js";
import { commentsOfPage, MAX_PAGES, PAGE_SIZE, type CachedPage } from "./comment-pages.js";

/** The page cache's size: one entry per (issue, page, `since`) a poller or a notice reads. */
const CACHED_PAGES = 512;

const issuePath = (issue: GitHubIssueRef): string =>
  `/repos/${encodeURIComponent(issue.owner)}/${encodeURIComponent(issue.repo)}/issues`;

/**
 * The GitHub REST client, with no SDK: it implements both ports, so one class serves `send` (writes) and `poll`
 * (reads) while each caller sees only its port. A listing is conditional: every page is asked with the ETag of its last
 * answer, and a `304` costs GitHub's rate limit nothing. The ETag cache and the App's installation token are the
 * client's only state, both bounded and both safe to lose (a restart asks again, in full).
 */
@AllowAmbientEffects({
  reason: "calls GitHub's REST API with the global fetch and signs an App's JWT with node:crypto",
})
@AllowInProcessState({
  reason:
    "a bounded cache of page ETags and the App's installation token: both rebuilt by a restart",
})
@Injectable({
  deps: [GITHUB_SETTINGS, Clock],
  injectAs: [GitHubReadPort, GitHubWritePort],
  effect: "writes-external",
})
export class GitHubClient implements GitHubReadPort, GitHubWritePort {
  readonly #http: GitHubHttp;
  readonly #credentials: GitHubCredentials;
  readonly #pages = new EtagCache<CachedPage>(CACHED_PAGES);

  constructor(settings: GitHubSettings, clock: Clock) {
    const origin = apiOriginOf(settings.apiUrl);
    this.#http = new GitHubHttp(origin, clock);
    this.#credentials = new GitHubCredentials(settings, clock, async (jwt, signal) => {
      if (settings.auth.kind !== "app") throw new TypeError("no installation token without an App");
      const path = `/app/installations/${encodeURIComponent(settings.auth.installationId)}/access_tokens`;
      const answer = await this.#http.send({
        method: "POST",
        path,
        authorization: `Bearer ${jwt}`,
        ...(signal === undefined ? {} : { signal }),
      });
      return answer.json;
    });
  }

  async listComments(request: ListCommentsRequest): Promise<CommentListing> {
    const issue = checkedIssueRef(request.issue);
    const since = request.since === undefined ? "" : `&since=${request.since.toISOString()}`;
    const comments = [];
    let isUnchanged = true;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const path = `${issuePath(issue)}/${String(issue.number)}/comments?per_page=${String(PAGE_SIZE)}&page=${String(page)}${since}`;
      const read = await this.#page(path, request.signal);
      isUnchanged &&= read.isUnchanged;
      comments.push(...read.comments);
      if (read.comments.length < PAGE_SIZE) return { comments, isUnchanged };
    }
    throw new GitHubApiError("the issue has more comments than a listing reads", 200);
  }

  async isTeamMember({ org, slug, login, signal }: TeamMemberRequest): Promise<boolean> {
    const [inOrg, team, user] = [org, slug, login].map(encodeURIComponent);
    const path = `/orgs/${String(inOrg)}/teams/${String(team)}/memberships/${String(user)}`;
    try {
      const { json } = await this.#call({
        method: "GET",
        path,
        ...(signal === undefined ? {} : { signal }),
      });
      // "pending": invited, and not a member yet
      return (json as { readonly state?: unknown } | undefined)?.state === "active";
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
    await this.#assertTeam(`/orgs/${String(inOrg)}/teams/${String(team)}`, signal);
    return false;
  }

  /** A team that is gone, or that the token cannot see, has the same 404 as a person who is not in it: nobody can say who is. */
  async #assertTeam(path: string, signal: AbortSignal | undefined): Promise<void> {
    try {
      await this.#call({ method: "GET", path, ...(signal === undefined ? {} : { signal }) });
    } catch (error) {
      if (!isNotFound(error)) throw error;
      const why = "a team that a pause names does not exist, or the token cannot see it";
      throw new GitHubApiError(why, 404);
    }
  }

  async createComment(
    issue: GitHubIssueRef,
    body: string,
    signal?: AbortSignal,
  ): Promise<{ readonly id: number }> {
    const checked = checkedIssueRef(issue);
    const answer = await this.#call({
      method: "POST",
      path: `${issuePath(checked)}/${String(checked.number)}/comments`,
      body: { body },
      ...(signal === undefined ? {} : { signal }),
    });
    const id = (answer.json as { readonly id?: unknown } | undefined)?.id;
    if (typeof id !== "number" || !Number.isSafeInteger(id))
      throw new GitHubApiError("GitHub's created comment has no id", answer.status);
    return { id };
  }

  async updateComment(
    issue: GitHubIssueRef,
    commentId: number,
    body: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const checked = checkedIssueRef(issue);
    if (!Number.isSafeInteger(commentId) || commentId < 1)
      throw new TypeError("a comment id is a positive integer");
    await this.#call({
      method: "PATCH",
      path: `${issuePath(checked)}/comments/${String(commentId)}`,
      body: { body },
      ...(signal === undefined ? {} : { signal }),
    });
  }

  async #page(
    path: string,
    signal: AbortSignal | undefined,
  ): Promise<{ comments: readonly CachedPage["comments"][number][]; isUnchanged: boolean }> {
    const cached = this.#pages.get(path);
    const answer = await this.#call({
      method: "GET",
      path,
      ...(cached === undefined ? {} : { etag: cached.etag }),
      ...(signal === undefined ? {} : { signal }),
    });
    if (answer.status === 304 && cached !== undefined)
      return { comments: cached.comments, isUnchanged: true };
    const comments = commentsOfPage(answer.json);
    if (answer.etag !== undefined) this.#pages.set(path, { etag: answer.etag, comments });
    return { comments, isUnchanged: false };
  }

  /** One authenticated call; a token GitHub rejects is dropped and the call made once more with a fresh one. */
  async #call(call: Omit<HttpCall, "authorization">): Promise<HttpAnswer> {
    for (let attempt = 1; ; attempt += 1) {
      const authorization = await this.#credentials.authorization(call.signal);
      try {
        return await this.#http.send({ ...call, authorization });
      } catch (error) {
        const isRejected = error instanceof GitHubApiError && error.status === 401;
        if (!isRejected || attempt > 1) throw error;
        this.#credentials.invalidate();
      }
    }
  }
}

const isNotFound = (error: unknown): boolean =>
  error instanceof GitHubApiError && error.status === 404;
