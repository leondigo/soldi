---
paths:
  - src/routes/budgets.ts
  - web/**
---

# Budgets

A `settings.budget_mode` flag switches the Budget screen between two modes: `'targets'` (launch) and `'envelope'` (later). Build both schemas now; ship envelope UI in Phase 5.

## Mode 1 — Monthly targets (launch mode)
- Per category, per month (`budgets` table, `UNIQUE(month, category_id)`): a target in cents.
- "Copy last month" one-tap action.
- Budget screen (current month, per category): `spent / target` with a progress bar and color state — ok / >80% / over.
- Unbudgeted categories listed below with their spend.

## Mode 2 — Envelope (schema-ready now, UI later)
- Money is assigned to `allocations` (`UNIQUE(month, category_id)`) from actual account balances.
- "To be assigned" = liquid balance − sum(allocations).
- Overspend in an envelope must be covered by moving allocation from another envelope.
- **Build the `allocations` table and the balance math now**, even before the UI.

## Budget math — invariant
- Counts **expenses only**. **Excludes transfers** (e.g. cash-withdrawal transfers — see `csv-import.md`). Never let a transfer inflate spending.
