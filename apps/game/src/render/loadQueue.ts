/**
 * Runs a few model loads at a time. Parsing a GLB blocks the main thread, so a
 * full space loaded all at once freezes a weak phone for seconds; one by one
 * the tree appears first and the decorations pop in while the picture moves.
 */
export class LoadQueue {
  private running = 0;
  private readonly waiting: { key: string; start: () => void }[] = [];

  constructor(private readonly limit: number) {}

  run<T>(key: string, job: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = (): void => {
        this.running++;
        job()
          .then(resolve, reject)
          .finally(() => {
            this.running--;
            this.next();
          });
      };
      this.waiting.push({ key, start });
      this.next();
    });
  }

  /** The player is waiting for this one: it goes next. */
  hurry(key: string): void {
    const i = this.waiting.findIndex((w) => w.key === key);
    if (i > 0) this.waiting.unshift(...this.waiting.splice(i, 1));
  }

  private next(): void {
    while (this.running < this.limit && this.waiting.length) this.waiting.shift()!.start();
  }
}
