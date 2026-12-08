import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PermanentError, RetriesExhaustedError, RetryableError, withRetry } from "../src/clients/retry";

const cfg = { maxAttempts: 4, baseDelayMs: 1, maxDelayMs: 2, timeoutMs: 100 };
const noSleep = async () => undefined;

describe("withRetry", () => {
  it("retries transient failures until success", async () => {
    let calls = 0;
    const result = await withRetry(
      async () => {
        calls++;
        if (calls < 3) throw new RetryableError("boom", 500);
        return "ok";
      },
      cfg,
      { sleep: noSleep },
    );
    assert.equal(result, "ok");
    assert.equal(calls, 3);
  });

  it("does not retry permanent failures", async () => {
    let calls = 0;
    await assert.rejects(
      withRetry(
        async () => {
          calls++;
          throw new PermanentError("bad request", 400);
        },
        cfg,
        { sleep: noSleep },
      ),
      PermanentError,
    );
    assert.equal(calls, 1);
  });

  it("gives up after maxAttempts", async () => {
    let calls = 0;
    await assert.rejects(
      withRetry(
        async () => {
          calls++;
          throw new RetryableError("down", 503);
        },
        cfg,
        { sleep: noSleep },
      ),
      RetriesExhaustedError,
    );
    assert.equal(calls, cfg.maxAttempts);
  });
});
