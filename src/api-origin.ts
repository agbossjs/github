const DEFAULT_ORIGIN = "https://api.github.com";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The REST API's base URL, without a trailing slash. Always `https` — the credentials go in every request — except for
 * a loopback host (a fake of GitHub on the test machine). Anything else is a `TypeError` at construction.
 */
export function apiOriginOf(configured: string | undefined): string {
  const url = new URL(configured ?? DEFAULT_ORIGIN);
  const isSecure =
    url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));
  if (!isSecure)
    throw new TypeError("GitHub's API URL must be https (http only on a loopback host)");
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "")
    throw new TypeError("GitHub's API URL carries no credentials, query or fragment");
  return `${url.origin}${url.pathname.replace(/\/+$/u, "")}`;
}
