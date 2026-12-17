---
name: new-bank-adapter
description: Scaffold and implement a CSV import adapter for a specific bank. Use when adding support for a new bank's CSV export, or when building the owner's primary bank adapter against a real sample file.
allowed-tools: Write Read Bash(node *)
---

# New Bank CSV Adapter

Maps one bank's CSV export format to the internal transaction shape. Parsing only — categorization happens afterward via the rules engine.

## Prerequisite
- You need a **real sample CSV** from the bank. Do not guess the format. If none is provided, stop and ask for it (amounts can be anonymized; formatting must be real).

## Steps
1. Inspect the sample: delimiter (`;` common for German banks), encoding (ISO-8859-1 / Windows-1252 vs UTF-8), decimal format (`-12,50` comma), date format (`dd.MM.yyyy`), and which columns hold date / amount / description.
2. Create `src/import/adapters/<bank>.ts` exporting a function `(fileBytes) => InternalTransaction[]`.
3. In the adapter:
   - Decode bytes with the correct encoding before parsing.
   - Split on the right delimiter; skip header/footer rows.
   - Convert date → ISO `YYYY-MM-DD` (via `src/lib/dates.ts`).
   - Convert amount → integer cents, correct sign (via `src/lib/money.ts`). Expense negative, income positive.
   - Set `raw_description` = the original bank string **verbatim** (this feeds the rules engine and the dedupe hash).
   - **Ignore the bank's own category column entirely** (see `.claude/rules/categorization.md`).
4. Do NOT compute `import_hash` here — that's `src/import/dedupe.ts` (`sha256(account_id | date | amount | raw_description)`).
5. Register the adapter so the Import UI can select it.
6. Add a tiny fixture (a few anonymized rows) and verify parsing with `node`. Confirm decimal-comma, date, and encoding edge cases parse correctly.
7. If the format is unknown or one-off, point the user at the `generic.ts` column-mapping adapter instead of writing a new one.
