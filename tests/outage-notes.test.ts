import { describe, expect, it } from "vitest";
import { OutageNotes } from "../src/outage-notes.js";

describe("the asks told of in an outage", () => {
  it("are kept until they are taken back or the outage is over", () => {
    const notes = new OutageNotes();
    notes.add("a");
    notes.add("b");
    notes.remove("a");
    expect([notes.has("a"), notes.has("b")]).toStrictEqual([false, true]);
    notes.clear();
    expect(notes.has("b")).toBe(false);
  });

  it("are ten thousand at most: the oldest is forgotten first", () => {
    const notes = new OutageNotes();
    for (let i = 0; i < 10_000; i += 1) notes.add(String(i));
    expect(notes.has("0")).toBe(true);
    notes.add("one more");
    expect([notes.has("0"), notes.has("1"), notes.has("one more")]).toStrictEqual([
      false,
      true,
      true,
    ]);
  });
});
