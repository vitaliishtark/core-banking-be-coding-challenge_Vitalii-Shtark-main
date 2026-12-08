import fs from "node:fs";
import path from "node:path";

export interface InvalidEntry {
  transactionId?: string;
  errors: string[];
  payload: unknown;
}

export interface InvalidLog {
  record(entry: InvalidEntry): Promise<void>;
}

export class FileInvalidLog implements InvalidLog {
  private readonly file: string;
  private chain: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.file = path.join(dataDir, "invalid-transactions.jsonl");
  }

  record(entry: InvalidEntry): Promise<void> {
    const line = JSON.stringify({ loggedAt: new Date().toISOString(), ...entry }) + "\n";
    const write = this.chain.then(() => fs.promises.appendFile(this.file, line, "utf8"));
    this.chain = write.catch(() => undefined);
    return write;
  }
}

export class InMemoryInvalidLog implements InvalidLog {
  readonly entries: InvalidEntry[] = [];

  async record(entry: InvalidEntry): Promise<void> {
    this.entries.push(entry);
  }
}
