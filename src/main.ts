import { createApp } from "./app";
import { loadConfig } from "./config";
import { createLogger } from "./logger";
import { SourceSubscription } from "./source/subscription";
import { FileInvalidLog } from "./store/invalid-log";
import { FileTransactionStore } from "./store/transaction-store";

async function main(): Promise<void> {
  const config = loadConfig();
  const log = createLogger({ service: "transaction-pipeline" });
  const store = FileTransactionStore.open(config.dataDir);
  const invalidLog = new FileInvalidLog(config.dataDir);
  const app = createApp({ config, store, invalidLog, log });

  await new Promise<void>((resolve, reject) => {
    app.server.once("error", reject);
    app.server.listen(config.port, () => resolve());
  });
  log.info("pipeline listening", {
    port: config.port,
    webhookUrl: config.webhookUrl,
    screeningUrl: config.screeningUrl,
    localServerUrl: config.localServerUrl,
    dataDir: config.dataDir,
  });

  const recovered = app.sweep();
  if (recovered > 0) log.info("resuming transactions from previous run", { count: recovered });
  app.startSweeper();

  const subscription = new SourceSubscription(
    config.localServerUrl,
    config.webhookUrl,
    config.retry.source,
    log.child({ component: "source" }),
  );
  if (config.autoSubscribe) {
    await subscription.subscribe();
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info("shutting down", { signal });
    await subscription.unsubscribe();
    await app.stop();
    await store.flush();
    log.info("bye");
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  process.stderr.write(`fatal: ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});
