-- Budget model rework (Phase A).
--
-- Two ideas, both reusing what the app already has:
--
-- 1. budget_defaults — GENERAL targets that apply to EVERY month. The existing
--    `budgets` table keeps holding THIS-MONTH overrides (UNIQUE(month, category_id)).
--    Effective target for a month = budget_defaults[category] overridden by
--    budgets[month, category] when present.
--
-- 2. recurring_items.budget_exclude — recurring items (rent, subscriptions, …) are
--    the registry of committed/fixed costs. Each active monthly expense item now
--    auto-contributes its amount as a budget line for its category, so fixed costs
--    are not entered twice. A per-item flag opts one out of the budget.
--
-- There is deliberately NO fixed/flow/lumpy category tag: "committed" is derived
-- from having a recurring item, a manual target overrides it, and annual framing is
-- a per-line property (budget_defaults.period), not a category attribute.
--
-- The current 2026-07 targets were always meant as ongoing targets, so they move
-- into budget_defaults and are removed from `budgets` (they were not overrides).

CREATE TABLE budget_defaults (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL UNIQUE REFERENCES categories(id),
  amount INTEGER NOT NULL,                     -- cents; for period='annual' this is the yearly figure
  period TEXT NOT NULL DEFAULT 'monthly' CHECK (period IN ('monthly', 'annual'))
);

-- Move the existing ongoing targets into defaults, then drop them as month rows.
INSERT INTO budget_defaults (category_id, amount, period)
  SELECT category_id, amount, 'monthly' FROM budgets WHERE month = '2026-07';
DELETE FROM budgets WHERE month = '2026-07';

-- Opt a recurring item out of auto-feeding the monthly budget.
ALTER TABLE recurring_items ADD COLUMN budget_exclude INTEGER NOT NULL DEFAULT 0
  CHECK (budget_exclude IN (0, 1));
