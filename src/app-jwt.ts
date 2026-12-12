import { createSign } from "node:crypto";

/**
 * A GitHub App's JSON Web Token: RS256 over `{ iat, exp, iss }`, made with `node:crypto` (no SDK). GitHub accepts it
 * for at most ten minutes and tolerates a clock a little ahead of its own, so it is issued a minute in the past and
 * lives nine minutes.
 */

const BACKDATE_SECONDS = 60;
const LIFETIME_SECONDS = 9 * 60;

const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString("base64url");

/** The token for `appId`, signed with the App's PEM private key, as of `nowMs` (milliseconds on the application's clock). */
export function appJwtOf(appId: string, privateKeyPem: string, nowMs: number): string {
  const issued = Math.floor(nowMs / 1000) - BACKDATE_SECONDS;
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({
    iat: issued,
    exp: issued + BACKDATE_SECONDS + LIFETIME_SECONDS,
    iss: appId,
  })}`;
  const signature = createSign("RSA-SHA256")
    .update(unsigned)
    .sign(privateKeyPem)
    .toString("base64url");
  return `${unsigned}.${signature}`;
}
