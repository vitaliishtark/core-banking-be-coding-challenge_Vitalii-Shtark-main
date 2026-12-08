export type Verdict = "ACCEPT" | "BLACKLIST" | "REJECT";

export type Outcome =
  | "BOOKED"
  | "BLACKLISTED"
  | "REJECTED"
  | "VALIDATION_FAILED"
  | "BOOKING_FAILED";

export type Stage =
  | "RECEIVED"
  | "VALIDATED"
  | "SCREENED"
  | "BOOKING"
  | "OUTCOME_DECIDED"
  | "NOTIFIED";

export interface Transaction {
  transactionId: string;
  depositId: string;
  accountId: string;
  amount: string;
  currency: string;
  timestamp: string;
  counterpartyName?: string;
  channel?: string;
  reference?: string;
  purpose?: string;
}

export interface ScreeningResult {
  verdict: Verdict;
  reason?: string;
}

export interface TransactionRecord {
  transactionId: string;
  stage: Stage;
  payload: Record<string, unknown>;
  payloadHash: string;
  transaction?: Transaction;
  validationErrors?: string[];
  screening?: ScreeningResult;
  outcome?: Outcome;
  outcomeReason?: string;
  bookingAttempts: number;
  notificationAttempts: number;
  receivedAt: string;
  updatedAt: string;
  bookedAt?: string;
  notifiedAt?: string;
  duplicateDeliveries: number;
  failedRounds?: number;
  lastError?: string;
  nextRetryAt?: string;
  deadLetteredAt?: string;
}

export const TERMINAL_STAGE: Stage = "NOTIFIED";
