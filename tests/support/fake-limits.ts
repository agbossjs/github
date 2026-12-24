import { RateLimitRepository, type Clock } from "@agboss/core";
import type { Milliseconds } from "@agboss/core/units";

/** The windows of `RateLimitRepository` in memory, on the test's clock; the webhook uses nothing else of it. */
export class FakeLimits extends RateLimitRepository {
  readonly #counted = new Map<string, { readonly at: number; readonly amount: number }[]>();
  /** What the next calls throw, in order. */
  readonly failures: Error[] = [];

  constructor(private readonly clock: Clock) {
    super();
  }

  /** The keys counted under. */
  get keys(): readonly string[] {
    return [...this.#counted.keys()];
  }

  addToWindow(key: string, amount: number, window: Milliseconds): Promise<number | undefined> {
    const failure = this.failures.shift();
    if (failure !== undefined) return Promise.reject(failure);
    const now = this.clock.now().getTime();
    const kept = (this.#counted.get(key) ?? []).filter((one) => now - one.at < window);
    if (amount > 0) kept.push({ at: now, amount });
    this.#counted.set(key, kept);
    return Promise.resolve(kept.reduce((sum, one) => sum + one.amount, 0));
  }

  ping(): Promise<void> {
    return Promise.resolve();
  }
  acquire(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
  renew(): Promise<boolean> {
    return Promise.resolve(false);
  }
  release(): Promise<void> {
    return Promise.resolve();
  }
  clearWindow(): Promise<void> {
    return Promise.resolve();
  }
  pauseUntil(): Promise<void> {
    return Promise.resolve();
  }
  pausedUntil(): Promise<Date | undefined> {
    return Promise.resolve(undefined);
  }
}
