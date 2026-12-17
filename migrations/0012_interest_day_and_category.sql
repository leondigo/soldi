-- Interest becomes a fully self-describing property of the ACCOUNT.
--
-- Until now interest silently posted on the 1st and landed uncategorized in the
-- Inbox every period. Two fields were missing: WHEN the bank actually pays it,
-- and WHAT it should be filed as. With both, filling in an account's interest is
-- the whole setup — nothing to categorize by hand, month after month.

-- Day of the month the interest lands. Quarterly pays this day in Jan/Apr/Jul/Oct,
-- yearly this day in January. Clamped to the month's length at read time, so 31
-- is safe in February. Defaults to 1, which is what the old code hardcoded.
ALTER TABLE accounts ADD COLUMN interest_day INTEGER NOT NULL DEFAULT 1
  CHECK (interest_day BETWEEN 1 AND 31);

-- The category auto-accrued interest is filed under. A flag rather than an id on
-- accounts, mirroring `categories.is_advance`: the owner can rename it, move it
-- between groups or re-point it at a different category without anything in the
-- engine having to know.
ALTER TABLE categories ADD COLUMN is_interest INTEGER NOT NULL DEFAULT 0
  CHECK (is_interest IN (0, 1));

-- Like `anticipi` in 0010 this category is STRUCTURAL — accrual files rows under
-- it on every database. Group 1 is "Entrate" (income) on the owner's database; on a
-- bare one 0010 has already guaranteed at least one group exists, so MIN(id) always
-- resolves. Never hardcode the 1: on a fresh D1 it is a dangling FK.
INSERT INTO categories (group_id, name, kind, is_interest, sort_order)
VALUES (
  COALESCE(
    (SELECT id FROM category_groups WHERE name = 'Entrate'),
    (SELECT MIN(id) FROM category_groups)
  ), 'interessi', 'income', 1, 0);

-- At most one category can be the interest category.
CREATE UNIQUE INDEX idx_categories_is_interest ON categories(is_interest) WHERE is_interest = 1;
