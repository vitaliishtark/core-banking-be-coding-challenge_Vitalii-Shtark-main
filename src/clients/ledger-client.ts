import type { RetryConfig } from "../config";
import type { Transaction } from "../domain/transaction";
import type { Logger } from "../logger";
import { postJson } from "./http";
import { withRetry } from "./retry";

export interface LedgerClient {
  book(tx: Transaction, onAttempt?: (attempt: number) => void): Promise<void>;
}

export class HttpLedgerClient implements LedgerClient {
  constructor(
    private readonly baseUrl: string,
    private readonly retry: RetryConfig,
    private readonly log: Logger,
  ) {}

  async book(tx: Transaction, onAttempt?: (attempt: number) => void): Promise<void> {
    const body = {
      depositId: tx.depositId,
      transactionId: tx.transactionId,
      accountId: tx.accountId,
      amount: tx.amount,
      currency: tx.currency,
    };
    await withRetry(
      async (attempt) => {
        onAttempt?.(attempt);
        await postJson(`${this.baseUrl}/booking`, body, this.retry.timeoutMs, {
          "idempotency-key": `book-${tx.transactionId}`,
        });
      },
      this.retry,
      {
        onRetry: (attempt, err, delayMs) =>
          this.log.warn("booking call failed, retrying", { transactionId: tx.transactionId, attempt, delayMs, err }),
      },
    );
  }
}
