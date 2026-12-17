---
paths:
  - src/recurring/**
  - src/routes/networth.ts
  - src/routes/reports.ts
---

# Recurring Engine & Net Worth

## Recurring engine (daily Cron Trigger → `scheduled()`)
- Materializes due `recurring_items` where `auto_post = 1` into `transactions` with `source='recurring'` and `recurring_id` set.
- **Idempotent — the hard rule:** never double-post for the same `recurring_id` + date. Check for an existing row before inserting.
- `schedule` formats: `'monthly:1'` (day of month), `'yearly:03-15'`, `'weekly:mon'`. Parse these explicitly.
- `kind='interest'`: on the account's compounding date, compute interest from the account's **current computed balance** and its `interest_rate` / `interest_compound`, then post an income transaction to that account. `amount` on the item is `NULL` for interest.
- Respect `active`, `start_date`, `end_date`.

## Net worth
- **Balances are computed** (`opening_balance + SUM(transactions)`), never stored.
- Net worth view: current balance per account, grouped assets vs liabilities, total, plus a line chart of historical net worth at monthly granularity (derived from transactions).

## Projection
- Horizon 1–12 months. Simulate forward using recurring items — **including `auto_post=0` projection-only items** (e.g. "estimated groceries €280/month") and interest.
- Chart: historical actuals = solid line, projection = dashed line. Plus a table of projected month-end balances per account.
- Projection is a simulation only — it must **not** write transactions.
