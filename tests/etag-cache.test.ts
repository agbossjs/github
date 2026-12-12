import { describe, expect, it } from "vitest";
import { EtagCache } from "../src/etag-cache.js";

describe("the page cache", () => {
  it("holds its capacity and drops the least recently used", () => {
    const cache = new EtagCache<number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    expect(cache.get("a")).toBe(1);
    cache.set("c", 3);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(1);
    expect(cache.get("c")).toBe(3);
    expect(cache.size).toBe(2);
  });

  it("replaces a key's value without growing", () => {
    const cache = new EtagCache<string>(2);
    cache.set("a", "x");
    cache.set("a", "y");
    expect(cache.get("a")).toBe("y");
    expect(cache.size).toBe(1);
  });
});
