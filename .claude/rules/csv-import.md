---
paths:
  - src/import/**
  - src/routes/import.ts
---

# CSV Import

## Adapter pattern
- Each bank has an **adapter** in `src/import/adapters/` mapping that bank's export (delimiter, encoding, decimal format, column names, date format) to the internal transaction shape.
- Ship two adapters:
  1. **The owner's bank** — build this first, **against the real sample CSV**. Do not guess the format; wait for the file.
  2. **`generic.ts`** — a column-mapping fallback: the user maps columns manually in a preview UI. Used for any second bank.
- An adapter's job is parsing only. It outputs internal transactions; the rules engine categorizes them afterward.

## German formats — handle all of these
- Dates: `dd.MM.yyyy` → convert to ISO.
- Decimals: comma decimal separator (`-12,50`). Accept `.` too.
- Delimiter: often `;`.
- Encoding: may be ISO-8859-1 / Windows-1252, not UTF-8. Decode correctly or names/umlauts break.

## Dedupe
- `import_hash = sha256(account_id | source_line)` — the **verbatim CSV record**, never the
  parsed fields — stored `UNIQUE` on `transactions` (migration 0014). Hashing parsed fields
  means any change to parsing orphans every stored hash and the next import duplicates the
  ledger; a line cannot be reinterpreted. Keep the line in `transactions.source_line`.
- The occurrence index (`#1`, `#2`) is **per import batch**. Hash each file as its own batch.
- Rows whose hash already exists are **silently skipped and counted**. Re-uploading an overlapping CSV must never create duplicates.
- `source_line IS NULL` means "not from a CSV record" (pre-0014 rows, manual/telegram/recurring/sibling rows).
- **Never repair stored hashes without first checking every affected row is covered by an
  export you still hold** — a row present in no export cannot be bridged and will silently
  duplicate on the next import. (The owner's repair scripts are not published.)
- Bank dates: the adapter puts the **value date** in `date` and the clearing date in
  `booking_date` (audit-only, migration 0013).

## Flow
`upload → preview (parsed rows + dedupe count + rule-match preview) → confirm → insert → summary`.
Summary reads like: `"41 imported, 12 skipped as duplicates, 6 to Inbox"`.

## Cash withdrawals are transfers, not expenses
- ATM withdrawals in the bank CSV go to the **Cash withdrawal** category and are treated as a **transfer** to the `cash` account — not spending.
- Actual cash expenses arrive later via Telegram against the `cash` account.
- **Reports and budgets must exclude transfers** so cash isn't double-counted.
