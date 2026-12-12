import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isValidSignature, signatureOf } from "../src/signature.js";

const SECRET = "It's a Secret to Everybody";
const BODY = Buffer.from("Hello, World!");

describe("X-Hub-Signature-256", () => {
  it("is GitHub's documented example", () => {
    expect(signatureOf(SECRET, BODY)).toBe(
      "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17",
    );
  });

  it("accepts the signature of the exact bytes", () => {
    expect(isValidSignature([SECRET], signatureOf(SECRET, BODY), BODY)).toBe(true);
  });

  it("refuses a body changed by one byte", () => {
    const signed = signatureOf(SECRET, BODY);
    expect(isValidSignature([SECRET], signed, Buffer.from("Hello, World?"))).toBe(false);
    expect(isValidSignature([SECRET], signed, Buffer.from("Hello, World! "))).toBe(false);
  });

  it("refuses another secret, an empty one and none", () => {
    const signed = signatureOf(SECRET, BODY);
    expect(isValidSignature(["another"], signed, BODY)).toBe(false);
    expect(isValidSignature([""], signed, BODY)).toBe(false);
    expect(isValidSignature([], signed, BODY)).toBe(false);
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["no prefix", signatureOf(SECRET, BODY).slice("sha256=".length)],
    ["sha1 prefix", signatureOf(SECRET, BODY).replace("sha256=", "sha1=")],
    ["too short", signatureOf(SECRET, BODY).slice(0, -2)],
    ["too long", `${signatureOf(SECRET, BODY)}00`],
    ["not hex", `sha256=${"z".repeat(64)}`],
    ["uppercase hex", signatureOf(SECRET, BODY).toUpperCase().replace("SHA256=", "sha256=")],
    ["padded", ` ${signatureOf(SECRET, BODY)}`],
    ["trailing newline", `${signatureOf(SECRET, BODY)}\n`],
  ])("refuses a %s header without throwing a RangeError", (_name, header) => {
    expect(() => isValidSignature([SECRET], header, BODY)).not.toThrow();
    expect(isValidSignature([SECRET], header, BODY)).toBe(false);
  });

  it("accepts either secret during a rotation, in any order", () => {
    const old = signatureOf("old", BODY);
    const fresh = signatureOf("new", BODY);
    expect(isValidSignature(["new", "old"], old, BODY)).toBe(true);
    expect(isValidSignature(["old", "new"], fresh, BODY)).toBe(true);
    expect(isValidSignature(["old", "new"], signatureOf("third", BODY), BODY)).toBe(false);
  });

  it("covers raw bytes that are not UTF-8", () => {
    const bytes = Uint8Array.from([0xff, 0xfe, 0x00, 0x80]);
    const signed = `sha256=${createHmac("sha256", SECRET).update(bytes).digest("hex")}`;
    expect(isValidSignature([SECRET], signed, bytes)).toBe(true);
    expect(isValidSignature([SECRET], signed, Uint8Array.from([0xff, 0xfe, 0x00, 0x81]))).toBe(
      false,
    );
  });
});
