import type { NotificationClient } from "../clients/notification-client";
import type { TransactionRecord } from "../domain/transaction";
import type { Logger } from "../logger";
import type { TransactionStore } from "../store/transaction-store";

export class OutcomeNotifier {
  constructor(
    private readonly store: TransactionStore,
    private readonly client: NotificationClient,
    private readonly log: Logger,
  ) {}

  async notify(record: TransactionRecord): Promise<TransactionRecord> {
    if (record.stage === "NOTIFIED") return record;
    if (record.stage !== "OUTCOME_DECIDED" || !record.outcome) {
      throw new Error(`cannot notify ${record.transactionId} in stage ${record.stage}`);
    }

    const attempts = record.notificationAttempts + 1;
    await this.store.update(record.transactionId, { notificationAttempts: attempts });

    await this.client.notify({
      transactionId: record.transactionId,
      outcome: record.outcome,
      depositId: record.transaction?.depositId ?? stringField(record.payload, "depositId"),
      accountId: record.transaction?.accountId ?? stringField(record.payload, "accountId"),
      reason: record.outcomeReason,
    });

    const updated = await this.store.update(record.transactionId, {
      stage: "NOTIFIED",
      notifiedAt: new Date().toISOString(),
    });
    this.log.info("outcome notified", { transactionId: record.transactionId, outcome: record.outcome });
    return updated;
  }
}

function stringField(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key];
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}
