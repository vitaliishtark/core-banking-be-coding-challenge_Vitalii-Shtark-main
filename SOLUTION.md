# Solution write-up

## How to run

Node 20.x is required (`.nvmrc` is there). Install deps once from the repo root:

```bash
npm install
```

`bytenode` is in `dependencies` because `local-server/start.js` requires it and there was no `node_modules` for it in the repo.

```bash
# Terminal 1 - provided services
node local-server/start.js

# Terminal 2 - pipeline
npm run build
npm start
# or without a build step:
npm run dev
```

On start the pipeline listens on `:5000`, subscribes itself to `http://localhost:4000/subscribe` with `http://localhost:5000/webhook` and unsubscribes on Ctrl+C. Nothing else to do by hand.

Tests: `npm test` (node:test + tsx, no extra framework).

Useful while it runs:

```bash
curl localhost:5000/stats                          # counts by stage/outcome, dead letter list
curl localhost:5000/transactions/<transactionId>   # full record of one transaction
curl -X POST localhost:5000/transactions/<id>/retry # requeue a dead-lettered transaction
```

**Heads up about `local-server`:** the `.jsc` bytecode only runs on arm64. On my x64 machine it segfaults on every Node 20 version I tried (Windows and Linux). If you're on Apple Silicon just ignore this. On x64 I ran it in Docker with arm64 emulation:

```bash
docker run --rm --platform linux/arm64 -p 4000:4000 -v "$PWD/local-server:/src:ro" node:20-slim \
  sh -c 'mkdir /t && cp -r /src/lib /src/start.js /t && cd /t && npm i --no-save bytenode@1.5.7 >/dev/null && node start.js'

WEBHOOK_URL=http://host.docker.internal:5000/webhook npm start
```

**Environment / configuration:**

| Setting | Default | Purpose |
|---|---|---|
| `PORT` | `5000` | Port of the pipeline (webhook + screening stand-in) |
| `LOCAL_SERVER_URL` | `http://localhost:4000` | Where source / booking / notifications live |
| `WEBHOOK_URL` | `http://localhost:$PORT/webhook` | URL sent to `/subscribe`, change it if local-server runs in Docker |
| `SCREENING_URL` | `http://localhost:$PORT/screening` | Screening endpoint, can point to a real service later |
| `AUTO_SUBSCRIBE` | `true` | Subscribe on start |
| `DATA_DIR` | `./data` | Where `transactions.jsonl` and `invalid-transactions.jsonl` go |
| `CONCURRENCY` | `8` | How many transactions are processed in parallel |
| `HIGH_RISK_TERMS` | `potato,eggs,carrot,broccoli,asparagus,money laundering,human trafficking` | Comma separated, case-insensitive substring match on `purpose` |
| `SWEEP_INTERVAL_MS` | `10000` | How often unfinished transactions are picked up again |
| `MAX_ROUNDS` | `6` | Failed rounds before a transaction goes to dead letter |
| `ROUND_BASE_DELAY_MS` / `ROUND_MAX_DELAY_MS` | `5000` / `300000` | Backoff between rounds |
| `{SCREENING,BOOKING,NOTIFICATION,SOURCE}_MAX_ATTEMPTS`, `_BASE_DELAY_MS`, `_MAX_DELAY_MS`, `_TIMEOUT_MS` | see `src/config.ts` | Per-call retry policy for each client |
| `LOG_LEVEL` | `info` | `debug` also shows ignored unknown fields |

## Architecture overview

```
POST /webhook
  -> Ingestion: dedupe by transactionId, persist RECEIVED, ack 202 (200 for duplicates)
  -> WorkQueue (bounded concurrency, one worker per transactionId)
  -> Pipeline state machine, every step persisted:

     RECEIVED --validate--> VALIDATED --screen--> SCREENED
        |                                         |  ACCEPT    -> BookingService -> BOOKED | BOOKING_FAILED
        | invalid: log + VALIDATION_FAILED        |  BLACKLIST -> BLACKLISTED
        v                                         |  REJECT    -> REJECTED
     OUTCOME_DECIDED <----------------------------+
        |
        --notify--> NOTIFIED (terminal)

  Sweeper: every N sec re-queues anything not NOTIFIED (with backoff), after MAX_ROUNDS -> dead letter
```

**Main components:**

| Component | Responsibility |
|---|---|
| `http/server.ts` | Webhook, screening stand-in endpoint, health/stats/debug endpoints. Plain `node:http`, no framework |
| `pipeline/ingestion.ts` | First touch: pulls `transactionId`, insert-if-absent, counts duplicates, warns if a duplicate has a different payload |
| `validation/validate.ts` | Required fields + format checks (positive decimal amount via `decimal.js`, ISO currency, calendar-valid ISO timestamp via `luxon`), strips unknown fields |
| `screening/screening-service.ts` | The stand-in. Case-insensitive substring match on `purpose`, empty purpose = `ACCEPT` |
| `clients/screening-client.ts` | Calls screening over HTTP like a real external service, validates the verdict |
| `clients/ledger-client.ts` | `POST /booking` with retries |
| `pipeline/booking-service.ts` | Books, stores the result, then notifies (`BOOKED` / `BOOKING_FAILED`) |
| `pipeline/outcome-notifier.ts` | `POST /notifications` for every terminal outcome, marks `NOTIFIED` |
| `pipeline/pipeline.ts` | The state machine, resumes from whatever stage a record is in |
| `pipeline/work-queue.ts` | In-process queue with concurrency limit, never runs the same id twice at once |
| `clients/retry.ts`, `clients/http.ts` | Exponential backoff with jitter, timeouts, retryable vs permanent errors |
| `store/transaction-store.ts` | In-memory map + append-only JSONL, reloaded on start |
| `source/subscription.ts` | Subscribe on start (reuses an existing subscription for the same URL), unsubscribe on shutdown |

## Design decisions

**Ack fast, process async.** The webhook only persists the raw payload and returns 202. Screening/booking/notifications happen in the queue. Holding the source's request open across three flaky calls would just cause more redeliveries.

**Idempotency is on my side.** I checked the provided endpoints first: `/booking` and `/notifications` are *not* idempotent, the same body twice gives two rows in the CSV, the `Idempotency-Key` header is ignored (I still send it, a real ledger would use it). So dedup happens on `transactionId` at ingestion, and every stage is persisted before moving on. Once a record has `BOOKED` stored it can't be booked again, even if notification fails 10 times after that.

**One record per transaction, stage + outcome.** `stage` says where it is in the flow, `outcome` is the business result (same enum as the notifications endpoint: `BOOKED`, `BLACKLISTED`, `REJECTED`, `VALIDATION_FAILED`, `BOOKING_FAILED`). After a crash the pipeline just continues from the stored stage. In a real DB this is a `transactions` table with PK `transaction_id`, `stage`/`outcome` columns and a unique constraint as the dedup; the JSONL file is basically an event log of row versions (last line wins).

**Invalid transactions.** The flowchart says Invalid -> Log, and the challenge says notify on every terminal outcome, and the notifications endpoint accepts `VALIDATION_FAILED`. So I do both: write to `data/invalid-transactions.jsonl` and notify. Exception: no `transactionId` at all. There is nothing to dedupe on and nothing to notify with, so it is only logged.

**Validation is strict on what booking needs, relaxed on the rest.** Required: `transactionId`, `depositId`, `accountId`, `amount`, `currency`, `timestamp`. Unknown extra fields (`legacySystemId`, `sourceNodeFlag`, `rawPayloadChecksum`, ...) show up in the data and are just dropped, I don't think that is a reason to reject money. `amount` stays a string end to end and is checked with `decimal.js` (never `Number`), so there is no float rounding on money. `timestamp` must be a full ISO-8601 date-time with an offset and a real calendar date: the regex checks the shape, `luxon` rejects things like `2026-02-30` or `25:00` that `Date.parse` would silently roll over.

**Retries in two levels.** Per call: exponential backoff with jitter, 5xx/408/429/network/timeouts are retried, other 4xx are permanent. All three provided endpoints return random 500s (~5-7% when I measured), and failed 500s don't write a row, so retrying booking after a 500 is safe. Per transaction: if a step still fails, the record stays in its stage and the sweeper picks it up later with growing delay.

**Dead letter.** While testing against the real server I found that `/notifications` always returns 500 for some specific `transactionId`s, the same id fails forever while others go through. Retrying forever is pointless, so after `MAX_ROUNDS` the record gets `deadLetteredAt`, an error log, shows up in `/stats`, and can be requeued with `POST /transactions/:id/retry`. In prod that would be an alert + DLQ.

**Booking exhaustion = `BOOKING_FAILED`.** If booking still fails after all attempts (or gets a 4xx) it is a terminal outcome and gets notified, as on the flowchart. Not booking is visible and fixable; a silent duplicate in a ledger is worse.

**Known gap: timeouts on booking.** Ordinary duplicate webhooks are deduplicated by `transactionId`, so `/booking` is never called twice for them. But after a timeout on `/booking`, or a crash between the ledger call and saving the result, we don't know whether the booking was written, and a blind retry can double-book (on restart there is a warning in the log for that case). For the challenge I left it like this on purpose. In production I would handle it with a ledger lookup before every retry of an uncertain booking:

1. Ask the ledger whether a booking with this `transactionId` already exists.
2. If it does, mark the transaction `BOOKED` and go on to notification, without calling `/booking` again.
3. If it doesn't, call `/booking` again, then check the ledger again to confirm the row is there before marking `BOOKED`.

An idempotency key the ledger respects (or a unique constraint on `transactionId` in the ledger) would solve the same thing on the ledger side. The provided endpoint supports neither a lookup nor idempotency, so it stays documented here and in `pipeline/booking-service.ts`.

**Screening.** It sits behind HTTP (`/screening` on the same process) so the pipeline talks to it like a real external service and `SCREENING_URL` can point to something else. The term list is configurable. The examples in the challenge are vegetables, but the source also sends `"money laundering services"` and `"human trafficking fee"`, so I added those to the default list. `REJECT` is never returned by the stand-in, but the pipeline handles it end to end (there is a test).

**Results from a run against local-server:** ~560 unique transactions + 35 duplicate deliveries -> 529 rows in `ledger.csv` (no duplicate `transactionId`), 559 rows in `notifications.csv` (one per transaction), 4 in dead letter because of the always-failing notification ids. Also killed the process mid-run and restarted it: it resumed the unfinished ones without re-booking.

**What I'd do next with more time:**
- Real DB + outbox for notifications, instead of JSONL
- Ledger lookup/idempotency to close the timeout double-booking gap
- Metrics (outcomes, retry counts, queue depth) instead of `/stats`
- Webhook signature check and a schema lib (zod) if the payload grows
- Compaction of the JSONL file, right now it only grows

## AI tools _(if used)_

**Tools used:** Claude Code.

**Where AI helped:** implementation and tests, probing the provided endpoints with curl (duplicates, error rates, whether a 500 writes a row, required fields, allowed outcomes), the end-to-end runs against local-server with CSV cross-checks, and the draft of this write-up. It also helped figure out why local-server segfaults on x64 (arm64 bytecode) and set up the Docker workaround.

**Something I changed, rejected, or fixed:**

- The first version treated a notification that still failed after all retries as "try again on the next sweep", forever, with no limit. The run against the real server showed that some `transactionId`s always get a 500 from `/notifications`, so those records were retried every 10 seconds with no end. That was changed to backoff between rounds, a dead letter after `MAX_ROUNDS` and a manual `POST /transactions/:id/retry`.
- The screening list was first only the vegetables from the challenge text. After looking at real payloads (`"money laundering services"`, `"human trafficking fee"`) those terms were added to the default list and the list was made configurable, because "accept money laundering" is obviously not the intended behaviour.
- Booking idempotency: the first idea was to rely on the `Idempotency-Key` header. Probing showed the ledger ignores it and writes a duplicate row, so dedup moved into the pipeline (persisted stage per transaction) and the timeout double-booking case is documented as a known gap instead of pretending the header solves it.
