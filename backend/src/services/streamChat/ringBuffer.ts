/**
 * A fixed-size buffer: the newest `cap` items, oldest dropped first. Chat
 * during a big stream can run to thousands of messages an hour; the crew
 * only ever scrolls back a few hundred, so memory stays flat.
 */
export class RingBuffer<T> {
  private items: Array<T | undefined>;
  private start = 0;
  private count = 0;

  constructor(readonly cap: number) {
    this.items = new Array<T | undefined>(cap);
  }

  get size(): number { return this.count; }

  /** Adds one; returns the item it pushed out, if any. */
  push(item: T): T | undefined {
    if (this.count < this.cap) {
      this.items[(this.start + this.count) % this.cap] = item;
      this.count += 1;
      return undefined;
    }
    const out = this.items[this.start];
    this.items[this.start] = item;
    this.start = (this.start + 1) % this.cap;
    return out;
  }

  /** Oldest first. */
  toArray(): T[] {
    const out: T[] = [];
    for (let i = 0; i < this.count; i++) out.push(this.items[(this.start + i) % this.cap] as T);
    return out;
  }

  find(pred: (item: T) => boolean): T | undefined {
    for (let i = this.count - 1; i >= 0; i--) {
      const it = this.items[(this.start + i) % this.cap] as T;
      if (pred(it)) return it;
    }
    return undefined;
  }

  clear(): void {
    this.items = new Array<T | undefined>(this.cap);
    this.start = 0;
    this.count = 0;
  }
}
