-- Reimbursements & advances (Phase 9).
--
-- Two situations the ledger previously had no word for:
--
--   1. You pay an €80 bill for four people. €60 of it was never your spending —
--      it is a short-term loan that comes back in cash and by bank transfer,
--      possibly weeks later.
--   2. You buy a €40 jacket and return it a month later.
--
-- Both are "money left the account but was not consumption". Booking them as
-- spending inflates category totals; booking the money coming back as income
-- inflates income. Net worth stayed right, every category total was a lie.
--
-- ---------------------------------------------------------------------------
-- 1. offsets_id — a transaction that UNDOES another transaction
-- ---------------------------------------------------------------------------
-- The third member of a family the schema already has: `transfer_group` links
-- the two legs of a transfer, `split_group` links the parts of one purchase,
-- `offsets_id` links a repayment to what it repays.
--
-- Semantics (enforced in src/routes/transactions.ts + advances.ts):
--   * an offset row is NEVER income — it is an undo, not earnings;
--   * it reduces its target's spending at the TARGET's date and category, not
--     its own. An €80 bill on Apr 3 reads €20 in April whether the last €20
--     arrives on Apr 4 or Jun 12. Closed months can therefore move — that is
--     deliberate: April's real cost is only known once everyone has settled;
--   * both rows still count fully toward account balances. Real money moved
--     both ways. (Same split `excluded` already makes — see 0006.)
--   * an offset must have the opposite sign to its target, offsets on one row
--     may not exceed the target's amount, an offset cannot itself be offset,
--     and it carries no category (its identity is the link).
--
-- Because splits are sibling ROWS rather than a parent with children (see 0009),
-- "offset a split part" and "offset a row" are the same operation. No special case.
ALTER TABLE transactions ADD COLUMN offsets_id INTEGER REFERENCES transactions(id);

CREATE INDEX idx_transactions_offsets ON transactions(offsets_id);

-- ---------------------------------------------------------------------------
-- 2. is_advance — categories that are money out but NOT consumption
-- ---------------------------------------------------------------------------
-- The €80 bill is split (existing machinery) into €20 `bere` + €60 `anticipi`.
-- Rows in an advance category are dropped from all spending/budget/analysis math
-- the moment they are created, so the category total is honest on day one rather
-- than after everyone settles. What is still owed = advance rows minus the
-- offsets against them; it surfaces as an asset on Net worth, because otherwise
--     Δbalance = income − expenses − Δoutstanding
-- would not tie out and the app would look broken.
--
-- Deliberately a category flag, NOT an account. A transfer leg cannot reference
-- WHICH advance it settles, so an `anticipi` account would give only an aggregate
-- balance and lose per-person, per-bill and partial settlement.
ALTER TABLE categories ADD COLUMN is_advance INTEGER NOT NULL DEFAULT 0 CHECK (is_advance IN (0, 1));

-- `anticipi` is STRUCTURAL, not taxonomy: the offsets engine and the Net worth
-- outstanding-advances asset both need a category flagged is_advance to exist on
-- every database, seeded or bare. On a database carrying the owner's taxonomy the
-- lookup below finds his group; on a fresh one there are no groups at all, so make
-- one first. Without this the whole migration chain dies here on an empty D1 with
-- NOT NULL constraint failed: categories.group_id. See DECISIONS.md § phase 17.
INSERT INTO category_groups (name, sort_order)
  SELECT 'Finance & other', 7 WHERE NOT EXISTS (SELECT 1 FROM category_groups);

INSERT INTO categories (group_id, name, kind, is_advance, sort_order)
VALUES (
  COALESCE(
    (SELECT id FROM category_groups WHERE name = 'Finanze & varie'),
    (SELECT MIN(id) FROM category_groups)
  ), 'anticipi', 'expense', 1, 900);

-- ---------------------------------------------------------------------------
-- 3. The `spending` view — one definition of "what counts"
-- ---------------------------------------------------------------------------
-- ~20 queries across budgets, reports, forecast, telegram and recurring each
-- repeated `WHERE transfer_group IS NULL AND excluded = 0`. Adding offset
-- netting to each by hand is how one of them ends up subtly wrong forever, so
-- the rule now lives in exactly one place. Those queries select FROM spending
-- and drop their WHERE clauses.
--
-- `amount`       — net of offsets. This is what you actually spent.
-- `gross_amount` — the original signed amount. Sign classification (expense vs
--                  income) must use THIS: a fully refunded €40 nets to zero but
--                  is still an expense row, not €0 of income.
CREATE VIEW spending AS
SELECT t.id,
       t.account_id,
       t.date,
       t.category_id,
       t.payee,
       t.raw_description,
       t.notes,
       t.source,
       t.recurring_id,
       t.split_group,
       t.amount AS gross_amount,
       t.amount + COALESCE(o.offset_sum, 0) AS amount
FROM transactions t
LEFT JOIN (
  SELECT offsets_id, SUM(amount) AS offset_sum
  FROM transactions
  WHERE offsets_id IS NOT NULL
  GROUP BY offsets_id
) o ON o.offsets_id = t.id
LEFT JOIN categories c ON c.id = t.category_id
WHERE t.transfer_group IS NULL      -- movement between your own accounts
  AND t.excluded = 0                -- manually flagged out (reconcile adjustments)
  AND t.offsets_id IS NULL          -- an undo is not spending or income itself
  AND COALESCE(c.is_advance, 0) = 0; -- a loan is not consumption
