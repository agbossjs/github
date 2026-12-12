/** A bounded least-recently-used map: the most recently read or written entries stay, the rest go. */
export class EtagCache<TValue> {
  readonly #entries = new Map<string, TValue>();

  constructor(private readonly capacity: number) {}

  get(key: string): TValue | undefined {
    const found = this.#entries.get(key);
    if (found === undefined) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, found);
    return found;
  }

  set(key: string, value: TValue): void {
    this.#entries.delete(key);
    this.#entries.set(key, value);
    while (this.#entries.size > this.capacity) {
      const oldest = this.#entries.keys().next().value;
      if (oldest === undefined) return;
      this.#entries.delete(oldest);
    }
  }

  get size(): number {
    return this.#entries.size;
  }
}
