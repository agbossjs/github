/** How many are remembered; past it the oldest is forgotten, and may be told once more. */
const CAPACITY = 10_000;

/**
 * What was already said in public, by a key of who or what it was about, so that a busy thread is not told twice. In
 * memory, per instance: each instance may say it once.
 */
export class SaidNotes {
  readonly #told = new Set<string>();

  has(key: string): boolean {
    return this.#told.has(key);
  }

  add(key: string): void {
    if (this.#told.size >= CAPACITY) this.#told.delete(String(this.#told.values().next().value));
    this.#told.add(key);
  }

  /** `key` could not be told after all. */
  remove(key: string): void {
    this.#told.delete(key);
  }

  /** All of it may be said again. */
  clear(): void {
    this.#told.clear();
  }
}
