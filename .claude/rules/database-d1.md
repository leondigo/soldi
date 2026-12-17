---
paths:
  - src/**
  - migrations/**
---

# Database (Cloudflare D1)

## Access
- Use raw D1 prepared statements with `.bind()`. **No ORM, no query builder.** Keep it boring and inspectable.
- Never interpolate values into SQL strings — always `.bind()` to avoid injection.
- Keep queries close to their route (`src/routes/*`) or in small shared helpers in `src/lib`. Don't build a generic abstraction layer.

## Schema rules
- Money columns are `INTEGER` (cents). Dates are `TEXT` (ISO). See `money-and-dates.md`.
- Every table with an `archived` column: default queries **must** filter `archived = 0`. Only show archived when explicitly requested.
- **Balances are always computed**, never stored: `opening_balance + SUM(transactions.amount)` per account. Do not add a cached/stored balance column — it will drift.
- Enforce the documented `CHECK` constraints (account `type`, category `kind`, transaction `source`, etc.) in migrations.
- Dedupe: `transactions.import_hash` is `UNIQUE`. Uniqueness is enforced by the DB, not just app code.

## Migrations
- One change per migration file, numbered and ordered: `0001_init.sql`, `0002_*.sql`, …
- **All migrations are checked into `migrations/` and applied in order.** Never edit an already-applied migration; add a new one.
- Create migrations with `npm run wrangler -- d1 migrations create DB <name>` (or the `/new-migration` skill).
- Apply `--local` during dev, `--remote` for production. Never mutate the remote schema by hand.
- The initial schema is the data model in the brief (§3): `accounts`, `category_groups`, `categories`, `transactions`, `category_rules`, `recurring_items`, `budgets`, `allocations`, `settings`. Create the `allocations` table now even though envelope UI ships later.
