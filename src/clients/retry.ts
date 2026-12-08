import type { RetryConfig } from "../config";

export class RetryableError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "RetryableError";
  }
}

export class PermanentError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "PermanentError";
  }
}

export class RetriesExhaustedError extends Error {
  constructor(readonly attempts: number, readonly lastError: unknown) {
    super(`gave up after ${attempts} attempts: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
    this.name = "RetriesExhaustedError";
  }
}

export type Sleep = (ms: number) => Promise<void>;

export const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function backoffDelay(attempt: number, cfg: RetryConfig, random: () => number = Math.random): number {
  const exp = Math.min(cfg.maxDelayMs, cfg.baseDelayMs * 2 ** (attempt - 1));
  return Math.round(exp / 2 + random() * (exp / 2));
}

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  cfg: RetryConfig,
  hooks: { onRetry?: (attempt: number, err: unknown, delayMs: number) => void; sleep?: Sleep } = {},
): Promise<T> {
  const sleep = hooks.sleep ?? realSleep;
  let lastError: unknown;
  for (let attempt = 1; attempt <= cfg.maxAttempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (err instanceof PermanentError) throw err;
      lastError = err;
      if (attempt === cfg.maxAttempts) break;
      const delay = backoffDelay(attempt, cfg);
      hooks.onRetry?.(attempt, err, delay);
      await sleep(delay);
    }
  }
  throw new RetriesExhaustedError(cfg.maxAttempts, lastError);
}
