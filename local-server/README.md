# Local services

The `local-server/` folder contains the stand-in services for this exercise. See `challenge.md` for the full assignment.

Requires **Node.js 20.x** installed (no `npm install` needed).

## Quick start

```bash
node local-server/start.js
```

This starts a single HTTP server on **port 4000** with all endpoints:

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/subscribe` | Register a webhook URL to receive transactions |
| `POST` | `/unsubscribe` | Stop receiving transactions |
| `GET` | `/subscribers` | List active subscriptions |
| `POST` | `/booking` | Book a transaction |
| `POST` | `/notifications` | Record a terminal outcome |
| `GET` | `/health` | Liveness check |

CSV outputs: `local-server/ledger.csv`, `local-server/notifications.csv`

### Examples

Subscribe to the transaction source:

```bash
curl -X POST http://localhost:4000/subscribe \
  -H 'Content-Type: application/json' \
  -d '{"url": "http://localhost:5000/webhook"}'
```

Book a transaction:

```bash
curl -X POST http://localhost:4000/booking \
  -H 'Content-Type: application/json' \
  -d '{"depositId":"dep-1","transactionId":"txn-1","accountId":"acc-1","amount":"1000","currency":"EUR"}'
```

Notify an outcome:

```bash
curl -X POST http://localhost:4000/notifications \
  -H 'Content-Type: application/json' \
  -d '{"transactionId":"txn-1","outcome":"BOOKED","depositId":"dep-1"}'
```

## Options

| Flag | Meaning | Default |
|---|---|---|
| `--port <n>` | Port to listen on | `4000` |
| `--count <n>` | Max transactions per subscriber before auto-unsubscribe (0 = unlimited) | `1000` |

## Expected behavior

All of the endpoints might have transient issues. This is expected and your solution is supposed to be able to handle this.
