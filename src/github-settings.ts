import { InjectionToken, type Secret } from "@agboss/core";

/** A secret as the package reads it: a `secret("X")` of `defineEnv`, or anything that reveals its value on request. */
export type SecretValue = Pick<Secret, "reveal">;

/** A personal access token (or any bearer token): `secret("GITHUB_TOKEN")`. */
export interface GitHubTokenAuth {
  readonly kind: "token";
  readonly token: SecretValue;
}

/** A GitHub App installation: the App's id, the installation's id and the App's PEM private key (RS256). */
export interface GitHubAppAuth {
  readonly kind: "app";
  readonly appId: string;
  readonly installationId: string;
  readonly privateKey: SecretValue;
}

/** How `GitHubClient` reaches GitHub. */
export interface GitHubSettings {
  readonly auth: GitHubTokenAuth | GitHubAppAuth;
  /** The REST API's origin; default `https://api.github.com`. GitHub Enterprise: `https://ghe.example.com/api/v3`. Plain `http` only for a loopback host. */
  readonly apiUrl?: string;
}

/**
 * The settings of the application, pure data: bind them with `provide(GITHUB_SETTINGS, MySettings)` where
 * `MySettings` is an `@Injectable({ deps: [appEnv] })` that reads its secrets from `defineEnv`.
 */
export const GITHUB_SETTINGS = new InjectionToken<GitHubSettings>("GitHubSettings");
