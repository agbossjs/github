import type { Clock } from "@agboss/core";

/** What the ledger says of a delivery id the webhook is about to handle. */
export enum DeliveryVerdict {
  /** Never seen (or seen and given up): handle it. */
  Fresh = "fresh",
  /** Handled, or being handled right now: refuse it. */
  Duplicate = "duplicate",
}

interface Entry {
  readonly at: number;
  readonly isDone: boolean;
}

/**
 * The delivery ids a webhook handled: GitHub names every delivery (`X-GitHub-Delivery`) and a manual "Redeliver" repeats
 * the id, so a replayed request is a known id. A delivery is claimed on arrival (a second copy in flight is refused), kept
 * once handled, and given back when its handling failed with a server error, so GitHub's redelivery can run it again.
 * Bounded by age and by count: an old id is forgotten, never the whole ledger at once. In memory, per instance: the
 * guarantee across instances is the core's — a pause answers once, whatever replays the request.
 */
export class DeliveryLedger {
  readonly #entries = new Map<string, Entry>();

  constructor(
    private readonly clock: Clock,
    private readonly keptFor: number,
    private readonly capacity: number,
  ) {
    if (!(capacity >= 1)) throw new TypeError("a delivery ledger holds at least one id");
  }

  /** Claims `id` for handling. */
  claim(id: string): DeliveryVerdict {
    const now = this.clock.now().getTime();
    this.#forgetOld(now);
    if (this.#entries.has(id)) return DeliveryVerdict.Duplicate;
    this.#makeRoom();
    this.#entries.set(id, { at: now, isDone: false });
    return DeliveryVerdict.Fresh;
  }

  /** `id` was handled: it stays refused for the ledger's age. */
  keep(id: string): void {
    this.#entries.set(id, { at: this.clock.now().getTime(), isDone: true });
  }

  /** `id` could not be handled (a server error): given back, so a redelivery is not refused. */
  release(id: string): void {
    this.#entries.delete(id);
  }

  #forgetOld(now: number): void {
    for (const [id, entry] of this.#entries) {
      if (now - entry.at < this.keptFor) break;
      this.#entries.delete(id);
    }
  }

  #makeRoom(): void {
    while (this.#entries.size >= this.capacity) this.#entries.delete(this.#victim());
  }

  /** The oldest handled id, else the oldest of all (the ledger is never empty here: its capacity is at least one). */
  #victim(): string {
    for (const [id, entry] of this.#entries) if (entry.isDone) return id;
    return String(this.#entries.keys().next().value);
  }
}
