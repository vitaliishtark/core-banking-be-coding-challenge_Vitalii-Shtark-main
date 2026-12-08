import type http from "node:http";
import type { Config } from "./config";
import { HttpLedgerClient, type LedgerClient } from "./clients/ledger-client";
import { HttpNotificationClient, type NotificationClient } from "./clients/notification-client";
import { HttpScreeningClient, type ScreeningClient } from "./clients/screening-client";
import { createServer } from "./http/server";
import type { Logger } from "./logger";
import { BookingService } from "./pipeline/booking-service";
import { Ingestion } from "./pipeline/ingestion";
import { OutcomeNotifier } from "./pipeline/outcome-notifier";
import { Pipeline } from "./pipeline/pipeline";
import { WorkQueue } from "./pipeline/work-queue";
import { ScreeningService } from "./screening/screening-service";
import type { InvalidLog } from "./store/invalid-log";
import type { TransactionStore } from "./store/transaction-store";

export interface AppDeps {
  config: Config;
  store: TransactionStore;
  invalidLog: InvalidLog;
  log: Logger;
  screeningClient?: ScreeningClient;
  ledgerClient?: LedgerClient;
  notificationClient?: NotificationClient;
}

export interface App {
  server: http.Server;
  queue: WorkQueue;
  pipeline: Pipeline;
  ingestion: Ingestion;
  sweep(now?: number): number;
  retry(transactionId: string): Promise<boolean>;
  startSweeper(): void;
  stop(): Promise<void>;
}

export function createApp(deps: AppDeps): App {
  const { config, store, invalidLog, log } = deps;

  const screeningClient =
    deps.screeningClient ?? new HttpScreeningClient(config.screeningUrl, config.retry.screening, log.child({ component: "screening-client" }));
  const ledgerClient =
    deps.ledgerClient ?? new HttpLedgerClient(config.localServerUrl, config.retry.booking, log.child({ component: "ledger-client" }));
  const notificationClient =
    deps.notificationClient ??
    new HttpNotificationClient(config.localServerUrl, config.retry.notification, log.child({ component: "notification-client" }));

  const notifier = new OutcomeNotifier(store, notificationClient, log.child({ component: "notifier" }));
  const booking = new BookingService(store, ledgerClient, notifier, log.child({ component: "booking" }));
  const pipeline = new Pipeline(store, screeningClient, booking, notifier, invalidLog, log.child({ component: "pipeline" }));
  const processTransaction = async (id: string): Promise<void> => {
    try {
      await pipeline.process(id);
    } catch (err) {
      await scheduleNextRound(id, err);
    }
  };

  const scheduleNextRound = async (id: string, err: unknown): Promise<void> => {
    const record = store.get(id);
    if (!record) return;
    const rounds = (record.failedRounds ?? 0) + 1;
    const lastError = err instanceof Error ? err.message : String(err);
    if (rounds >= config.maxRounds) {
      await store.update(id, { failedRounds: rounds, lastError, nextRetryAt: undefined, deadLetteredAt: new Date().toISOString() });
      log.error("transaction moved to dead letter, needs manual retry", { transactionId: id, stage: record.stage, rounds, lastError });
      return;
    }
    const delayMs = Math.min(config.roundMaxDelayMs, config.roundBaseDelayMs * 2 ** (rounds - 1));
    const nextRetryAt = new Date(Date.now() + delayMs).toISOString();
    await store.update(id, { failedRounds: rounds, lastError, nextRetryAt });
    log.warn("processing paused, will retry later", { transactionId: id, stage: record.stage, rounds, nextRetryAt, lastError });
  };

  const queue = new WorkQueue(config.concurrency, processTransaction, log.child({ component: "queue" }));
  const ingestion = new Ingestion(store, invalidLog, (id) => queue.enqueue(id), log.child({ component: "ingestion" }));

  const retry = async (id: string): Promise<boolean> => {
    const record = store.get(id);
    if (!record || record.stage === "NOTIFIED") return false;
    await store.update(id, { failedRounds: 0, nextRetryAt: undefined, deadLetteredAt: undefined });
    queue.enqueue(id);
    return true;
  };

  const server = createServer({
    ingestion,
    screening: new ScreeningService(config.highRiskTerms),
    store,
    queue,
    retry,
    log: log.child({ component: "http" }),
  });

  let timer: NodeJS.Timeout | undefined;

  const sweep = (now: number = Date.now()): number => {
    let count = 0;
    for (const record of store.unfinished()) {
      if (record.deadLetteredAt) continue;
      if (record.nextRetryAt && Date.parse(record.nextRetryAt) > now) continue;
      if (queue.enqueue(record.transactionId)) count++;
    }
    if (count > 0) log.info("sweeper re-queued unfinished transactions", { count });
    return count;
  };

  return {
    server,
    queue,
    pipeline,
    ingestion,
    sweep,
    retry,
    startSweeper() {
      timer = setInterval(() => sweep(), config.sweepIntervalMs);
      timer.unref();
    },
    async stop() {
      if (timer) clearInterval(timer);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      queue.stop();
      await queue.onIdle();
    },
  };
}
