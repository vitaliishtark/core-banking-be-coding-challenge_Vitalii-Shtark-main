import path from "node:path";

export interface RetryConfig {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  timeoutMs: number;
}

export interface Config {
  port: number;
  localServerUrl: string;
  webhookUrl: string;
  screeningUrl: string;
  dataDir: string;
  concurrency: number;
  sweepIntervalMs: number;
  maxRounds: number;
  roundBaseDelayMs: number;
  roundMaxDelayMs: number;
  autoSubscribe: boolean;
  highRiskTerms: string[];
  retry: {
    screening: RetryConfig;
    booking: RetryConfig;
    notification: RetryConfig;
    source: RetryConfig;
  };
}

const DEFAULT_HIGH_RISK_TERMS = [
  "potato",
  "eggs",
  "carrot",
  "broccoli",
  "asparagus",
  "money laundering",
  "human trafficking",
];

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`Env ${name} must be a number, got "${raw}"`);
  }
  return value;
}

function str(name: string, fallback: string): string {
  const raw = process.env[name];
  return raw === undefined || raw === "" ? fallback : raw;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return ["1", "true", "yes", "on"].includes(raw.toLowerCase());
}

function list(name: string, fallback: string[]): string[] {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  return raw
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
}

function retry(prefix: string, defaults: RetryConfig): RetryConfig {
  return {
    maxAttempts: num(`${prefix}_MAX_ATTEMPTS`, defaults.maxAttempts),
    baseDelayMs: num(`${prefix}_BASE_DELAY_MS`, defaults.baseDelayMs),
    maxDelayMs: num(`${prefix}_MAX_DELAY_MS`, defaults.maxDelayMs),
    timeoutMs: num(`${prefix}_TIMEOUT_MS`, defaults.timeoutMs),
  };
}

export function loadConfig(): Config {
  const port = num("PORT", 5000);
  return {
    port,
    localServerUrl: str("LOCAL_SERVER_URL", "http://localhost:4000").replace(/\/$/, ""),
    webhookUrl: str("WEBHOOK_URL", `http://localhost:${port}/webhook`),
    screeningUrl: str("SCREENING_URL", `http://localhost:${port}/screening`),
    dataDir: path.resolve(str("DATA_DIR", "data")),
    concurrency: num("CONCURRENCY", 8),
    sweepIntervalMs: num("SWEEP_INTERVAL_MS", 10_000),
    maxRounds: num("MAX_ROUNDS", 6),
    roundBaseDelayMs: num("ROUND_BASE_DELAY_MS", 5_000),
    roundMaxDelayMs: num("ROUND_MAX_DELAY_MS", 300_000),
    autoSubscribe: bool("AUTO_SUBSCRIBE", true),
    highRiskTerms: list("HIGH_RISK_TERMS", DEFAULT_HIGH_RISK_TERMS),
    retry: {
      screening: retry("SCREENING", { maxAttempts: 5, baseDelayMs: 100, maxDelayMs: 2_000, timeoutMs: 3_000 }),
      booking: retry("BOOKING", { maxAttempts: 8, baseDelayMs: 200, maxDelayMs: 5_000, timeoutMs: 10_000 }),
      notification: retry("NOTIFICATION", { maxAttempts: 8, baseDelayMs: 200, maxDelayMs: 5_000, timeoutMs: 5_000 }),
      source: retry("SOURCE", { maxAttempts: 10, baseDelayMs: 500, maxDelayMs: 5_000, timeoutMs: 5_000 }),
    },
  };
}
