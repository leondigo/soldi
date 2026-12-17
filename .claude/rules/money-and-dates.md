---
paths:
  - src/**
  - web/**
  - migrations/**
---

# Money & Dates

## Money
- Store and compute all money as **integer cents** (`INTEGER` in D1). Never floats, never a decimal type.
- `amount` sign convention: **negative = expense, positive = income**.
- Parse user input (`-12,50`, `+80`, `4`) → cents at the boundary (import adapter, Telegram parser, form handler). Everywhere inside the app it is already cents.
- Format cents → display string (`−12,50 €`) only at the UI edge and in Telegram replies. Use one helper in `src/lib/money.ts`; do not hand-roll formatting elsewhere.
- Never round in the middle of a calculation. Sum cents, format once at the end.

## Dates
- Store dates as ISO strings: `YYYY-MM-DD`. Timestamps as ISO 8601. No epoch integers, no locale strings in the DB.
- Months are `YYYY-MM` (used by `budgets`, `allocations`, reports).
- German bank CSVs use `dd.MM.yyyy` — convert to ISO in the adapter, never store the German form.
- All date parsing/formatting goes through `src/lib/dates.ts`.

## Currency
- EUR only. The `currency` column exists for the future — do **not** write multi-currency conversion math.
