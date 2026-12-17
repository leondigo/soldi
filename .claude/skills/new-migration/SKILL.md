---
name: new-migration
description: Scaffold a new numbered D1 migration file. Use when adding or changing any database table, column, index, or constraint — always create a new migration, never edit an applied one.
allowed-tools: Bash(npm run wrangler -- d1 migrations create *) Bash(npm run migrate:local) Write Read
---

# New D1 Migration

Create a new, ordered, checked-in migration. Never edit a migration that has already been applied.

## Steps
1. Confirm the change with the user in one line (table/column, and whether it's additive or destructive).
2. Run: `npm run wrangler -- d1 migrations create DB <short_snake_case_name>`. This creates the next-numbered file in `migrations/` (e.g. `0004_add_payee_index.sql`).
3. Write the SQL into that file:
   - Money columns → `INTEGER` (cents). Dates → `TEXT` (ISO). Match the conventions in `.claude/rules/money-and-dates.md`.
   - Include relevant `CHECK` constraints and `UNIQUE` indexes (e.g. `transactions.import_hash`, `budgets(month, category_id)`).
   - Prefer additive changes. SQLite can't drop/alter columns cleanly — if you must, use the create-new-table-copy-drop-rename pattern and say so explicitly.
4. Apply locally to verify: `npm run migrate:local`.
5. Tell the user it applies `--remote` at deploy time (`npm run deploy` runs it; friends get it on their next update). Do **not** apply `--remote` yourself unless asked.
6. Remind: the migration is checked into git as-is; further changes need a new migration.
