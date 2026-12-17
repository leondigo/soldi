import { Hono } from 'hono';
import type { Env } from '../types';
import { assertCents } from '../lib/money';
import { isIsoMonth, currentMonth } from '../lib/dates';
import {
  forecastMonth,
  categoryStats,
  habitStats,
  scheduledRecurringForMonth,
  MIN_HABIT,
} from '../forecast/engine';
import { usualFor } from '../forecast/usual';
import type { RecurringItem } from '../recurring/engine';

const budgets = new Hono<{ Bindings: Env }>();

type CatMeta = {
  id: number;
  name: string;
  group_name: string;
  group_sort: number;
  cat_sort: number;
};

type SchedItem = RecurringItem & {
  interest_rate: number | null;
  interest_compound: 'monthly' | 'quarterly' | 'yearly' | null;
  interest_day: number;
};

/** A GENERAL target is monthly-equivalent: annual figures spread across 12 months. */
function monthlyEquivalent(amount: number, period: 'monthly' | 'annual'): number {
  return period === 'annual' ? Math.round(amount / 12) : amount;
}

// GET /api/budgets?month=YYYY-MM — budget lines joined with actual spending.
//
// A line is either MANUAL (a target you set) or RECURRING (auto-fed from a
// recurring item's amount for its category). A manual target always wins over
// the recurring auto-figure for the same category. Manual effective target =
// GENERAL default (budget_defaults) overridden by a THIS-MONTH row (budgets).
// Spending reads the `spending` view: expenses only, already net of refunds and
// reimbursements, with transfers, excluded rows and advances dropped — invariant.
//
// The headline is PLAN vs REALITY, never a forecast. Income projects badly by
// construction — it arrives in two or three lumps a month, so a run-rate reads
// "€1400 in 14 days → €3000" every time the big one lands early — and a wrong
// income number poisoned every figure derived from it. The plan side uses
// `usualFor` (the app-wide "usual": a median of the last 6 full months), the reality side uses actuals. The
// forecast still rides along per category as the projected tick on a meter,
// where being a little wrong is harmless.
budgets.get('/', async (c) => {
  const month = c.req.query('month') ?? currentMonth();
  if (!isIsoMonth(month)) return c.json({ error: 'month must be YYYY-MM' }, 400);

  const [defaults, overrides, spentRows, cats, recItems, baseline, forecast, habits, usual, totals] =
    await Promise.all([
      c.env.DB.prepare(
        `SELECT category_id, amount, period FROM budget_defaults`
      ).all<{ category_id: number; amount: number; period: 'monthly' | 'annual' }>(),
      c.env.DB.prepare(
        `SELECT category_id, amount FROM budgets WHERE month = ?`
      ).bind(month).all<{ category_id: number; amount: number }>(),
      c.env.DB.prepare(
        `SELECT t.category_id AS category_id, -SUM(t.amount) AS spent, COUNT(*) AS count
         FROM spending t
         WHERE substr(t.date, 1, 7) = ? AND t.gross_amount < 0 AND t.category_id IS NOT NULL
         GROUP BY t.category_id`
      ).bind(month).all<{ category_id: number; spent: number; count: number }>(),
      c.env.DB.prepare(
        `SELECT c.id AS id, c.name AS name, g.name AS group_name,
                g.sort_order AS group_sort, c.sort_order AS cat_sort
         FROM categories c JOIN category_groups g ON g.id = c.group_id
         WHERE c.archived = 0`
      ).all<CatMeta>(),
      // Active expense recurring items that opt into the budget, with their account
      // interest fields (scheduledRecurringForMonth wants the full shape).
      c.env.DB.prepare(
        `SELECT r.*, a.interest_rate, a.interest_compound, a.interest_day
         FROM recurring_items r JOIN accounts a ON a.id = r.account_id
         WHERE r.active = 1 AND r.kind = 'expense' AND r.budget_exclude = 0 AND r.category_id IS NOT NULL`
      ).all<SchedItem>(),
      // Per-category AVERAGE (the forecast baseline) — shown as "avg", not "usual".
      categoryStats(c.env.DB, month),
      // Per-category projected end-of-month spend (the tick on each meter).
      forecastMonth(c.env.DB, month),
      // Longer, recency-weighted window: "am I paying for this every month?"
      habitStats(c.env.DB, month),
      usualFor(c.env.DB, month),
      // Month reality, in one pass. Uncategorized spend is pulled out because it
      // has no target by definition and must land in the unbudgeted bucket for
      // the three-part split below to close.
      c.env.DB.prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN gross_amount > 0 THEN amount ELSE 0 END), 0) AS income,
           COALESCE(SUM(CASE WHEN gross_amount < 0 THEN -amount ELSE 0 END), 0) AS expense,
           COALESCE(SUM(CASE WHEN gross_amount < 0 AND category_id IS NULL THEN -amount ELSE 0 END), 0) AS uncat,
           COALESCE(SUM(CASE WHEN gross_amount < 0 AND category_id IS NULL THEN 1 ELSE 0 END), 0) AS uncat_count
         FROM spending WHERE substr(date, 1, 7) = ?`
      ).bind(month).first<{ income: number; expense: number; uncat: number; uncat_count: number }>(),
    ]);

  const meta = new Map(cats.results.map((r) => [r.id, r]));
  const defaultBy = new Map(defaults.results.map((r) => [r.category_id, r]));
  const overrideBy = new Map(overrides.results.map((r) => [r.category_id, r.amount]));
  const spentBy = new Map(spentRows.results.map((r) => [r.category_id, r]));
  const projected = new Map(forecast.by_category.map((r) => [r.category_id, r.expected]));

  // Per-category recurring expense scheduled for this month (magnitude, positive).
  const sched = scheduledRecurringForMonth(recItems.results, month);
  const recByCat = new Map<number, number>();
  const recIdsByCat = new Map<number, number[]>();
  for (const [cid, net] of sched.byCategory) {
    if (net < 0) recByCat.set(cid, -net);
  }
  for (const it of recItems.results) {
    if (it.category_id != null && recByCat.has(it.category_id)) {
      const arr = recIdsByCat.get(it.category_id) ?? [];
      arr.push(it.id);
      recIdsByCat.set(it.category_id, arr);
    }
  }

  // A category is a manual line if it has a general default or a this-month override;
  // otherwise, if a recurring item feeds it, it's a recurring line.
  const manualIds = new Set<number>([...defaultBy.keys(), ...overrideBy.keys()]);
  const budgetedIds = new Set<number>([...manualIds, ...recByCat.keys()]);

  const baseRow = (id: number) => {
    const m = meta.get(id);
    return {
      category_id: id,
      category_name: m?.name ?? String(id),
      group_name: m?.group_name ?? '',
      spent: spentBy.get(id)?.spent ?? 0,
      projected: projected.get(id) ?? spentBy.get(id)?.spent ?? 0,
      baseline: Math.round(baseline.get(id)?.mean ?? 0),
      group_sort: m?.group_sort ?? 0,
      cat_sort: m?.cat_sort ?? 0,
    };
  };

  const budgetRows = [...budgetedIds]
    .map((id) => {
      const def = defaultBy.get(id);
      const override = overrideBy.get(id);
      if (manualIds.has(id)) {
        const scope: 'general' | 'month' = override != null ? 'month' : 'general';
        const period = def?.period ?? 'monthly';
        const target = override != null ? override : def!.amount;
        return {
          ...baseRow(id),
          source: 'manual' as const,
          scope,
          period,
          target,
          monthly_equivalent: scope === 'month' ? target : monthlyEquivalent(target, period),
          recurring_ids: [] as number[],
        };
      }
      // recurring-fed line
      const amt = recByCat.get(id)!;
      return {
        ...baseRow(id),
        source: 'recurring' as const,
        scope: 'general' as const,
        period: 'monthly' as const,
        target: amt,
        monthly_equivalent: amt,
        recurring_ids: recIdsByCat.get(id) ?? [],
      };
    })
    .sort((a, b) => a.group_sort - b.group_sort || a.cat_sort - b.cat_sort || a.category_name.localeCompare(b.category_name));

  // ── Unbudgeted: what you actually spent this month outside the plan ────────
  // Money already gone, no forecast. Uncategorized rows join as one synthetic
  // line (category_id null) so `unbudgeted_spend` really is ALL untargeted spend
  // and the three-part split below sums exactly.
  const unbudgeted: {
    category_id: number | null;
    category_name: string;
    group_name: string;
    spent: number;
    count: number;
  }[] = [...spentBy.keys()]
    .filter((id) => !budgetedIds.has(id))
    .map((id) => {
      const m = meta.get(id);
      const row = spentBy.get(id)!;
      return {
        category_id: id,
        category_name: m?.name ?? String(id),
        group_name: m?.group_name ?? '',
        spent: row.spent,
        count: row.count,
      };
    })
    .filter((r) => r.spent > 0);

  const uncat = totals?.uncat ?? 0;
  if (uncat > 0) {
    unbudgeted.push({
      category_id: null,
      category_name: 'Uncategorised',
      group_name: '',
      spent: uncat,
      count: totals?.uncat_count ?? 0,
    });
  }
  unbudgeted.sort((a, b) => b.spent - a.spent);

  // ── Habits with no target: the standing costs you never named ─────────────
  // A different question from "unbudgeted": this one looks BACK over a long,
  // recency-weighted window, so a category you pay every month shows up even in
  // a month you happen not to have paid it yet.
  const habitRows = [...habits.entries()]
    .filter(([id, h]) => !budgetedIds.has(id) && h.mean >= MIN_HABIT && h.active >= 3)
    .map(([id, h]) => {
      const m = meta.get(id);
      return {
        category_id: id,
        category_name: m?.name ?? String(id),
        group_name: m?.group_name ?? '',
        usual: h.mean,
        months_active: h.active,
        window: h.window,
        last_month: h.last_month,
        spent: spentBy.get(id)?.spent ?? 0,
      };
    })
    .sort((a, b) => b.usual - a.usual);

  // ── The plan, and how reality diverged from it ────────────────────────────
  // Identity, always exact:
  //   spent − budgeted = unbudgeted_spend + overspend − underspend
  // Three numbers that each name a different fix: categorise it or give it a
  // target, rein it in, or nothing — you simply haven't spent it yet.
  const budgeted = budgetRows.reduce((s, r) => s + r.monthly_equivalent, 0);
  const income = totals?.income ?? 0;
  const spent = totals?.expense ?? 0;
  const plan = {
    budgeted,
    usual_income: usual.income,
    /** The months the median was taken over — so the number can show its work. */
    usual_income_months: usual.income_months,
    expected_net: usual.income - budgeted,
    income,
    spent,
    actual_net: income - spent,
    /** Forecast end-of-month spend. The Budget page never shows it; the Dashboard
        reads it from here so the two tabs can never disagree about the number. */
    projected_spend: forecast.expenses.expected,
    /** Positive = over budget. */
    over_budget: spent - budgeted,
    unbudgeted_spend: unbudgeted.reduce((s, r) => s + r.spent, 0),
    overspend: budgetRows.reduce((s, r) => s + Math.max(0, r.spent - r.monthly_equivalent), 0),
    underspend: budgetRows.reduce((s, r) => s + Math.max(0, r.monthly_equivalent - r.spent), 0),
  };

  return c.json({ month, budgets: budgetRows, unbudgeted, habits: habitRows, plan });
});

// PUT /api/budgets — upsert one target. amount 0 deletes.
//   { category_id, amount, scope: 'general', period? }              → budget_defaults (every month)
//   { category_id, amount, scope: 'month', month }                  → budgets (this month only)
// scope defaults to 'month' for backward compatibility.
budgets.put('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: 'invalid JSON' }, 400);
  if (!Number.isInteger(body.category_id)) return c.json({ error: 'category_id is required' }, 400);

  const scope: 'general' | 'month' = body.scope === 'general' ? 'general' : 'month';
  if (scope === 'month' && (typeof body.month !== 'string' || !isIsoMonth(body.month))) {
    return c.json({ error: 'month must be YYYY-MM for a this-month target' }, 400);
  }
  const period: 'monthly' | 'annual' = body.period === 'annual' ? 'annual' : 'monthly';

  let amount: number;
  try {
    amount = assertCents(body.amount, 'amount');
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  if (amount < 0) return c.json({ error: 'amount must be >= 0' }, 400);

  const cat = await c.env.DB.prepare('SELECT id FROM categories WHERE id = ?').bind(body.category_id).first();
  if (!cat) return c.json({ error: 'category not found' }, 404);

  if (scope === 'general') {
    if (amount === 0) {
      await c.env.DB.prepare('DELETE FROM budget_defaults WHERE category_id = ?').bind(body.category_id).run();
      return c.json({ ok: true, deleted: true, scope });
    }
    const row = await c.env.DB.prepare(
      `INSERT INTO budget_defaults (category_id, amount, period) VALUES (?, ?, ?)
       ON CONFLICT (category_id) DO UPDATE SET amount = excluded.amount, period = excluded.period
       RETURNING *`
    ).bind(body.category_id, amount, period).first();
    return c.json({ ...row, scope });
  }

  if (amount === 0) {
    await c.env.DB.prepare('DELETE FROM budgets WHERE month = ? AND category_id = ?')
      .bind(body.month, body.category_id)
      .run();
    return c.json({ ok: true, deleted: true, scope });
  }

  const row = await c.env.DB.prepare(
    `INSERT INTO budgets (month, category_id, amount) VALUES (?, ?, ?)
     ON CONFLICT (month, category_id) DO UPDATE SET amount = excluded.amount
     RETURNING *`
  )
    .bind(body.month, body.category_id, amount)
    .first();
  return c.json({ ...row, scope });
});

// NOTE: there is deliberately no "copy last month" endpoint. `budget_defaults`
// (scope 'general') carries targets forward by construction; the `budgets` table
// now only holds single-month overrides, which are not meant to be copied.

export default budgets;
