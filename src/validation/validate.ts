import Decimal from "decimal.js";
import { DateTime } from "luxon";
import type { Transaction } from "../domain/transaction";

export type ValidationResult =
  | { ok: true; transaction: Transaction }
  | { ok: false; errors: string[] };

const REQUIRED_FIELDS = ["transactionId", "depositId", "accountId", "amount", "currency", "timestamp"] as const;

const OPTIONAL_STRING_FIELDS = ["counterpartyName", "channel", "reference", "purpose"] as const;

const AMOUNT_PATTERN = /^\d+(\.\d{1,8})?$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function isPresent(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (typeof value === "number") return Number.isFinite(value);
  return false;
}

function asString(value: unknown): string {
  return typeof value === "number" ? String(value) : String(value).trim();
}

export function validateTransaction(input: unknown): ValidationResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, errors: ["payload must be a JSON object"] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];

  for (const field of REQUIRED_FIELDS) {
    if (!isPresent(raw[field])) errors.push(`${field} is missing or empty`);
  }

  if (isPresent(raw.amount)) {
    const amount = asString(raw.amount);
    // Decimal instead of Number: money is never turned into a float.
    if (!AMOUNT_PATTERN.test(amount) || !new Decimal(amount).gt(0)) {
      errors.push(`amount "${amount}" is not a positive decimal`);
    }
  }

  if (isPresent(raw.currency) && !CURRENCY_PATTERN.test(asString(raw.currency))) {
    errors.push(`currency "${asString(raw.currency)}" is not an ISO 4217 code`);
  }

  if (isPresent(raw.timestamp)) {
    const ts = asString(raw.timestamp);
    // The pattern pins the shape (full date-time with an offset), luxon checks the calendar:
    // 2026-02-30, 2025-02-29 or 25:00 are rejected instead of being rolled over like Date.parse does.
    if (!ISO_DATE_PATTERN.test(ts) || !DateTime.fromISO(ts, { setZone: true }).isValid) {
      errors.push(`timestamp "${ts}" is not a valid ISO-8601 date`);
    }
  }

  for (const field of OPTIONAL_STRING_FIELDS) {
    const value = raw[field];
    if (value !== undefined && value !== null && typeof value !== "string") {
      errors.push(`${field} must be a string`);
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const transaction: Transaction = {
    transactionId: asString(raw.transactionId),
    depositId: asString(raw.depositId),
    accountId: asString(raw.accountId),
    amount: asString(raw.amount),
    currency: asString(raw.currency),
    timestamp: asString(raw.timestamp),
  };
  for (const field of OPTIONAL_STRING_FIELDS) {
    if (typeof raw[field] === "string") transaction[field] = raw[field] as string;
  }
  return { ok: true, transaction };
}

export function extractTransactionId(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const id = (input as Record<string, unknown>).transactionId;
  if (typeof id === "string" && id.trim() !== "") return id.trim();
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  return undefined;
}

export function unknownFields(input: Record<string, unknown>): string[] {
  const known = new Set<string>([...REQUIRED_FIELDS, ...OPTIONAL_STRING_FIELDS]);
  return Object.keys(input).filter((k) => !known.has(k));
}
