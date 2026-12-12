import { createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { appJwtOf } from "../src/app-jwt.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const NOW = Date.parse("2026-01-05T09:00:00Z");

const decode = (part: string | undefined): unknown =>
  JSON.parse(Buffer.from(part ?? "", "base64url").toString("utf8"));

describe("a GitHub App's JWT", () => {
  const jwt = appJwtOf("12345", PEM, NOW);
  const [header, payload, signature] = jwt.split(".");

  it("is an RS256 token whose signature the App's public key verifies", () => {
    expect(decode(header)).toStrictEqual({ alg: "RS256", typ: "JWT" });
    const verify = createVerify("RSA-SHA256").update(`${header ?? ""}.${payload ?? ""}`);
    expect(verify.verify(publicKey, Buffer.from(signature ?? "", "base64url"))).toBe(true);
  });

  it("names the App, is issued a minute in the past and lives under ten minutes", () => {
    const claims = decode(payload) as { iss: string; iat: number; exp: number };
    expect(claims.iss).toBe("12345");
    expect(claims.iat).toBe(NOW / 1000 - 60);
    expect(claims.exp).toBe(NOW / 1000 + 9 * 60);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(10 * 60);
  });

  it("does not verify with another key or another payload", () => {
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey;
    const verify = createVerify("RSA-SHA256").update(`${header ?? ""}.${payload ?? ""}`);
    expect(verify.verify(other, Buffer.from(signature ?? "", "base64url"))).toBe(false);
    const forged = createVerify("RSA-SHA256").update(`${header ?? ""}.e30`);
    expect(forged.verify(publicKey, Buffer.from(signature ?? "", "base64url"))).toBe(false);
  });
});
