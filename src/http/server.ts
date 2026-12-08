import http from "node:http";
import type { Logger } from "../logger";
import type { Ingestion } from "../pipeline/ingestion";
import type { WorkQueue } from "../pipeline/work-queue";
import type { ScreeningService } from "../screening/screening-service";
import type { TransactionStore } from "../store/transaction-store";

const MAX_BODY_BYTES = 1024 * 1024;

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function readJson(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, "payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text.trim()) return reject(new HttpError(400, "empty body"));
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new HttpError(400, "body is not valid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

export interface ServerDeps {
  ingestion: Ingestion;
  screening: ScreeningService;
  store: TransactionStore;
  queue: WorkQueue;
  retry: (transactionId: string) => Promise<boolean>;
  log: Logger;
}

export function createServer(deps: ServerDeps): http.Server {
  const { ingestion, screening, store, queue, retry, log } = deps;

  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (req.method === "POST" && url.pathname === "/webhook") {
        const payload = await readJson(req);
        const result = await ingestion.ingest(payload);
        return send(res, result.status === "accepted" ? 202 : 200, result);
      }

      if (req.method === "POST" && url.pathname === "/screening") {
        const payload = await readJson(req);
        if (typeof payload !== "object" || payload === null) throw new HttpError(400, "body must be an object");
        return send(res, 200, screening.screen(payload as { purpose?: unknown }));
      }

      if (req.method === "GET" && url.pathname === "/health") {
        return send(res, 200, { status: "ok", queue: queue.size() });
      }

      if (req.method === "GET" && url.pathname === "/stats") {
        const records = store.all();
        const byStage: Record<string, number> = {};
        const byOutcome: Record<string, number> = {};
        let duplicates = 0;
        const deadLetter: string[] = [];
        for (const r of records) {
          byStage[r.stage] = (byStage[r.stage] ?? 0) + 1;
          if (r.outcome) byOutcome[r.outcome] = (byOutcome[r.outcome] ?? 0) + 1;
          duplicates += r.duplicateDeliveries;
          if (r.deadLetteredAt) deadLetter.push(r.transactionId);
        }
        return send(res, 200, { total: records.length, duplicatesIgnored: duplicates, byStage, byOutcome, deadLetter });
      }

      const retryMatch = url.pathname.match(/^\/transactions\/([^/]+)\/retry$/);
      if (req.method === "POST" && retryMatch) {
        const ok = await retry(decodeURIComponent(retryMatch[1]));
        return ok ? send(res, 202, { status: "requeued" }) : send(res, 404, { error: "not found or already finished" });
      }

      const match = url.pathname.match(/^\/transactions\/([^/]+)$/);
      if (req.method === "GET" && match) {
        const record = store.get(decodeURIComponent(match[1]));
        return record ? send(res, 200, record) : send(res, 404, { error: "not found" });
      }

      send(res, 404, { error: "not found" });
    } catch (err) {
      if (err instanceof HttpError) {
        log.warn("bad request", { path: url.pathname, status: err.status, err: err.message });
        return send(res, err.status, { error: err.message });
      }
      log.error("request failed", { path: url.pathname, err });
      send(res, 500, { error: "internal error" });
    }
  });
}
