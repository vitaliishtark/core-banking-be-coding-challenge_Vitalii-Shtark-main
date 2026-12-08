import type { Logger } from "../logger";

export class WorkQueue {
  private readonly pending: string[] = [];
  private readonly queued = new Set<string>();
  private readonly running = new Set<string>();
  private idleWaiters: Array<() => void> = [];
  private stopped = false;

  constructor(
    private readonly concurrency: number,
    private readonly handler: (id: string) => Promise<unknown>,
    private readonly log: Logger,
  ) {}

  enqueue(id: string): boolean {
    if (this.stopped || this.queued.has(id) || this.running.has(id)) return false;
    this.queued.add(id);
    this.pending.push(id);
    this.drain();
    return true;
  }

  isBusy(id: string): boolean {
    return this.queued.has(id) || this.running.has(id);
  }

  size(): { pending: number; running: number } {
    return { pending: this.pending.length, running: this.running.size };
  }

  stop(): void {
    this.stopped = true;
  }

  onIdle(): Promise<void> {
    if (this.running.size === 0 && (this.pending.length === 0 || this.stopped)) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private drain(): void {
    while (!this.stopped && this.running.size < this.concurrency && this.pending.length > 0) {
      const id = this.pending.shift() as string;
      this.queued.delete(id);
      this.running.add(id);
      this.handler(id)
        .catch((err) => this.log.error("unexpected processing error", { transactionId: id, err }))
        .finally(() => {
          this.running.delete(id);
          this.drain();
          this.notifyIdle();
        });
    }
  }

  private notifyIdle(): void {
    if (this.running.size === 0 && (this.pending.length === 0 || this.stopped)) {
      const waiters = this.idleWaiters;
      this.idleWaiters = [];
      waiters.forEach((resolve) => resolve());
    }
  }
}
