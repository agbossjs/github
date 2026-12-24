/** How many asks are remembered; past it the oldest is forgotten, and may be told of once more. */
const CAPACITY = 10_000;

/**
 * The asks whose thread was told that an answer was not recorded, so that a busy thread is told once in an outage. An
 * outage ends when an answer is recorded again. In memory, per instance: each instance that fails may say it once.
 */
export class OutageNotes {
  readonly #told = new Set<string>();

  has(ask: string): boolean {
    return this.#told.has(ask);
  }

  add(ask: string): void {
    if (this.#told.size >= CAPACITY) this.#told.delete(String(this.#told.values().next().value));
    this.#told.add(ask);
  }

  /** `ask` could not be told after all. */
  remove(ask: string): void {
    this.#told.delete(ask);
  }

  /** An answer was recorded: the outage is over. */
  clear(): void {
    this.#told.clear();
  }
}
