import { VirtualClock } from "@agboss/core/testing";
import { minutes } from "@agboss/core/units";
import { describe, expect, it } from "vitest";
import { DeliveryLedger, DeliveryVerdict } from "../src/delivery-ledger.js";

const AGE = minutes(10);

describe("the delivery ledger", () => {
  it("holds at least one id", () => {
    expect(() => new DeliveryLedger(new VirtualClock(), AGE, 0)).toThrow("at least one id");
    expect(() => new DeliveryLedger(new VirtualClock(), AGE, 1)).not.toThrow();
    expect(() => new DeliveryLedger(new VirtualClock(), AGE, Number.NaN)).toThrow(TypeError);
  });

  it("lets an id in once, and refuses it while it is handled and after", () => {
    const ledger = new DeliveryLedger(new VirtualClock(), AGE, 10);
    expect(ledger.claim("a")).toBe(DeliveryVerdict.Fresh);
    expect(ledger.claim("a")).toBe(DeliveryVerdict.Duplicate);
    ledger.keep("a");
    expect(ledger.claim("a")).toBe(DeliveryVerdict.Duplicate);
    expect(ledger.claim("b")).toBe(DeliveryVerdict.Fresh);
  });

  it("gives an id back when its handling failed, so a redelivery runs", () => {
    const ledger = new DeliveryLedger(new VirtualClock(), AGE, 10);
    ledger.claim("a");
    ledger.release("a");
    expect(ledger.claim("a")).toBe(DeliveryVerdict.Fresh);
  });

  it("forgets an id after its age, and only then", async () => {
    const clock = new VirtualClock();
    const ledger = new DeliveryLedger(clock, AGE, 10);
    ledger.claim("a");
    ledger.keep("a");
    await clock.advance("599999ms");
    expect(ledger.claim("a")).toBe(DeliveryVerdict.Duplicate);
    await clock.advance("1ms");
    expect(ledger.claim("a")).toBe(DeliveryVerdict.Fresh);
  });

  it("stays within its capacity, forgetting the oldest handled id first", () => {
    const ledger = new DeliveryLedger(new VirtualClock(), AGE, 3);
    for (const id of ["a", "b", "c"]) {
      ledger.claim(id);
      ledger.keep(id);
    }
    expect(ledger.claim("d")).toBe(DeliveryVerdict.Fresh);
    expect(ledger.claim("b")).toBe(DeliveryVerdict.Duplicate);
    expect(ledger.claim("c")).toBe(DeliveryVerdict.Duplicate);
    expect(ledger.claim("a")).toBe(DeliveryVerdict.Fresh);
  });

  it("keeps a delivery in flight over a handled one when it must forget", () => {
    const ledger = new DeliveryLedger(new VirtualClock(), AGE, 2);
    ledger.claim("busy");
    ledger.claim("done");
    ledger.keep("done");
    expect(ledger.claim("next")).toBe(DeliveryVerdict.Fresh);
    expect(ledger.claim("busy")).toBe(DeliveryVerdict.Duplicate);
  });
});
