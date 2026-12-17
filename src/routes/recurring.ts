import { Hono } from 'hono';
import type { Env } from '../types';
import { assertCents } from '../lib/money';
import { isIsoDate, isIsoMonth, currentMonth, todayIso } from '../lib/dates';
import {
  runRecurringEngine,
  parseSchedule,
  nextDue,
  isDue,
  monthlyEquivalent,
  type RecurringItem,
} from '../recurring/engine';

const recurring = new Hono<{ Bindings: Env }>();

const KINDS = ['expense', 'income', 'transfer', 'interest'] as const;

// GET /api/recurring — items + computed overview fields (next due, monthly cost, last posted).
recurring.get('/', async (c) => {
  const includeInactive = c.req.query('inactive') === '1';
  const { results } = await c.env.DB.prepare(
    `SELECT r.*, a.name AS account_name, a.interest_rate, a.interest_compound,
            a.interest_day AS account_interest_day,
            ta.name AS to_account_name, cat.name AS category_name,
            (SELECT MAX(t.date) FROM transactions t WHERE t.recurring_id = r.id) AS last_posted
     FROM recurring_items r
     JOIN accounts a ON a.id = r.account_id
     LEFT JOIN accounts ta ON ta.id = r.to_account_id
     LEFT JOIN categories cat ON cat.id = r.category_id
     ${includeInactive ? '' : 'WHERE r.active = 1'}
     ORDER BY r.active DESC, r.kind, r.name`
  ).all<RecurringItem & { interest_compound: 'monthly' | 'quarterly' | 'yearly' | null; account_interest_day: number | null }>();

  const today = todayIso();
  const items = results.map((r) => ({
    ...r,
    next_due: r.active ? nextDue(r, today, r.interest_compound, r.account_interest_day) : null,
    monthly_equivalent: monthlyEquivalent(r),
  }));

  // Subscriptions headline: monthly-equivalent total of active expense items.
  const monthlyExpenses = items
    .filter((i) => i.active && i.kind === 'expense' && i.monthly_equivalent !== null)
    .reduce((s, i) => s + Math.abs(i.monthly_equivalent!), 0);

  return c.json({ items, monthly_expenses: monthlyExpenses });
});

// POST /api/recurring — create an item.
// amount is SIGNED cents (negative expense, positive income); transfers take a
// positive magnitude; interest items carry no amount (computed at post time).
recurring.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: 'invalid JSON' }, 400);
  if (typeof body.name !== 'string' || body.name.trim() === '') return c.json({ error: 'name is required' }, 400);
  if (!KINDS.includes(body.kind)) return c.json({ error: `kind must be one of ${KINDS.join(', ')}` }, 400);
  if (!Number.isInteger(body.account_id)) return c.json({ error: 'account_id is required' }, 400);
  if (typeof body.start_date !== 'string' || !isIsoDate(body.start_date)) {
    return c.json({ error: 'start_date must be YYYY-MM-DD' }, 400);
  }
  if (body.end_date != null && (typeof body.end_date !== 'string' || !isIsoDate(body.end_date))) {
    return c.json({ error: 'end_date must be YYYY-MM-DD or null' }, 400);
  }

  const account = await c.env.DB.prepare('SELECT id, interest_rate FROM accounts WHERE id = ?')
    .bind(body.account_id)
    .first<{ id: number; interest_rate: number | null }>();
  if (!account) return c.json({ error: 'account not found' }, 404);

  let amount: number | null = null;
  let toAccountId: number | null = null;
  let schedule: string = body.schedule;

  if (body.kind === 'interest') {
    if (account.interest_rate === null) {
      return c.json({ error: 'account has no interest rate — set it on the Accounts screen first' }, 400);
    }
    // Timing comes from the account's compounding; schedule is a required column, so store a marker.
    schedule = 'monthly:1';
  } else {
    try {
      parseSchedule(schedule ?? '');
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
    try {
      amount = assertCents(body.amount, 'amount');
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
    if (body.kind === 'expense' && amount >= 0) return c.json({ error: 'expense amount must be negative cents' }, 400);
    if (body.kind === 'income' && amount <= 0) return c.json({ error: 'income amount must be positive cents' }, 400);
    if (body.kind === 'transfer') {
      if (amount <= 0) return c.json({ error: 'transfer amount must be positive cents' }, 400);
      if (!Number.isInteger(body.to_account_id)) return c.json({ error: 'to_account_id is required for transfers' }, 400);
      if (body.to_account_id === body.account_id) return c.json({ error: 'accounts must differ' }, 400);
      const to = await c.env.DB.prepare('SELECT id FROM accounts WHERE id = ?').bind(body.to_account_id).first();
      if (!to) return c.json({ error: 'to_account not found' }, 404);
      toAccountId = body.to_account_id;
    }
  }

  const categoryId = body.category_id ?? null;
  if (categoryId !== null) {
    const cat = await c.env.DB.prepare('SELECT id FROM categories WHERE id = ?').bind(categoryId).first();
    if (!cat) return c.json({ error: 'category not found' }, 404);
  }

  const autoPost = body.auto_post === 0 ? 0 : 1;
  const row = await c.env.DB.prepare(
    `INSERT INTO recurring_items (name, kind, account_id, to_account_id, category_id, amount, schedule, start_date, end_date, auto_post)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
  )
    .bind(
      body.name.trim(),
      body.kind,
      body.account_id,
      toAccountId,
      categoryId,
      amount,
      schedule,
      body.start_date,
      body.end_date ?? null,
      autoPost
    )
    .first();
  return c.json(row, 201);
});

recurring.patch('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  if (!Number.isInteger(id) || !body) return c.json({ error: 'bad request' }, 400);

  const sets: string[] = [];
  const binds: unknown[] = [];
  try {
    if (body.name !== undefined) {
      if (typeof body.name !== 'string' || body.name.trim() === '') throw new Error('name must be non-empty');
      sets.push('name = ?');
      binds.push(body.name.trim());
    }
    if (body.amount !== undefined) {
      const amount = body.amount === null ? null : assertCents(body.amount, 'amount');
      // Same sign rules as POST: without them an edit could turn a rent item
      // into monthly income and the engine would post it as such.
      if (amount !== null) {
        const item = await c.env.DB.prepare('SELECT kind FROM recurring_items WHERE id = ?')
          .bind(id)
          .first<{ kind: string }>();
        if (!item) return c.json({ error: 'recurring item not found' }, 404);
        if (item.kind === 'expense' && amount >= 0) throw new Error('expense amount must be negative cents');
        if (item.kind === 'income' && amount <= 0) throw new Error('income amount must be positive cents');
        if (item.kind === 'transfer' && amount <= 0) throw new Error('transfer amount must be positive cents');
      }
      sets.push('amount = ?');
      binds.push(amount);
    }
    if (body.schedule !== undefined) {
      parseSchedule(body.schedule);
      sets.push('schedule = ?');
      binds.push(body.schedule);
    }
    if (body.category_id !== undefined) {
      if (body.category_id !== null) {
        const cat = await c.env.DB.prepare('SELECT id FROM categories WHERE id = ?').bind(body.category_id).first();
        if (!cat) return c.json({ error: 'category not found' }, 404);
      }
      sets.push('category_id = ?');
      binds.push(body.category_id);
    }
    if (body.start_date !== undefined) {
      if (typeof body.start_date !== 'string' || !isIsoDate(body.start_date)) throw new Error('start_date must be YYYY-MM-DD');
      sets.push('start_date = ?');
      binds.push(body.start_date);
    }
    if (body.end_date !== undefined) {
      if (body.end_date !== null && (typeof body.end_date !== 'string' || !isIsoDate(body.end_date))) {
        throw new Error('end_date must be YYYY-MM-DD or null');
      }
      sets.push('end_date = ?');
      binds.push(body.end_date);
    }
    if (body.active !== undefined) {
      if (body.active !== 0 && body.active !== 1) throw new Error('active must be 0 or 1');
      sets.push('active = ?');
      binds.push(body.active);
    }
    if (body.auto_post !== undefined) {
      if (body.auto_post !== 0 && body.auto_post !== 1) throw new Error('auto_post must be 0 or 1');
      sets.push('auto_post = ?');
      binds.push(body.auto_post);
    }
    if (body.budget_exclude !== undefined) {
      if (body.budget_exclude !== 0 && body.budget_exclude !== 1) throw new Error('budget_exclude must be 0 or 1');
      sets.push('budget_exclude = ?');
      binds.push(body.budget_exclude);
    }
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  if (sets.length === 0) return c.json({ error: 'nothing to update' }, 400);

  const row = await c.env.DB.prepare(`UPDATE recurring_items SET ${sets.join(', ')} WHERE id = ? RETURNING *`)
    .bind(...binds, id)
    .first();
  if (!row) return c.json({ error: 'recurring item not found' }, 404);
  return c.json(row);
});

// DELETE — if the item has posted transactions, deactivate instead (they reference it).
recurring.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ error: 'bad request' }, 400);

  const used = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM transactions WHERE recurring_id = ?')
    .bind(id)
    .first<{ n: number }>();
  if ((used?.n ?? 0) > 0) {
    const row = await c.env.DB.prepare('UPDATE recurring_items SET active = 0 WHERE id = ? RETURNING id')
      .bind(id)
      .first();
    if (!row) return c.json({ error: 'recurring item not found' }, 404);
    return c.json({ ok: true, archived: true });
  }
  const result = await c.env.DB.prepare('DELETE FROM recurring_items WHERE id = ?').bind(id).run();
  if ((result.meta.changes ?? 0) === 0) return c.json({ error: 'recurring item not found' }, 404);
  return c.json({ ok: true, archived: false });
});

// GET /api/recurring/upcoming?month=YYYY-MM — active EXPENSE charges still due
// after today within the month, so the dashboard can show what's "still committed"
// (money that will leave but isn't in this month's spend yet). Only strictly-future
// dates are counted, so nothing already posted is double-counted.
//
// Two corrections keep "safe to spend after" honest:
//  - `in_budget`: an item feeding a budget line (it has a category and either
//    doesn't opt out, or the category has a manual target) is already reserved by
//    `budget − spent`. Only the rest may be subtracted again; `unbudgeted_total`.
//  - An `auto_post=0` item arrives as an ordinary imported row, often a few days
//    before its schedule. Once the category's untagged spend this month covers
//    every such item scheduled in it, its remaining dates are dropped — the
//    same clamp `untaggedFloorByMonth` applies to the forecast.
recurring.get('/upcoming', async (c) => {
  const month = c.req.query('month') ?? currentMonth();
  if (!isIsoMonth(month)) return c.json({ error: 'month must be YYYY-MM' }, 400);
  const today = todayIso();
  const [y, m] = month.split('-').map(Number);
  const dim = new Date(Date.UTC(y!, m!, 0)).getUTCDate();

  const [{ results: items }, { results: manual }, { results: untagged }] = await Promise.all([
    c.env.DB.prepare(
      `SELECT r.id, r.name, r.amount, r.schedule, r.start_date, r.end_date, r.auto_post,
              r.category_id, r.budget_exclude, cat.name AS category_name
       FROM recurring_items r
       LEFT JOIN categories cat ON cat.id = r.category_id
       WHERE r.active = 1 AND r.kind = 'expense'`
    ).all<{
      id: number; name: string; amount: number | null; schedule: string;
      start_date: string; end_date: string | null; auto_post: number;
      category_id: number | null; budget_exclude: number; category_name: string | null;
    }>(),
    c.env.DB.prepare(
      `SELECT category_id FROM budget_defaults
       UNION SELECT category_id FROM budgets WHERE month = ?`
    ).bind(month).all<{ category_id: number }>(),
    c.env.DB.prepare(
      `SELECT category_id, -SUM(amount) AS spent FROM spending
       WHERE substr(date, 1, 7) = ? AND gross_amount < 0
         AND recurring_id IS NULL AND category_id IS NOT NULL
       GROUP BY category_id`
    ).bind(month).all<{ category_id: number; spent: number }>(),
  ]);
  const manualCats = new Set(manual.map((r) => r.category_id));
  const untaggedBy = new Map(untagged.map((r) => [r.category_id, r.spent]));

  // Every date each item is due this month, past ones included.
  const dueDates = new Map<number, string[]>();
  const expectedByCat = new Map<number, number>();
  for (const it of items) {
    if (it.amount === null) continue;
    const dates: string[] = [];
    for (let d = 1; d <= dim; d++) {
      const date = `${month}-${String(d).padStart(2, '0')}`;
      if (date < it.start_date) continue;
      if (it.end_date && date > it.end_date) continue;
      if (isDue(it.schedule, date)) dates.push(date);
    }
    dueDates.set(it.id, dates);
    if (!it.auto_post && it.category_id != null) {
      expectedByCat.set(it.category_id, (expectedByCat.get(it.category_id) ?? 0) + Math.abs(it.amount) * dates.length);
    }
  }

  const out: {
    recurring_id: number; name: string; date: string; amount: number; auto_post: number;
    category_name: string | null; in_budget: boolean;
  }[] = [];
  let total = 0;
  let unbudgeted = 0;
  for (const it of items) {
    if (it.amount === null) continue;
    const cid = it.category_id;
    if (!it.auto_post && cid != null && (untaggedBy.get(cid) ?? 0) >= (expectedByCat.get(cid) ?? 0)) continue;
    const inBudget = cid != null && (it.budget_exclude === 0 || manualCats.has(cid));
    const amt = Math.abs(it.amount);
    for (const date of dueDates.get(it.id) ?? []) {
      if (date <= today) continue; // only what hasn't happened yet
      out.push({ recurring_id: it.id, name: it.name, date, amount: amt, auto_post: it.auto_post, category_name: it.category_name, in_budget: inBudget });
      total += amt;
      if (!inBudget) unbudgeted += amt;
    }
  }
  out.sort((a, b) => a.date.localeCompare(b.date));
  return c.json({ month, today, items: out, total, unbudgeted_total: unbudgeted });
});

// POST /api/recurring/run — run the engine now (same code the daily cron runs),
// plus a rescan: dismissed suggestions come back. Only the manual button does
// this; the cron calls runRecurringEngine() directly and leaves dismissals alone.
recurring.post('/run', async (c) => {
  const result = await runRecurringEngine(c.env.DB, todayIso());
  const cleared = await c.env.DB.prepare('DELETE FROM recurring_suggestion_dismissals').run();
  return c.json({ ...result, dismissals_cleared: cleared.meta.changes ?? 0 });
});

// Payee/name matching for the suggestion scan. Bank payees are noisy
// ("NETFLIX INTERNATIONAL B.V." vs a recurring item called "Netflix"), so
// comparison is on a squashed form and a containment test — anything shorter
// than 4 characters must match exactly, or "Aldi" would swallow "Aldi Süd".
function normalizePayee(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9äöüß]+/g, ' ')
    .trim();
}

function sameThing(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < 4) return false;
  return long.includes(short);
}

// GET /api/recurring/suggestions — deterministic "looks like a subscription"
// scan over imported expenses: same payee, ≥3 hits, ~monthly cadence, stable
// amount, not already tracked, not dismissed. No LLM — plain arithmetic.
recurring.get('/suggestions', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT COALESCE(payee, raw_description) AS payee,
            COUNT(*) AS n,
            MIN(date) AS first_date, MAX(date) AS last_date,
            MIN(-amount) AS min_amount, MAX(-amount) AS max_amount,
            CAST(AVG(-amount) AS INTEGER) AS avg_amount,
            SUM(CASE WHEN recurring_id IS NOT NULL THEN 1 ELSE 0 END) AS n_recurring
     FROM spending
     WHERE gross_amount < 0 AND source = 'import'
     GROUP BY COALESCE(payee, raw_description)
     HAVING n >= 3`
  ).all<{
    payee: string;
    n: number;
    first_date: string;
    last_date: string;
    min_amount: number;
    max_amount: number;
    avg_amount: number;
    n_recurring: number;
  }>();

  // Already tracked, three ways: a row of the group was posted by the engine,
  // the payee matches a recurring item's name, or the owner dismissed it.
  const { results: existing } = await c.env.DB.prepare(
    'SELECT name FROM recurring_items'
  ).all<{ name: string }>();
  const tracked = existing.map((r) => normalizePayee(r.name)).filter(Boolean);
  const { results: dismissedRows } = await c.env.DB.prepare(
    'SELECT payee FROM recurring_suggestion_dismissals'
  ).all<{ payee: string }>();
  const dismissed = new Set(dismissedRows.map((r) => r.payee));

  const suggestions = results
    .filter((r) => {
      if (r.n_recurring > 0) return false;
      if (dismissed.has(r.payee)) return false;
      const norm = normalizePayee(r.payee);
      if (tracked.some((t) => sameThing(t, norm))) return false;
      const spanDays = (Date.parse(r.last_date) - Date.parse(r.first_date)) / 86400000;
      const interval = spanDays / (r.n - 1);
      if (interval < 25 || interval > 35) return false; // ~monthly only
      const spread = r.max_amount - r.min_amount;
      return spread <= Math.max(r.avg_amount * 0.15, 100); // stable amount (≤15% or ≤1€)
    })
    .map((r) => ({
      payee: r.payee,
      count: r.n,
      avg_amount: r.avg_amount,
      last_date: r.last_date,
      suggested_day: Number(r.last_date.slice(8, 10)),
    }))
    .sort((a, b) => b.avg_amount - a.avg_amount);

  return c.json({ suggestions });
});

// POST /api/recurring/suggestions/dismiss — hide one suggestion. Not permanent:
// "Run engine now" clears every dismissal (see migration 0011).
recurring.post('/suggestions/dismiss', async (c) => {
  const body = await c.req.json<{ payee?: unknown }>().catch(() => ({}) as { payee?: unknown });
  const payee = typeof body.payee === 'string' ? body.payee.trim() : '';
  if (!payee) return c.json({ error: 'payee required' }, 400);
  await c.env.DB.prepare(
    `INSERT INTO recurring_suggestion_dismissals (payee, dismissed_at) VALUES (?, ?)
     ON CONFLICT(payee) DO UPDATE SET dismissed_at = excluded.dismissed_at`
  )
    .bind(payee, todayIso())
    .run();
  return c.json({ ok: true });
});

export default recurring;
