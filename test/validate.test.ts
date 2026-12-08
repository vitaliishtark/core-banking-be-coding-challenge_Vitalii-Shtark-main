import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validateTransaction } from "../src/validation/validate";

const valid = {
  transactionId: "txn-1",
  depositId: "dep-1",
  accountId: "acc-1",
  amount: "1000",
  currency: "EUR",
  timestamp: "2026-12-04T09:26:12.437Z",
  counterpartyName: "Jane Doe",
  channel: "SEPA",
  reference: "ref-1",
  purpose: "Savings top-up",
};

describe("validateTransaction", () => {
  it("accepts a complete transaction and drops unknown fields", () => {
    const result = validateTransaction({ ...valid, legacySystemId: "unk-1" });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.transaction.depositId, "dep-1");
      assert.equal((result.transaction as unknown as Record<string, unknown>).legacySystemId, undefined);
    }
  });

  it("accepts missing or empty purpose", () => {
    const { purpose: _purpose, ...rest } = valid;
    assert.equal(validateTransaction(rest).ok, true);
    assert.equal(validateTransaction({ ...valid, purpose: "" }).ok, true);
  });

  for (const field of ["transactionId", "depositId", "accountId", "amount", "currency", "timestamp"]) {
    it(`rejects missing ${field}`, () => {
      const payload: Record<string, unknown> = { ...valid };
      delete payload[field];
      const result = validateTransaction(payload);
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.errors.join(), new RegExp(field));
    });

    it(`rejects blank ${field}`, () => {
      const result = validateTransaction({ ...valid, [field]: "   " });
      assert.equal(result.ok, false);
    });
  }

  it("rejects malformed values", () => {
    for (const patch of [
      { amount: "abc" },
      { amount: "-5" },
      { amount: "0" },
      { currency: "euro" },
      { timestamp: "not-a-timestamp" },
      { timestamp: "2026-13-45T99:00:00Z" },
      { timestamp: "2026-02-30T10:00:00Z" },
      { timestamp: "2025-02-29T10:00:00Z" },
      { timestamp: "2026-04-31T10:00:00Z" },
      { timestamp: "2026-12-04T25:00:00Z" },
      { timestamp: "2026-12-04T10:60:00Z" },
      { amount: "0.00000000" },
      { purpose: 42 },
    ]) {
      assert.equal(validateTransaction({ ...valid, ...patch }).ok, false, JSON.stringify(patch));
    }
  });

  it("accepts calendar edge dates and exact decimal amounts", () => {
    for (const patch of [
      { timestamp: "2028-02-29T10:00:00Z" },
      { timestamp: "2026-12-31T23:59:59.999+02:00" },
      { amount: "0.00000001" },
      { amount: "99999999999999999999.12345678" },
    ]) {
      assert.equal(validateTransaction({ ...valid, ...patch }).ok, true, JSON.stringify(patch));
    }
  });

  it("rejects non-object payloads", () => {
    for (const payload of [null, "x", 1, []]) {
      assert.equal(validateTransaction(payload).ok, false);
    }
  });
});
