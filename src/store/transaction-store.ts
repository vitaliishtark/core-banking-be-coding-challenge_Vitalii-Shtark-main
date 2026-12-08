import fs from "node:fs";
import path from "node:path";
import type { TransactionRecord } from "../domain/transaction";
import { TERMINAL_STAGE } from "../domain/transaction";

export interface TransactionStore {
  get(transactionId: string): TransactionRecord | undefined;
  insertIfAbsent(record: TransactionRecord): Promise<boolean>;
  update(transactionId: string, patch: Partial<TransactionRecord>): Promise<TransactionRecord>;
  unfinished(): TransactionRecord[];
  all(): TransactionRecord[];
}

export class InMemoryTransactionStore implements TransactionStore {
  protected readonly records = new Map<string, TransactionRecord>();

  get(transactionId: string): TransactionRecord | undefined {
    const record = this.records.get(transactionId);
    return record ? structuredClone(record) : undefined;
  }

  async insertIfAbsent(record: TransactionRecord): Promise<boolean> {
    if (this.records.has(record.transactionId)) return false;
    this.records.set(record.transactionId, structuredClone(record));
    await this.persist(record);
    return true;
  }

  async update(transactionId: string, patch: Partial<TransactionRecord>): Promise<TransactionRecord> {
    const current = this.records.get(transactionId);
    if (!current) throw new Error(`transaction ${transactionId} not found`);
    const next: TransactionRecord = {
      ...current,
      ...structuredClone(patch),
      transactionId,
      updatedAt: new Date().toISOString(),
    };
    this.records.set(transactionId, next);
    await this.persist(next);
    return structuredClone(next);
  }

  unfinished(): TransactionRecord[] {
    return [...this.records.values()].filter((r) => r.stage !== TERMINAL_STAGE).map((r) => structuredClone(r));
  }

  all(): TransactionRecord[] {
    return [...this.records.values()].map((r) => structuredClone(r));
  }

  protected async persist(_record: TransactionRecord): Promise<void> {}
}

export class FileTransactionStore extends InMemoryTransactionStore {
  private writeChain: Promise<void> = Promise.resolve();

  private constructor(private readonly file: string) {
    super();
  }

  static open(dataDir: string): FileTransactionStore {
    fs.mkdirSync(dataDir, { recursive: true });
    const store = new FileTransactionStore(path.join(dataDir, "transactions.jsonl"));
    store.load();
    return store;
  }

  private load(): void {
    if (!fs.existsSync(this.file)) return;
    const lines = fs.readFileSync(this.file, "utf8").split("\n");
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const record = JSON.parse(line) as TransactionRecord;
        this.records.set(record.transactionId, record);
      } catch {
        continue;
      }
    }
  }

  protected override persist(record: TransactionRecord): Promise<void> {
    const line = JSON.stringify(record) + "\n";
    const write = this.writeChain.then(() => fs.promises.appendFile(this.file, line, "utf8"));
    this.writeChain = write.catch(() => undefined);
    return write;
  }

  async flush(): Promise<void> {
    await this.writeChain;
  }
}
