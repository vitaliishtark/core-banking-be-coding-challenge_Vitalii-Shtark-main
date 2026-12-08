import type { ScreeningClient } from "../clients/screening-client";
import type { TransactionRecord } from "../domain/transaction";
import type { Logger } from "../logger";
import type { InvalidLog } from "../store/invalid-log";
import type { TransactionStore } from "../store/transaction-store";
import { unknownFields, validateTransaction } from "../validation/validate";
import type { BookingService } from "./booking-service";
import type { OutcomeNotifier } from "./outcome-notifier";

export class Pipeline {
  constructor(
    private readonly store: TransactionStore,
    private readonly screening: ScreeningClient,
    private readonly booking: BookingService,
    private readonly notifier: OutcomeNotifier,
    private readonly invalidLog: InvalidLog,
    private readonly log: Logger,
  ) {}

  async process(transactionId: string): Promise<TransactionRecord> {
    let record = this.store.get(transactionId);
    if (!record) throw new Error(`transaction ${transactionId} not found`);

    while (record.stage !== "NOTIFIED") {
      record = await this.step(record);
    }
    return record;
  }

  private async step(record: TransactionRecord): Promise<TransactionRecord> {
    switch (record.stage) {
      case "RECEIVED":
        return this.validate(record);
      case "VALIDATED":
        return this.screen(record);
      case "SCREENED":
        return this.route(record);
      case "BOOKING":
        return this.booking.bookAndNotify(record);
      case "OUTCOME_DECIDED":
        return this.notifier.notify(record);
      case "NOTIFIED":
        return record;
    }
  }

  private async validate(record: TransactionRecord): Promise<TransactionRecord> {
    const result = validateTransaction(record.payload);
    if (!result.ok) {
      this.log.warn("transaction failed validation", { transactionId: record.transactionId, errors: result.errors });
      await this.invalidLog.record({
        transactionId: record.transactionId,
        errors: result.errors,
        payload: record.payload,
      });
      return this.store.update(record.transactionId, {
        stage: "OUTCOME_DECIDED",
        outcome: "VALIDATION_FAILED",
        outcomeReason: result.errors.join("; "),
        validationErrors: result.errors,
      });
    }

    const extra = unknownFields(record.payload);
    if (extra.length > 0) {
      this.log.debug("ignoring unknown fields", { transactionId: record.transactionId, fields: extra });
    }
    return this.store.update(record.transactionId, { stage: "VALIDATED", transaction: result.transaction });
  }

  private async screen(record: TransactionRecord): Promise<TransactionRecord> {
    const tx = record.transaction;
    if (!tx) throw new Error(`transaction ${record.transactionId} has no validated payload`);
    const screening = await this.screening.screen(tx);
    this.log.info("transaction screened", { transactionId: tx.transactionId, verdict: screening.verdict });
    return this.store.update(record.transactionId, { stage: "SCREENED", screening });
  }

  private async route(record: TransactionRecord): Promise<TransactionRecord> {
    const verdict = record.screening?.verdict;
    switch (verdict) {
      case "ACCEPT":
        return this.booking.bookAndNotify(record);
      case "BLACKLIST":
        return this.store.update(record.transactionId, {
          stage: "OUTCOME_DECIDED",
          outcome: "BLACKLISTED",
          outcomeReason: record.screening?.reason,
        });
      case "REJECT":
        return this.store.update(record.transactionId, {
          stage: "OUTCOME_DECIDED",
          outcome: "REJECTED",
          outcomeReason: record.screening?.reason,
        });
      default:
        throw new Error(`transaction ${record.transactionId} has no screening verdict`);
    }
  }
}
