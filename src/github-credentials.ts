import type { Clock } from "@agboss/core";
import { appJwtOf } from "./app-jwt.js";
import type { GitHubSettings } from "./github-settings.js";

/** What the installation-token call needs of the HTTP layer: one authenticated POST that answers JSON. */
export type TokenCall = (jwt: string, signal: AbortSignal | undefined) => Promise<unknown>;

/** An installation token is renewed this long before GitHub says it ends. */
const RENEW_BEFORE_MS = 60_000;

interface Held {
  readonly token: string;
  readonly expiresAt: number;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

function heldOf(answer: unknown): Held {
  const token = isRecord(answer) ? answer.token : undefined;
  const expires =
    isRecord(answer) && typeof answer.expires_at === "string" ? Date.parse(answer.expires_at) : NaN;
  if (typeof token !== "string" || token === "" || Number.isNaN(expires))
    throw new TypeError("GitHub's installation token answer is not what was expected");
  return { token, expiresAt: expires };
}

/**
 * The `Authorization` value of a call: a personal token as it is, or an App installation's token — asked for with a
 * short-lived JWT signed by the App's key, kept until a minute before it ends, and asked for once however many calls
 * need it at the same time. A rejected token is dropped (`invalidate`), so the next call asks again.
 */
export class GitHubCredentials {
  #held: Held | undefined;
  #pending: Promise<Held> | undefined;

  constructor(
    private readonly settings: GitHubSettings,
    private readonly clock: Clock,
    private readonly requestToken: TokenCall,
  ) {}

  async authorization(signal: AbortSignal | undefined): Promise<string> {
    const { auth } = this.settings;
    if (auth.kind === "token") return `Bearer ${auth.token.reveal()}`;
    const now = this.clock.now().getTime();
    if (this.#held !== undefined && this.#held.expiresAt - RENEW_BEFORE_MS > now)
      return `Bearer ${this.#held.token}`;
    this.#pending ??= this.#renew(auth.appId, auth.privateKey.reveal(), signal).finally(() => {
      this.#pending = undefined;
    });
    return `Bearer ${(await this.#pending).token}`;
  }

  /** The token GitHub just refused is forgotten. */
  invalidate(): void {
    this.#held = undefined;
  }

  async #renew(appId: string, privateKey: string, signal: AbortSignal | undefined): Promise<Held> {
    const jwt = appJwtOf(appId, privateKey, this.clock.now().getTime());
    this.#held = heldOf(await this.requestToken(jwt, signal));
    return this.#held;
  }
}
