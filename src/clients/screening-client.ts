import type { RetryConfig } from "../config";
import type { ScreeningResult, Transaction } from "../domain/transaction";
import type { Logger } from "../logger";
import { postJson } from "./http";
import { RetryableError, withRetry } from "./retry";

const VERDICTS = new Set(["ACCEPT", "BLACKLIST", "REJECT"]);

export interface ScreeningClient {
  screen(tx: Transaction): Promise<ScreeningResult>;
}

export class HttpScreeningClient implements ScreeningClient {
  constructor(
    private readonly url: string,
    private readonly retry: RetryConfig,
    private readonly log: Logger,
  ) {}

  screen(tx: Transaction): Promise<ScreeningResult> {
    return withRetry(
      async () => {
        const res = await postJson(this.url, tx, this.retry.timeoutMs);
        const body = res.body as Partial<ScreeningResult> | undefined;
        if (!body || typeof body.verdict !== "string" || !VERDICTS.has(body.verdict)) {
          throw new RetryableError(`screening returned unexpected body: ${JSON.stringify(res.body)}`);
        }
        return { verdict: body.verdict, reason: typeof body.reason === "string" ? body.reason : undefined };
      },
      this.retry,
      {
        onRetry: (attempt, err, delayMs) =>
          this.log.warn("screening call failed, retrying", { transactionId: tx.transactionId, attempt, delayMs, err }),
      },
    );
  }
}
