import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * GitHub's `X-Hub-Signature-256`: `sha256=` and the lowercase hex of the HMAC-SHA256 of the raw request body under the
 * webhook's secret. Verified over the bytes as they arrived (never over a parsed and re-serialised body), compared in
 * constant time, and fail closed: a missing, malformed or wrong signature is simply `false`.
 */

const HEADER = /^sha256=([0-9a-f]{64})$/u;

/** The header value GitHub would send for `body` under `secret`. */
export const signatureOf = (secret: string, body: Uint8Array): string =>
  `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

/**
 * Whether `header` is a valid signature of `body` under any of `secrets` (several during a rotation). The length is
 * checked before the comparison, so `timingSafeEqual` never sees two buffers of different sizes (it throws on them);
 * every secret is compared, with no early exit on the first match.
 */
export function isValidSignature(
  secrets: readonly string[],
  header: string | undefined,
  body: Uint8Array,
): boolean {
  // a missing header is the text "undefined", which no signature matches
  const given = HEADER.exec(String(header))?.[1];
  if (given === undefined) return false;
  const presented = Buffer.from(given, "hex");
  let isValid = false;
  for (const secret of secrets) {
    const expected = createHmac("sha256", secret).update(body).digest();
    isValid = timingSafeEqual(presented, expected) || isValid;
  }
  return isValid;
}
