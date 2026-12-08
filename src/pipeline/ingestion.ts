import crypto from "node:crypto";
import type { TransactionRecord } from "../domain/transaction";
import type { Logger } from "../logger";
import type { InvalidLog } from "../store/invalid-log";
import type { TransactionStore } from "../store/transaction-store";
import { extractTransactionId } from "../validation/validate";

export type IngestResult =
  | { status: "accepted"; transactionId: string }
  | { status: "duplicate"; transactionId: string }
  | { status: "unidentifiable" };

export function payloadHash(payload: unknown): string {
  return crypto.createHash("sha256").update(stableStringify(payload)).digest("hex");
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

export class Ingestion {
  constructor(
    private readonly store: TransactionStore,
    private readonly invalidLog: InvalidLog,
    private readonly enqueue: (transactionId: string) => void,
    private readonly log: Logger,
  ) {}

  async ingest(payload: unknown): Promise<IngestResult> {
    const transactionId = extractTransactionId(payload);
    if (!transactionId) {
      this.log.warn("dropping transaction without transactionId", { payload });
      await this.invalidLog.record({ errors: ["transactionId is missing or empty"], payload });
      return { status: "unidentifiable" };
    }

    const hash = payloadHash(payload);
    const now = new Date().toISOString();
    const record: TransactionRecord = {
      transactionId,
      stage: "RECEIVED",
      payload: payload as Record<string, unknown>,
      payloadHash: hash,
      bookingAttempts: 0,
      notificationAttempts: 0,
      receivedAt: now,
      updatedAt: now,
      duplicateDeliveries: 0,
    };

    const inserted = await this.store.insertIfAbsent(record);
    if (inserted) {
      this.log.info("transaction received", { transactionId });
      this.enqueue(transactionId);
      return { status: "accepted", transactionId };
    }

    const existing = this.store.get(transactionId);
    if (existing) {
      if (existing.payloadHash !== hash) {
        this.log.warn("duplicate delivery with different payload, keeping the first one", { transactionId });
      } else {
        this.log.info("duplicate delivery ignored", { transactionId, stage: existing.stage });
      }
      await this.store.update(transactionId, { duplicateDeliveries: existing.duplicateDeliveries + 1 });
    }
    return { status: "duplicate", transactionId };
  }
}
