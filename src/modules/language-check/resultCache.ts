/** Results of the check by key; beyond its limit the oldest go. */
export class ResultCache<T> {
  private readonly entries = new Map<string, T>();

  constructor(private limit: number) {}

  /**
   * Makes room for a text of `count` parts, and for as many again. A text
   * that does not fit would push out its own results: the check would find
   * parts without a result for ever and never come to rest.
   */
  reserve(count: number): void {
    this.limit = Math.max(this.limit, 2 * count);
  }

  get(key: string): T | undefined {
    return this.entries.get(key);
  }

  set(key: string, value: T): void {
    if (this.entries.size >= this.limit) {
      // The oldest tenth goes (a Map keeps the order of insertion).
      let drop = Math.ceil(this.limit / 10);
      for (const old of this.entries.keys()) {
        this.entries.delete(old);
        drop -= 1;
        if (drop === 0) {
          break;
        }
      }
    }
    this.entries.set(key, value);
  }

  clear(): void {
    this.entries.clear();
  }
}
