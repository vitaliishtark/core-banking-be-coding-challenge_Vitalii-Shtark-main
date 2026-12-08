import type { LedgerClient } from "../clients/ledger-client";
import type { TransactionRecord } from "../domain/transaction";
import type { Logger } from "../logger";
import type { TransactionStore } from "../store/transaction-store";
import type { OutcomeNotifier } from "./outcome-notifier";

export class BookingService {
  constructor(
    private readonly store: TransactionStore,
    private readonly ledger: LedgerClient,
    private readonly notifier: OutcomeNotifier,
    private readonly log: Logger,
  ) {}

  async bookAndNotify(record: TransactionRecord): Promise<TransactionRecord> {
    const tx = record.transaction;
    if (!tx) throw new Error(`transaction ${record.transactionId} has no validated payload`);

    // Known gap: stage BOOKING here means a previous attempt was cut off (crash, timeout), so we
    // don't know if the ledger wrote the row. In production this would check the ledger by
    // transactionId first: found -> mark BOOKED, not found -> call /booking again and re-check.
    // The provided ledger has no lookup and ignores Idempotency-Key, so for now we only warn.
    if (record.stage === "BOOKING") {
      this.log.warn("resuming booking that was in flight before restart, ledger row may be duplicated", {
        transactionId: tx.transactionId,
        previousAttempts: record.bookingAttempts,
      });
    }

    let current = await this.store.update(tx.transactionId, { stage: "BOOKING" });
    let attempts = current.bookingAttempts;

    try {
      await this.ledger.book(tx, () => {
        attempts += 1;
      });
      current = await this.store.update(tx.transactionId, {
        stage: "OUTCOME_DECIDED",
        outcome: "BOOKED",
        bookingAttempts: attempts,
        bookedAt: new Date().toISOString(),
      });
      this.log.info("transaction booked", { transactionId: tx.transactionId, depositId: tx.depositId, attempts });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      current = await this.store.update(tx.transactionId, {
        stage: "OUTCOME_DECIDED",
        outcome: "BOOKING_FAILED",
        outcomeReason: reason,
        bookingAttempts: attempts,
      });
      this.log.error("booking failed", { transactionId: tx.transactionId, depositId: tx.depositId, attempts, reason });
    }

    return this.notifier.notify(current);
  }
}
