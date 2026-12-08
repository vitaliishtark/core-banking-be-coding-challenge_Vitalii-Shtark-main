import type { RetryConfig } from "../config";
import { postJson } from "../clients/http";
import { withRetry } from "../clients/retry";
import type { Logger } from "../logger";

interface Subscriber {
  id: string;
  url: string;
}

export class SourceSubscription {
  private subscriptionId?: string;

  constructor(
    private readonly baseUrl: string,
    private readonly webhookUrl: string,
    private readonly retry: RetryConfig,
    private readonly log: Logger,
  ) {}

  async subscribe(): Promise<string> {
    const existing = await this.findExisting();
    if (existing) {
      this.subscriptionId = existing.id;
      this.log.info("reusing existing subscription", { subscriptionId: existing.id, url: existing.url });
      return existing.id;
    }

    const res = await withRetry(() => postJson(`${this.baseUrl}/subscribe`, { url: this.webhookUrl }, this.retry.timeoutMs), this.retry, {
      onRetry: (attempt, err, delayMs) => this.log.warn("subscribe failed, retrying", { attempt, delayMs, err }),
    });
    const id = (res.body as { subscriptionId?: string } | undefined)?.subscriptionId;
    if (!id) throw new Error(`subscribe returned no subscriptionId: ${JSON.stringify(res.body)}`);
    this.subscriptionId = id;
    this.log.info("subscribed to transaction source", { subscriptionId: id, webhookUrl: this.webhookUrl });
    return id;
  }

  async unsubscribe(): Promise<void> {
    if (!this.subscriptionId) return;
    try {
      await withRetry(
        () => postJson(`${this.baseUrl}/unsubscribe`, { subscriptionId: this.subscriptionId }, this.retry.timeoutMs),
        { ...this.retry, maxAttempts: 3 },
      );
      this.log.info("unsubscribed from transaction source", { subscriptionId: this.subscriptionId });
    } catch (err) {
      this.log.warn("unsubscribe failed", { subscriptionId: this.subscriptionId, err });
    }
    this.subscriptionId = undefined;
  }

  private async findExisting(): Promise<Subscriber | undefined> {
    try {
      const res = await fetch(`${this.baseUrl}/subscribers`, { signal: AbortSignal.timeout(this.retry.timeoutMs) });
      if (!res.ok) return undefined;
      const body = (await res.json()) as { subscribers?: Subscriber[] };
      return body.subscribers?.find((s) => s.url === this.webhookUrl);
    } catch {
      return undefined;
    }
  }
}
