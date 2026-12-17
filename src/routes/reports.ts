import { Hono } from 'hono';
import type { Env } from '../types';
import { isIsoDate, isIsoMonth, currentMonth, todayIso } from '../lib/dates';
import { fullMonthsIn, monthsIn, previousPeriod, type Period } from '../lib/periods';
import { fixedVsVariable, ledgerStartMonth } from '../forecast/engine';
import { median, usualFor, usualMonths } from '../forecast/usual';

const reports = new Hono<{ Bindings: Env }>();

function daysInIsoMonth(ym: string): number {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y!, m!, 0)).getUTCDate();
}

// GET /api/reports/summary?month=YYYY-MM — dashboard numbers for one month.
// Everything here reads the `spending` view, which is the single definition of
// what counts: transfers, excluded rows, offset rows and advance (loan) rows are
// dropped, and each row is already net of its offsets. Sign classification uses
// gross_amount so a fully refunded expense stays an expense worth 0.
reports.get('/summary', async (c) => {
  const month = c.req.query('month') ?? currentMonth();
  if (!isIsoMonth(month)) return c.json({ error: 'month must be YYYY-MM' }, 400);

  const [totals, byCategory, incomeByCategory, uncategorized] = await Promise.all([
    c.env.DB.prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN gross_amount < 0 THEN amount ELSE 0 END), 0) AS expenses,
         COALESCE(SUM(CASE WHEN gross_amount > 0 THEN amount ELSE 0 END), 0) AS income
       FROM spending
       WHERE substr(date, 1, 7) = ?`
    ).bind(month).first(),
    c.env.DB.prepare(
      `SELECT c.id AS category_id, c.name AS category_name, g.name AS group_name,
              SUM(t.amount) AS total, COUNT(*) AS count
       FROM spending t
       JOIN categories c ON c.id = t.category_id
       JOIN category_groups g ON g.id = c.group_id
       WHERE substr(t.date, 1, 7) = ? AND t.gross_amount < 0
       GROUP BY c.id ORDER BY total ASC`
    ).bind(month).all(),
    // Income by source: same shape, positive amounts. total is positive here.
    c.env.DB.prepare(
      `SELECT c.id AS category_id, c.name AS category_name, g.name AS group_name,
              SUM(t.amount) AS total, COUNT(*) AS count
       FROM spending t
       JOIN categories c ON c.id = t.category_id
       JOIN category_groups g ON g.id = c.group_id
       WHERE substr(t.date, 1, 7) = ? AND t.gross_amount > 0
       GROUP BY c.id ORDER BY total DESC`
    ).bind(month).all(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM spending WHERE category_id IS NULL`
    ).first<{ n: number }>(),
  ]);

  return c.json({
    month,
    expenses: (totals as { expenses: number }).expenses,
    income: (totals as { income: number }).income,
    by_category: byCategory.results,
    income_by_category: incomeByCategory.results,
    uncategorized_count: uncategorized?.n ?? 0,
  });
});

// GET /api/reports/cumulative?month=YYYY-MM — cumulative expense curve for the
// month, plus the "usual" curve: the day-by-day median of the usual months.
// Powers the dashboard "spending pace vs usual" line. Transfers/excluded dropped.
reports.get('/cumulative', async (c) => {
  const month = c.req.query('month') ?? currentMonth();
  if (!isIsoMonth(month)) return c.json({ error: 'month must be YYYY-MM' }, 400);

  // The app-wide "usual" months (usual.ts): up to 6 full months before, trimmed
  // at the ledger start. A month in there with no spending is a flat zero curve.
  const priors = await usualMonths(c.env.DB, month);
  const from = priors[0] ?? month;

  const { results } = await c.env.DB.prepare(
    `SELECT substr(date, 1, 7) AS month, CAST(substr(date, 9, 2) AS INTEGER) AS day,
            -SUM(amount) AS spent
     FROM spending
     WHERE substr(date, 1, 7) >= ? AND substr(date, 1, 7) <= ? AND gross_amount < 0
     GROUP BY month, day`
  ).bind(from, month).all<{ month: string; day: number; spent: number }>();

  const byMonth = new Map<string, Map<number, number>>();
  for (const r of results) {
    let mm = byMonth.get(r.month);
    if (!mm) { mm = new Map(); byMonth.set(r.month, mm); }
    mm.set(r.day, r.spent);
  }

  // cumulative spend for month `ym` on each day 1..upto (days beyond its length repeat the total)
  function cumulative(ym: string, upto: number): number[] {
    const mm = byMonth.get(ym) ?? new Map<number, number>();
    const len = daysInIsoMonth(ym);
    const out: number[] = [];
    let acc = 0;
    for (let d = 1; d <= upto; d++) {
      if (d <= len) acc += mm.get(d) ?? 0;
      out.push(acc);
    }
    return out;
  }

  const daysInMonth = daysInIsoMonth(month);
  const isCur = month === currentMonth();
  const todayDay = Math.min(isCur ? Number(todayIso().slice(8, 10)) : daysInMonth, daysInMonth);

  const thisMonth = cumulative(month, todayDay);

  // "usual" = the MEDIAN of the prior curves, day by day — same definition as
  // every other "vs usual" in the app.
  const priorCurves = priors.map((p) => cumulative(p, daysInMonth));
  const usual: number[] = [];
  if (priorCurves.length) {
    for (let d = 0; d < daysInMonth; d++) usual.push(median(priorCurves.map((curve) => curve[d]!)));
  }

  return c.json({
    month,
    days_in_month: daysInMonth,
    today_day: todayDay,
    this_month: thisMonth, // index 0 = day 1, length = today_day
    usual, // length = days_in_month, or [] when no prior history
    usual_months: priors.length,
  });
});

// GET /api/reports/usual?month=YYYY-MM — the app-wide "usual" for one month: the
// median of the 6 full months before it (see forecast/usual.ts). Totals, per
// category and per group, plus the months it looked at.
reports.get('/usual', async (c) => {
  const month = c.req.query('month') ?? currentMonth();
  if (!isIsoMonth(month)) return c.json({ error: 'month must be YYYY-MM' }, 400);
  return c.json(await usualFor(c.env.DB, month));
});

// GET /api/reports/period?from=&to=&compare=year|adjacent — "how did this period go?", the
// whole Analysis page in one answer: totals, the period before it (lib/periods.ts),
// month by month, and income and expenses per category.
//
// `previous` is null when the ledger doesn't cover all of it: half a period's money
// against a whole one's would read as a trend. The period itself is trimmed to the
// ledger's first month and to today, so averages never count months that weren't there.
reports.get('/period', async (c) => {
  const asked = readPeriod(c.req.query('from'), c.req.query('to'));
  if (!asked) return c.json({ error: 'from and to must be YYYY-MM-DD, from first' }, 400);
  const db = c.env.DB;
  const ledger = await ledgerStartMonth(db);
  const ledgerStart = ledger ? `${ledger}-01` : null;

  const today = todayIso();
  const period: Period = {
    from: ledgerStart && ledgerStart > asked.from ? ledgerStart : asked.from,
    to: asked.to > today ? today : asked.to,
  };
  // Nothing to report: the whole period is in the future or before the ledger.
  if (!ledgerStart || period.from > period.to) {
    return c.json({
      ...asked, ledger_start: ledgerStart, totals: { income: 0, expenses: 0 }, split: null,
      previous: null, months: [], average: null, categories: [],
    });
  }

  // Compared from the dates asked for, not the trimmed ones: if the start had to be
  // trimmed there is no earlier ledger to compare with anyway.
  const compare = c.req.query('compare');
  const before = previousPeriod(
    { from: asked.from, to: period.to },
    compare === 'year' ? 12 : compare === 'adjacent' ? 'adjacent' : undefined
  );
  const comparable = before.from >= ledgerStart;
  const full = fullMonthsIn(period, currentMonth());
  const all = monthsIn(period);

  const [now, prev, split] = await Promise.all([
    moneyByMonthAndCategory(db, period),
    comparable ? moneyByMonthAndCategory(db, before) : Promise.resolve([]),
    fixedVsVariable(db, all),
  ]);

  const fixed = split.filter((m) => full.includes(m.month));
  const totalsOf = (rows: MoneyRow[]) => ({
    income: rows.reduce((s, r) => s + (r.kind === 'income' ? r.total : 0), 0),
    expenses: rows.reduce((s, r) => s + (r.kind === 'expense' ? r.total : 0), 0),
  });

  type Cat = Omit<MoneyRow, 'month'> & { previous: number; by_month: Record<string, number> };
  const cats = new Map<string, Cat>();
  const cat = (r: MoneyRow): Cat => {
    const key = `${r.kind}:${r.category_id}`;
    let x = cats.get(key);
    if (!x) {
      const { month: _month, ...rest } = r;
      x = { ...rest, total: 0, count: 0, previous: 0, by_month: {} };
      cats.set(key, x);
    }
    return x;
  };
  for (const r of now) {
    const x = cat(r);
    x.total += r.total;
    x.count += r.count;
    x.by_month[r.month] = r.total;
  }
  for (const r of prev) cat(r).previous += r.total;

  const mean = (pick: (m: (typeof fixed)[number]) => number) =>
    Math.round(fixed.reduce((s, m) => s + pick(m), 0) / fixed.length);

  const totals = totalsOf(now);
  // Fixed and variable are known per calendar month, so a period that cuts a month in
  // half has no honest split. The identity is the test: the two must sum to the total.
  const sum = (pick: (m: (typeof split)[number]) => number) => split.reduce((s, m) => s + pick(m), 0);
  const parts = { fixed: sum((m) => m.fixed), variable: sum((m) => m.variable) };
  const splits = period.from.endsWith('-01') && parts.fixed + parts.variable === totals.expenses;

  return c.json({
    ...period,
    ledger_start: ledgerStart,
    totals,
    split: splits ? parts : null,
    previous: comparable ? { ...before, ...totalsOf(prev) } : null,
    months: all.map((month) => ({
      month,
      ...totalsOf(now.filter((r) => r.month === month)),
      full: full.includes(month),
    })),
    // Full months only: the running month would drag every average down.
    average: fixed.length
      ? {
          months: fixed.length,
          income: mean((m) => m.income),
          expenses: mean((m) => m.fixed + m.variable),
        }
      : null,
    categories: [...cats.values()],
  });
});

type MoneyRow = {
  kind: 'income' | 'expense';
  category_id: number | null;
  category_name: string;
  group_name: string;
  month: string;
  /** Positive cents in both directions. */
  total: number;
  count: number;
};

/** Uncategorized money keeps its own row, so the parts always sum to the total. */
async function moneyByMonthAndCategory(db: D1Database, p: Period): Promise<MoneyRow[]> {
  const { results } = await db
    .prepare(
      `SELECT CASE WHEN t.gross_amount > 0 THEN 'income' ELSE 'expense' END AS kind,
              t.category_id, COALESCE(c.name, 'Uncategorised') AS category_name,
              COALESCE(g.name, 'Uncategorised') AS group_name,
              substr(t.date, 1, 7) AS month,
              SUM(CASE WHEN t.gross_amount > 0 THEN t.amount ELSE -t.amount END) AS total,
              COUNT(*) AS count
       FROM spending t
       LEFT JOIN categories c ON c.id = t.category_id
       LEFT JOIN category_groups g ON g.id = c.group_id
       WHERE t.date >= ? AND t.date <= ?
       GROUP BY 1, t.category_id, month`
    )
    .bind(p.from, p.to)
    .all<MoneyRow>();
  return results;
}

function readPeriod(from?: string, to?: string): Period | null {
  return from && to && isIsoDate(from) && isIsoDate(to) && from <= to ? { from, to } : null;
}

// GET /api/reports/payees?from=&to=&limit=25 — one row per payee: what it took in
// total, how many times, and its biggest single charge.
//
// `biggest` is here because a "top payees" list and a "biggest single purchases"
// list are the same data drawn twice — €600 across 60 visits and €600 in one hit
// look identical ranked by total, and they are completely different facts. One
// table carrying both columns answers either question by re-sorting, which is
// what a table is for. `last_date` separates a live habit from a dead one.
//
// `sort` is a server round-trip and not a client-side reorder on purpose: sorting
// a page of the top payees BY TOTAL would rank only those, so the €900 one-off
// from a payee sitting 40th by total — exactly what "biggest" is for — would never
// be in the rows to sort.
const PAYEE_SORTS = { spent: 'spent', biggest: 'biggest', count: 'count' } as const;

reports.get('/payees', async (c) => {
  const period = readPeriod(c.req.query('from'), c.req.query('to'));
  if (!period) return c.json({ error: 'from and to must be YYYY-MM-DD, from first' }, 400);
  const limit = Math.min(Number(c.req.query('limit') ?? 25) || 25, 100);
  const sort = PAYEE_SORTS[(c.req.query('sort') ?? 'spent') as keyof typeof PAYEE_SORTS] ?? 'spent';

  const { results } = await c.env.DB.prepare(
    `SELECT COALESCE(payee, raw_description, '(no payee)') AS payee,
            -SUM(amount) AS spent, COUNT(*) AS count,
            MAX(-amount) AS biggest, MAX(date) AS last_date
     FROM spending
     WHERE date >= ? AND date <= ? AND gross_amount < 0 AND amount < 0
     GROUP BY COALESCE(payee, raw_description, '(no payee)')
     ORDER BY ${sort} DESC LIMIT ?`
  ).bind(period.from, period.to, limit).all();

  return c.json({ ...period, sort, payees: results });
});

export default reports;
