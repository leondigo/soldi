-- Adjustment / off-book flag.
-- An `excluded` transaction STILL counts toward the account balance
-- (opening_balance + SUM(amount)), but is removed from ALL spending / income /
-- budget / analysis math — exactly like a transfer leg. It generalizes the
-- transfer exclusion to any single row: balance reconciliations, reimbursements,
-- one-offs the owner doesn't want polluting the stats.
--
-- A "balance adjustment" (from the Accounts → Reconcile button) is simply a
-- normal transaction with excluded = 1; there is no separate type.
ALTER TABLE transactions ADD COLUMN excluded INTEGER NOT NULL DEFAULT 0 CHECK (excluded IN (0, 1));

CREATE INDEX idx_transactions_excluded ON transactions(excluded);
