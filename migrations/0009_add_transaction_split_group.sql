-- Split transactions.
--
-- One purchase that belongs to several categories (€35 at Amazon = €20 sport +
-- €15 shopping) is stored as N *real sibling transaction rows* sharing a
-- `split_group` UUID — mirroring how `transfer_group` links the two legs of a
-- transfer. Each part is an ordinary transaction with its own amount, category
-- and notes.
--
-- Why siblings and not a parent + children table: every spending query in the
-- app (budgets, reports, heatmap, telegram /month, recurring suggestions) already
-- sums `transactions.amount` grouped by `category_id`. Sibling rows make splits
-- work everywhere with ZERO query changes. A parent row would have to be filtered
-- out of ~10 places, and any one that was missed would double-count the money.
--
-- Invariants:
--   * all parts share date, account_id, payee and sign;
--   * SUM(amount) over a split_group == the original transaction's amount;
--   * `import_hash` / `recurring_id` stay on the first part only (import_hash is
--     UNIQUE and re-import dedupe must keep working after a row is split);
--   * a split_group with a single remaining row is not a split — the column is
--     cleared (see the DELETE handler in src/routes/transactions.ts).
--
-- Unlike a transfer, a split is NOT excluded from spending math: the parts ARE
-- the spending.
ALTER TABLE transactions ADD COLUMN split_group TEXT;

CREATE INDEX idx_transactions_split ON transactions(split_group);
