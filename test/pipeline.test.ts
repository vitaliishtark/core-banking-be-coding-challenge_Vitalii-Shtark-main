import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createApp } from "../src/app";
import type { LedgerClient } from "../src/clients/ledger-client";
import type { NotificationClient, OutcomeNotification } from "../src/clients/notification-client";
import { RetriesExhaustedError, RetryableError } from "../src/clients/retry";
import type { ScreeningClient } from "../src/clients/screening-client";
import type { Config } from "../src/config";
import type { Transaction } from "../src/domain/transaction";
import { silentLogger } from "../src/logger";
import { ScreeningService } from "../src/screening/screening-service";
import { InMemoryInvalidLog } from "../src/store/invalid-log";
import { InMemoryTransactionStore } from "../src/store/transaction-store";

const retry = { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 1, timeoutMs: 100 };

const config: Config = {
  port: 0,
  localServerUrl: "http://unused",
  webhookUrl: "http://unused/webhook",
  screeningUrl: "http://unused/screening",
  dataDir: "unused",
  concurrency: 4,
  sweepIntervalMs: 60_000,
  maxRounds: 3,
  roundBaseDelayMs: 1_000,
  roundMaxDelayMs: 10_000,
  autoSubscribe: false,
  highRiskTerms: ["potato"],
  retry: { screening: retry, booking: retry, notification: retry, source: retry },
};

class FakeLedger implements LedgerClient {
  booked: Transaction[] = [];
  alwaysFail = false;

  async book(tx: Transaction, onAttempt?: (attempt: number) => void): Promise<void> {
    onAttempt?.(1);
    if (this.alwaysFail) throw new RetriesExhaustedError(8, new RetryableError("500"));
    this.booked.push(tx);
  }
}

class FakeNotifier implements NotificationClient {
  sent: OutcomeNotification[] = [];
  failuresLeft = 0;

  async notify(n: OutcomeNotification): Promise<void> {
    if (this.failuresLeft > 0) {
      this.failuresLeft--;
      throw new RetriesExhaustedError(8, new RetryableError("500"));
    }
    this.sent.push(n);
  }
}

class LocalScreening implements ScreeningClient {
  private readonly service = new ScreeningService(["potato"]);
  forced?: "REJECT";

  async screen(tx: Transaction) {
    if (this.forced) return { verdict: this.forced, reason: "manual review" };
    return this.service.screen(tx);
  }
}

function tx(id: string, overrides: Record<string, unknown> = {}) {
  return {
    transactionId: id,
    depositId: `dep-${id}`,
    accountId: `acc-${id}`,
    amount: "100",
    currency: "EUR",
    timestamp: "2026-12-04T09:26:12.437Z",
    purpose: "Savings top-up",
    ...overrides,
  };
}

function setup() {
  const store = new InMemoryTransactionStore();
  const invalidLog = new InMemoryInvalidLog();
  const ledger = new FakeLedger();
  const notifications = new FakeNotifier();
  const screening = new LocalScreening();
  const app = createApp({
    config,
    store,
    invalidLog,
    log: silentLogger,
    ledgerClient: ledger,
    notificationClient: notifications,
    screeningClient: screening,
  });
  return { app, store, invalidLog, ledger, notifications, screening };
}

describe("pipeline", () => {
  it("books an accepted transaction and notifies BOOKED", async () => {
    const { app, ledger, notifications, store } = setup();
    await app.ingestion.ingest(tx("1"));
    await app.queue.onIdle();

    assert.equal(ledger.booked.length, 1);
    assert.deepEqual(notifications.sent, [
      { transactionId: "1", outcome: "BOOKED", depositId: "dep-1", accountId: "acc-1", reason: undefined },
    ]);
    assert.equal(store.get("1")?.stage, "NOTIFIED");
  });

  it("books only once when the same transaction is delivered several times", async () => {
    const { app, ledger, notifications, store } = setup();
    const results = await Promise.all([app.ingestion.ingest(tx("1")), app.ingestion.ingest(tx("1"))]);
    await app.queue.onIdle();
    await app.ingestion.ingest(tx("1"));
    await app.queue.onIdle();

    assert.deepEqual(
      results.map((r) => r.status),
      ["accepted", "duplicate"],
    );
    assert.equal(ledger.booked.length, 1);
    assert.equal(notifications.sent.length, 1);
    assert.equal(store.get("1")?.duplicateDeliveries, 2);
  });

  it("does not book blacklisted transactions but still notifies", async () => {
    const { app, ledger, notifications } = setup();
    await app.ingestion.ingest(tx("1", { purpose: "Buying POTATOES" }));
    await app.queue.onIdle();

    assert.equal(ledger.booked.length, 0);
    assert.equal(notifications.sent[0].outcome, "BLACKLISTED");
    assert.match(notifications.sent[0].reason ?? "", /potato/);
  });

  it("notifies REJECTED for a REJECT verdict", async () => {
    const { app, ledger, notifications, screening } = setup();
    screening.forced = "REJECT";
    await app.ingestion.ingest(tx("1"));
    await app.queue.onIdle();

    assert.equal(ledger.booked.length, 0);
    assert.equal(notifications.sent[0].outcome, "REJECTED");
  });

  it("logs invalid transactions and notifies VALIDATION_FAILED", async () => {
    const { app, ledger, notifications, invalidLog } = setup();
    await app.ingestion.ingest(tx("1", { depositId: "" }));
    await app.queue.onIdle();

    assert.equal(ledger.booked.length, 0);
    assert.equal(invalidLog.entries.length, 1);
    assert.equal(notifications.sent[0].outcome, "VALIDATION_FAILED");
  });

  it("only logs payloads without a transactionId", async () => {
    const { app, notifications, invalidLog } = setup();
    const result = await app.ingestion.ingest(tx("", { transactionId: undefined }));
    await app.queue.onIdle();

    assert.equal(result.status, "unidentifiable");
    assert.equal(invalidLog.entries.length, 1);
    assert.equal(notifications.sent.length, 0);
  });

  it("notifies BOOKING_FAILED when the ledger keeps failing", async () => {
    const { app, ledger, notifications, store } = setup();
    ledger.alwaysFail = true;
    await app.ingestion.ingest(tx("1"));
    await app.queue.onIdle();

    assert.equal(notifications.sent[0].outcome, "BOOKING_FAILED");
    assert.equal(store.get("1")?.stage, "NOTIFIED");
  });

  it("retries a failed notification on the next sweep without booking again", async () => {
    const { app, ledger, notifications, store } = setup();
    notifications.failuresLeft = 1;
    await app.ingestion.ingest(tx("1"));
    await app.queue.onIdle();

    assert.equal(store.get("1")?.stage, "OUTCOME_DECIDED");
    assert.equal(notifications.sent.length, 0);

    assert.equal(app.sweep(), 0);
    assert.equal(app.sweep(Date.now() + 60_000), 1);
    await app.queue.onIdle();

    assert.equal(ledger.booked.length, 1);
    assert.equal(notifications.sent.length, 1);
    assert.equal(store.get("1")?.stage, "NOTIFIED");
  });

  it("dead-letters a transaction after maxRounds and lets it be retried manually", async () => {
    const { app, ledger, notifications, store } = setup();
    notifications.failuresLeft = config.maxRounds;
    await app.ingestion.ingest(tx("1"));
    await app.queue.onIdle();

    const farFuture = Date.now() + 24 * 60 * 60 * 1000;
    for (let i = 1; i < config.maxRounds; i++) {
      app.sweep(farFuture);
      await app.queue.onIdle();
    }

    assert.ok(store.get("1")?.deadLetteredAt);
    assert.equal(app.sweep(farFuture), 0);

    assert.equal(await app.retry("1"), true);
    await app.queue.onIdle();

    assert.equal(store.get("1")?.stage, "NOTIFIED");
    assert.equal(ledger.booked.length, 1);
    assert.equal(notifications.sent.length, 1);
  });
});
