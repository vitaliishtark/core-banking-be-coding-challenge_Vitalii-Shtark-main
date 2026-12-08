# Transaction Screening & Booking Business Flow — System Design Challenge

Welcome to this take-home exercise. Your task is to **design and build a banking service** that sits between "a transaction arrived" and "the deposit is booked and everyone who needs to know has been told."

You are **not** building the external services from scratch — a local stand-in server is provided (see `local-server/` and `README.md`). Your job is the **orchestration layer**: ingestion, validation, screening integration, and clients for booking and notifications. You also implement your own **screening stand-in**, since no real compliance service exists for this exercise.

Using AI tools is allowed. 

## Business context

Raisin operates deposit products where customers move money into savings/investment accounts held with partner banks. Each incoming transaction represents money that needs to land in exactly one deposit account, but before it can be recorded it must be checked for completeness and run through compliance screening.

At a high level, your pipeline must:

1. **Consume** transactions from the provided transaction data source.
2. **Validate** that every required field is populated before doing anything else with a transaction.
3. **Screen** each valid transaction against a screening endpoint, which returns one of three verdicts: `ACCEPT`, `BLACKLIST`, or `REJECT`.
4. **Book** accepted transactions by calling the provided booking endpoint (ledger keyed by `depositId`). Your **booking client** is then responsible for notifying.
5. **Notify** the provided notifications endpoint about the outcome of every transaction. Your pipeline must send a notification for **every terminal outcome**, including when screening returns `BLACKLIST` or `REJECT` (no booking in those cases).

![Transaction pipeline flow](./flowchart.png)

## Provided services (`local-server/`)

Start everything with:

```bash
node local-server/start.js
```

This runs a **single HTTP server on port 4000** (by default). See `README.md` for full details and `curl` examples.

| Method | Path | What it does |
|---|---|---|
| `POST` | `/subscribe` | Register your webhook URL; the source starts pushing transactions to it |
| `POST` | `/unsubscribe` | Stop receiving transactions |
| `GET` | `/subscribers` | List active subscriptions |
| `POST` | `/booking` | Append a booking to `ledger.csv` |
| `POST` | `/notifications` | Append an outcome to `notifications.csv` |
| `GET` | `/health` | Liveness check |

### Transaction source behavior

Once you `POST /subscribe` with your webhook URL, transactions arrive as **HTTP POSTs to your endpoint** — no polling. Treat the following as normal, expected source behavior (not bugs):

- **At-least-once delivery** — the same transaction may arrive more than once.
- **Dirty data** — occasional missing/malformed fields or errors.

### Screening stand-in requirements

Your screening stand-in must decide its verdict by inspecting the transaction's free-text `purpose` field (case-insensitive substring match):

- If `purpose` contains a **high-risk term** — e.g. `potato`, `eggs`, `carrot`, `broccoli`, `asparagus` — return `BLACKLIST` (with a `reason`).
- Otherwise, return `ACCEPT`.

A missing/empty `purpose` should be treated as clean (`ACCEPT`), not a validation failure.

## Constraints

- Implement in TypeScript/Node.js (this repo's stack), unless you've agreed otherwise with whoever gave you this challenge.
- Run the provided services from `local-server/` alongside your pipeline. Your screening stand-in should be simple, self-contained, and runnable without external credentials.
- Persistence can be in-memory or file-based. **Do not use a local database** (e.g. SQLite, Postgres, MySQL, MongoDB, Redis, or any embedded/containerized DB) — no database installs, Docker database containers, or database drivers/ORMs. Your data model should still make it obvious how it would map to a real database.

## Out of scope

To keep this to a reasonable size, you do **not** need to build:

- A real integration with a specific broker/queue technology (Kafka, SQS, etc.).
- Replacing or reimplementing the provided transaction source, booking, or notifications services.
- Authentication/authorization on any endpoint.
- A UI of any kind.

## Deliverables

1. Working source code implementing the pipeline described above, including your screening stand-in.
2. Instructions for how to install dependencies and run your system (including how it connects to `local-server/`).
3. A filled-out copy of `SOLUTION_TEMPLATE.md`.

## Time-box

Aim for roughly **1-2 hours**. This is a guideline, not a hard cutoff — if you're running long, stop, note in your write-up what you'd do next, and submit what you have. A thoughtful partial solution with a clear write-up beats a rushed, undocumented complete one.

## A note on AI tools

If you used AI tools, say so specifically in `SOLUTION_TEMPLATE.md` — which parts, and at least one example of something the AI suggested that you changed, rejected, or had to fix. We're evaluating your judgment in directing the tool, not whether you used one.
