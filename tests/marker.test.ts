import { describe, expect, it } from "vitest";
import {
  deliveriesOf,
  hasDelivery,
  isPauseId,
  isRememberable,
  openingOf,
  pauseIdOfCard,
  regionIn,
  regionOf,
  withDelivery,
  withRegion,
} from "../src/marker.js";

const ID = "0123456789abcdef0123456789abcdef";

describe("card markers", () => {
  it("opens a card with the pause's id, and reads it only from the very start", () => {
    expect(pauseIdOfCard(`${openingOf(ID)}\nbody`)).toBe(ID);
    expect(pauseIdOfCard(`\n${openingOf(ID)}`)).toBeUndefined();
    expect(pauseIdOfCard(`quote ${openingOf(ID)}`)).toBeUndefined();
    expect(pauseIdOfCard("<!-- agboss-pause:short -->")).toBeUndefined();
    expect(pauseIdOfCard(`<!-- agboss-pause:${ID.toUpperCase()} -->`)).toBeUndefined();
  });

  it("knows a pause id", () => {
    expect(isPauseId(ID)).toBe(true);
    expect(isPauseId(`${ID}0`)).toBe(false);
    expect(isPauseId(ID.slice(1))).toBe(false);
    expect(isPauseId("g".repeat(32))).toBe(false);
  });

  it("remembers deliveries, once each, newest last, forgetting past 32", () => {
    let body = "card";
    body = withDelivery(body, "d1");
    body = withDelivery(body, "d2");
    expect(deliveriesOf(body)).toStrictEqual(["d1", "d2"]);
    expect(hasDelivery(body, "d1")).toBe(true);
    expect(hasDelivery(body, "d3")).toBe(false);
    expect(withDelivery(body, "d2")).toContain("d2");
    for (let i = 0; i < 40; i += 1) body = withDelivery(body, `x${String(i)}`);
    const kept = deliveriesOf(body);
    expect(kept).toHaveLength(32);
    expect(kept.at(-1)).toBe("x39");
    expect(kept).not.toContain("d1");
  });

  it("keeps the delivery trailer after the card's text and nowhere inside it", () => {
    const body = withDelivery(withDelivery("card text\n", "a"), "b");
    expect(body).toBe("card text\n\n<!-- agboss-delivery:a -->\n<!-- agboss-delivery:b -->\n");
  });

  it("remembers only ids that fit a marker", () => {
    expect(isRememberable("abc-123_x.y:z")).toBe(true);
    expect(isRememberable("")).toBe(false);
    expect(isRememberable("a b")).toBe(false);
    expect(isRememberable("a-->b")).toBe(false);
    expect(isRememberable("x".repeat(129))).toBe(false);
    expect(isRememberable("x".repeat(128))).toBe(true);
  });

  it("replaces a named region and leaves a card without it alone", () => {
    const card = `a ${regionOf("status", "open")} b ${regionOf("state", "x")}`;
    expect(withRegion(card, "status", "closed")).toBe(
      `a ${regionOf("status", "closed")} b ${regionOf("state", "x")}`,
    );
    expect(withRegion("<!-- agboss-x -->a<!-- /agboss-x -->", "x", "b")).toBe(
      "<!-- agboss-x -->b<!-- /agboss-x -->",
    );
    expect(withRegion("<!-- agboss-x --><!-- /agboss-x -->", "x", "b")).toBe(
      "<!-- agboss-x -->b<!-- /agboss-x -->",
    );
    expect(withRegion(`${"x".repeat(60)}<!-- /agboss-x -->`, "x", "b")).toBe(
      `${"x".repeat(60)}<!-- /agboss-x -->`,
    );
    expect(withRegion("no regions", "status", "x")).toBe("no regions");
    expect(withRegion("<!-- /agboss-status --><!-- agboss-status -->", "status", "x")).toBe(
      "<!-- /agboss-status --><!-- agboss-status -->",
    );
  });

  it("reads a named region and returns empty when it is missing", () => {
    const card = `a ${regionOf("status", "open")} b ${regionOf("state", "x")}`;
    expect(regionIn(card, "status")).toBe("open");
    expect(regionIn(regionOf("status", "open"), "status")).toBe("open");
    expect(regionIn(regionOf("status", ""), "status")).toBe("");
    expect(regionIn("no regions", "status")).toBe("");
    expect(regionIn("<!-- agboss-status -->open", "status")).toBe("");
    expect(regionIn("open<!-- /agboss-status -->", "status")).toBe("");
    expect(regionIn("<!-- /agboss-status --><!-- agboss-status -->", "status")).toBe("");
  });
});
