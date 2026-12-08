import type { RetryConfig } from "../config";
import type { Outcome } from "../domain/transaction";
import type { Logger } from "../logger";
import { postJson } from "./http";
import { withRetry } from "./retry";

export interface OutcomeNotification {
  transactionId: string;
  outcome: Outcome;
  depositId?: string;
  accountId?: string;
  reason?: string;
}

export interface NotificationClient {
  notify(notification: OutcomeNotification): Promise<void>;
}

export class HttpNotificationClient implements NotificationClient {
  constructor(
    private readonly baseUrl: string,
    private readonly retry: RetryConfig,
    private readonly log: Logger,
  ) {}

  async notify(notification: OutcomeNotification): Promise<void> {
    await withRetry(
      () =>
        postJson(`${this.baseUrl}/notifications`, notification, this.retry.timeoutMs, {
          "idempotency-key": `notify-${notification.transactionId}`,
        }),
      this.retry,
      {
        onRetry: (attempt, err, delayMs) =>
          this.log.warn("notification call failed, retrying", {
            transactionId: notification.transactionId,
            outcome: notification.outcome,
            attempt,
            delayMs,
            err,
          }),
      },
    );
  }
}
