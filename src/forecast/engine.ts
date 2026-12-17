// Unified forecast engine. Combines KNOWN dated events (recurring_items) with
// your USUAL variable spend/income learned from history, reconciles against the
// month's actuals, and rolls forward with a band that widens over the horizon.
//
// Two design invariants:
//  - Baseline = trailing average of NON-RECURRING actuals (recurring_id IS NULL),
//    NET of what the schedule already claims. The `recurring_id IS NULL` filter
//    only catches auto-posted items; an `auto_post=0` item (rent, subscriptions —
//    the ones that arrive via bank import) leaves untagged history rows behind, so
//    those months are additionally corrected by subtracting the item's own
//    schedule. Without that, every such category is projected at ~2× (see
//    `untaggedItems`).
//  - Budget targets never feed the forecast — projection reflects what you ACTUALLY
//    do, not what you planned. Budgets ride alongside as the goal line only.
//
// The engine writes NOTHING. Projection is a pure simulation.

import { addMonthsIso, currentMonth, todayIso } from '../lib/dates';
import { isDue, isInterestDue, interestCents, type RecurringItem } from '../recurring/engine';

/** Trailing full months the forecast's AVERAGE baseline is taken over. "Usual" (a median) lives in usual.ts. */
export const BASELINE_WINDOW = 3;
/** Band half-width in standard deviations. */
export const BAND_SIGMA = 1;
/** Below this, a forecast-only category line is noise (rounding tails of a baseline). */
export const MIN_FORECAST = 100;
/** Trailing full months a HABIT is judged over — longer than the forecast baseline. */
export const HABIT_WINDOW = 6;
/** Months after which a habit month counts half as much. Recency, without a cliff. */
export const HABIT_HALFLIFE = 2;
/** Below this a habit is noise, not a standing cost worth naming (€10/mo). */
export const MIN_HABIT = 1000;

export type Band = { expected: number; low: number; high: number };
/** `active` = how many of the window's months were non-zero — the "3 months running" signal. */
export type Stat = { mean: number; std: number; active: number };

type Compound = 'monthly' | 'quarterly' | 'yearly';
type SchedItem = RecurringItem & {
  interest_rate: number | null;
  interest_compound: Compound | null;
  interest_day: number;
};
type AccountBal = {
  id: number;
  name: string;
  type: string;
  balance: number;
  interest_rate: number | null;
  interest_compound: Compound | null;
  interest_day: number;
};

// ─── pure helpers (unit-tested without a DB) ────────────────────────────────

/** Mean and sample (n−1) std-dev of an already-padded series of cents. */
export function stats(values: number[]): Stat {
  const n = values.length;
  const active = values.filter((v) => v !== 0).length;
  if (n === 0) return { mean: 0, std: 0, active };
  const mean = values.reduce((s, v) => s + v, 0) / n;
  if (n < 2) return { mean, std: 0, active };
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1);
  return { mean, std: Math.sqrt(variance), active };
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y!, m!, 0)).getUTCDate();
}

function flat(v: number): Band {
  const r = Math.round(v);
  return { expected: r, low: r, high: r };
}
export function band(expected: number, half: number, floor = -Infinity): Band {
  return {
    expected: Math.round(expected),
    low: Math.max(Math.round(floor), Math.round(expected - half)),
    high: Math.round(expected + half),
  };
}

/**
 * Remaining variable spend/income for a partial month, blending the historical
 * baseline against the month's own run-rate, weighted by how far in we are.
 * Early month → trust the baseline; late month → trust the actual pace. At month
 * end (daysLeft = 0) it returns 0, so the projection converges to actuals.
 */
export function blendRemainder(
  mean: number,
  nonrecSoFar: number,
  dayElapsed: number,
  daysLeft: number,
  dim: number
): number {
  const f = dayElapsed / dim;
  const baselineRem = mean * (daysLeft / dim);
  const runrateRem = dayElapsed > 0 ? (nonrecSoFar / dayElapsed) * daysLeft : baselineRem;
  return (1 - f) * baselineRem + f * runrateRem;
}

export type ScheduledMonth = {
  bySign: { income: number; expense: number }; // magnitudes, EXCLUDES transfers
  byCategory: Map<number, number>; // signed net (expense negative)
  byAccount: Map<number, number>; // signed net, excludes interest
  /** Gross magnitudes per account. A transfer counts as out of one and into the
   *  other — from an account's point of view that IS money leaving and arriving. */
  byAccountIn: Map<number, number>;
  byAccountOut: Map<number, number>;
};

/**
 * Sum the recurring items that fall in `month`. Includes auto_post=0 estimate
 * items on purpose (they're projection-only markers). Interest is skipped here —
 * it depends on the running balance and is handled in the horizon loop.
 * `opts.after` restricts to due dates strictly after that ISO date (the still-to-come
 * part of the current month); `opts.through` to dates up to and including it (the
 * part that has already landed).
 */
export function scheduledRecurringForMonth(
  items: SchedItem[],
  month: string,
  opts: { after?: string; through?: string } = {}
): ScheduledMonth {
  const bySign = { income: 0, expense: 0 };
  const byCategory = new Map<number, number>();
  const byAccount = new Map<number, number>();
  const byAccountIn = new Map<number, number>();
  const byAccountOut = new Map<number, number>();
  const add = (m: Map<number, number>, k: number, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  const dim = daysInMonth(month);

  for (let d = 1; d <= dim; d++) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    if (opts.after && date <= opts.after) continue;
    if (opts.through && date > opts.through) continue;
    for (const it of items) {
      if (date < it.start_date) continue;
      if (it.end_date && date > it.end_date) continue;
      if (it.kind === 'interest') continue;
      if (!isDue(it.schedule, date)) continue;

      if (it.kind === 'transfer') {
        if (it.to_account_id == null || it.amount == null) continue;
        const mag = Math.abs(it.amount);
        add(byAccount, it.account_id, -mag);
        add(byAccount, it.to_account_id, mag);
        add(byAccountOut, it.account_id, mag);
        add(byAccountIn, it.to_account_id, mag);
        continue; // transfers move money between accounts; not spend/income
      }

      if (it.amount == null) continue;
      add(byAccount, it.account_id, it.amount);
      add(it.amount > 0 ? byAccountIn : byAccountOut, it.account_id, Math.abs(it.amount));
      if (it.amount > 0) bySign.income += it.amount;
      else bySign.expense += -it.amount;
      if (it.category_id != null) byCategory.set(it.category_id, (byCategory.get(it.category_id) ?? 0) + it.amount);
    }
  }
  return { bySign, byCategory, byAccount, byAccountIn, byAccountOut };
}

// ─── baseline stats (DB) ────────────────────────────────────────────────────

/** The `n` full months ending just before `asOfMonth`, oldest first. */
function windowMonths(asOfMonth: string, n: number = BASELINE_WINDOW): string[] {
  const out: string[] = [];
  for (let i = n; i >= 1; i--) out.push(addMonthsIso(asOfMonth, -i));
  return out;
}

/**
 * First month the ledger has anything in it at all, or null for an empty database.
 *
 * A month with no spending in it is a real zero and belongs in the average. A month
 * from BEFORE the ledger starts is not a zero, it is an absence — averaging it in
 * divides a young ledger's baseline by the window length, so someone who imported
 * one month of 2.000 EUR is told to expect 333 EUR. `accountFlowStats` already
 * trims per account for exactly this reason; the sign and category baselines trim
 * against the ledger as a whole, because a category you had simply not spent in yet
 * genuinely did spend zero in the months your ledger covers.
 */
export async function ledgerStartMonth(db: D1Database): Promise<string | null> {
  // MIN over the bare column, not over substr(): idx_transactions_date makes this
  // an index seek, which matters because the projection loop asks once per month.
  const row = await db.prepare(`SELECT MIN(date) AS d FROM transactions`).first<{ d: string | null }>();
  return row?.d ? row.d.slice(0, 7) : null;
}

/** The window's months, dropping any that predate the ledger. Never empty. */
function observedMonths(months: string[], ledgerStart: string | null): string[] {
  if (!ledgerStart) return months;
  const kept = months.filter((m) => m >= ledgerStart);
  return kept.length > 0 ? kept : months.slice(-1);
}

/**
 * Items that post themselves are tagged with `recurring_id`, so the baseline SQL
 * already drops their history. `auto_post=0` items are the leaky ones: rent and
 * subscriptions land as ordinary imported rows, indistinguishable in SQL, and must
 * be subtracted from each history month by replaying their schedule.
 *
 * `start_date` is deliberately dropped for that replay. On an auto_post=0 item it
 * records when you started TRACKING the charge, not when the charge began — the
 * suggestion that offers to track it needs three months of imports to fire, so the
 * history always predates it. `end_date` is kept: an item that stopped really is
 * absent from the months after. Each month's subtraction is clamped at zero, so a
 * schedule that never actually charged can't push a baseline negative.
 */
function untaggedItems(items: SchedItem[]): SchedItem[] {
  return items.filter((i) => !i.auto_post).map((i) => ({ ...i, start_date: '0000-01-01' }));
}

/** Per-history-month schedule of the untagged items, for baseline correction. */
function untaggedByMonth(items: SchedItem[], months: string[]): Map<string, ScheduledMonth> {
  const leaky = untaggedItems(items);
  return new Map(months.map((m) => [m, scheduledRecurringForMonth(leaky, m)]));
}

/** Top-line income & expense baseline (includes uncategorized rows). Magnitudes. */
export async function signStats(
  db: D1Database,
  asOfMonth: string,
  items?: SchedItem[]
): Promise<{ income: Stat; expense: Stat }> {
  const months = windowMonths(asOfMonth);
  const corr = untaggedByMonth(items ?? (await loadActiveItems(db)), months);
  const { results } = await db
    .prepare(
      `SELECT substr(date,1,7) AS month,
              SUM(CASE WHEN gross_amount>0 THEN amount ELSE 0 END) AS income,
              SUM(CASE WHEN gross_amount<0 THEN -amount ELSE 0 END) AS expense
       FROM spending
       WHERE substr(date,1,7) >= ? AND substr(date,1,7) < ?
         AND recurring_id IS NULL
       GROUP BY month`
    )
    .bind(months[0], asOfMonth)
    .all<{ month: string; income: number; expense: number }>();
  const byMonth = new Map(results.map((r) => [r.month, r]));
  const observed = observedMonths(months, await ledgerStartMonth(db));
  return {
    income: stats(observed.map((m) => Math.max(0, (byMonth.get(m)?.income ?? 0) - (corr.get(m)?.bySign.income ?? 0)))),
    expense: stats(observed.map((m) => Math.max(0, (byMonth.get(m)?.expense ?? 0) - (corr.get(m)?.bySign.expense ?? 0)))),
  };
}

/** Per expense-category baseline spend (positive cents), net of untagged recurring items. */
export async function categoryStats(
  db: D1Database,
  asOfMonth: string,
  items?: SchedItem[]
): Promise<Map<number, Stat>> {
  const months = windowMonths(asOfMonth);
  const corr = untaggedByMonth(items ?? (await loadActiveItems(db)), months);
  const { results } = await db
    .prepare(
      `SELECT t.category_id AS cid, substr(t.date,1,7) AS month, -SUM(t.amount) AS spent
       FROM spending t
       WHERE substr(t.date,1,7) >= ? AND substr(t.date,1,7) < ?
         AND t.gross_amount < 0 AND t.recurring_id IS NULL
         AND t.category_id IS NOT NULL
       GROUP BY cid, month`
    )
    .bind(months[0], asOfMonth)
    .all<{ cid: number; month: string; spent: number }>();
  const perCat = new Map<number, Map<string, number>>();
  for (const r of results) {
    let mm = perCat.get(r.cid);
    if (!mm) { mm = new Map(); perCat.set(r.cid, mm); }
    mm.set(r.month, r.spent);
  }
  const observed = observedMonths(months, await ledgerStartMonth(db));
  const out = new Map<number, Stat>();
  for (const [cid, mm] of perCat) {
    out.set(
      cid,
      stats(observed.map((m) => Math.max(0, (mm.get(m) ?? 0) - Math.max(0, -(corr.get(m)?.byCategory.get(cid) ?? 0)))))
    );
  }
  return out;
}

/**
 * A HABIT is a category you keep paying for — measured over a longer window than
 * the forecast baseline and weighted toward recent months, so a cost you picked
 * up in June outranks one you dropped in March. Same untagged-recurring
 * correction as `categoryStats`; the answer is a per-month figure, not a total.
 *
 * This is deliberately NOT the forecast baseline: the forecast wants a stable
 * 3-month mean to project with, this wants "is this a standing cost I never
 * named?" and needs to see far enough back to tell a habit from a spike.
 */
export type Habit = {
  /** Recency-weighted average spend per month, positive cents. */
  mean: number;
  /** Months of the window with any spend. */
  active: number;
  window: number;
  /** Most recent month of the window with spend — a habit that stopped shows an old one. */
  last_month: string | null;
};

export async function habitStats(
  db: D1Database,
  asOfMonth: string,
  items?: SchedItem[]
): Promise<Map<number, Habit>> {
  const months = windowMonths(asOfMonth, HABIT_WINDOW);
  const corr = untaggedByMonth(items ?? (await loadActiveItems(db)), months);
  const { results } = await db
    .prepare(
      `SELECT t.category_id AS cid, substr(t.date,1,7) AS month, -SUM(t.amount) AS spent
       FROM spending t
       WHERE substr(t.date,1,7) >= ? AND substr(t.date,1,7) < ?
         AND t.gross_amount < 0 AND t.recurring_id IS NULL
         AND t.category_id IS NOT NULL
       GROUP BY cid, month`
    )
    .bind(months[0], asOfMonth)
    .all<{ cid: number; month: string; spent: number }>();

  const perCat = new Map<number, Map<string, number>>();
  for (const r of results) {
    let mm = perCat.get(r.cid);
    if (!mm) { mm = new Map(); perCat.set(r.cid, mm); }
    mm.set(r.month, r.spent);
  }

  // Months before the ledger starts are an absence, not a run of zero months — and
  // "2 of the last 6 months" is a lie when the ledger is two months old.
  const observed = observedMonths(months, await ledgerStartMonth(db));

  // age 0 = the month just before `asOfMonth`; weight halves every HABIT_HALFLIFE months.
  const weights = observed.map((_, i) => 2 ** (-(observed.length - 1 - i) / HABIT_HALFLIFE));
  const weightSum = weights.reduce((s, w) => s + w, 0);

  const out = new Map<number, Habit>();
  for (const [cid, mm] of perCat) {
    let acc = 0;
    let active = 0;
    let last: string | null = null;
    observed.forEach((m, i) => {
      const v = Math.max(0, (mm.get(m) ?? 0) - Math.max(0, -(corr.get(m)?.byCategory.get(cid) ?? 0)));
      acc += v * weights[i]!;
      if (v > 0) { active++; last = m; }
    });
    out.set(cid, { mean: Math.round(acc / weightSum), active, window: observed.length, last_month: last });
  }
  return out;
}

export type FixedMonth = { month: string; fixed: number; variable: number; income: number };

/**
 * Per month, what each category's UNTAGGED recurring items claim, in positive
 * cents. `fixedVsVariable` uses it to size the floor; report queries use it to
 * subtract the floor from a list of rows (an auto_post=0 charge has no tag to
 * filter on, so the schedule is the only handle there is). Key 0 = no category.
 */
export async function untaggedFloorByMonth(
  db: D1Database,
  months: string[]
): Promise<Map<string, Map<number, number>>> {
  const leaky = untaggedItems(await loadActiveItems(db));
  return new Map(
    months.map((month) => {
      const sched = scheduledRecurringForMonth(leaky, month);
      const due = new Map<number, number>();
      let categorized = 0;
      for (const [cid, signed] of sched.byCategory) {
        if (signed >= 0) continue;
        due.set(cid, -signed);
        categorized += -signed;
      }
      const uncategorized = Math.max(0, sched.bySign.expense - categorized);
      if (uncategorized > 0) due.set(0, uncategorized);
      return [month, due] as const;
    })
  );
}

/**
 * Split each month's expenses into the FLOOR you are committed to and the rest.
 *
 * "Fixed" is not a tag on a category — it is what your recurring items actually
 * claim. Two populations, because the schema tags only one of them:
 *
 *   * auto_post items post themselves and carry `recurring_id` (plus the
 *     auto-accrued interest rows, `source='recurring'` with a NULL id — a
 *     standing cost by any reading). Counted exactly.
 *   * auto_post=0 items — rent, subscriptions — arrive as ordinary imported
 *     rows and are indistinguishable in SQL, so their schedule is replayed per
 *     month (`untaggedFloorByMonth`), the same correction `untaggedByMonth`
 *     makes to the baseline.
 *
 * Each replayed item claims at most what its category actually spent that month
 * from untagged rows. That clamp is what keeps this honest in both directions:
 * a schedule that never charged cannot invent a floor, and the partial current
 * month shows rent only once rent has landed.
 *
 * Everything the floor does not claim is variable. `income` rides along so the
 * caller can ask the only question that matters — how much of what you earn is
 * already spoken for.
 */
export async function fixedVsVariable(db: D1Database, months: string[]): Promise<FixedMonth[]> {
  if (months.length === 0) return [];
  const first = months[0]!;
  const last = months[months.length - 1]!;

  const [floor, totals, untagged] = await Promise.all([
    untaggedFloorByMonth(db, months),
    db
      .prepare(
        `SELECT substr(date,1,7) AS month,
                SUM(CASE WHEN gross_amount<0 THEN -amount ELSE 0 END) AS expense,
                SUM(CASE WHEN gross_amount>0 THEN amount ELSE 0 END) AS income,
                SUM(CASE WHEN gross_amount<0 AND (recurring_id IS NOT NULL OR source='recurring')
                         THEN -amount ELSE 0 END) AS tagged
         FROM spending
         WHERE substr(date,1,7) >= ? AND substr(date,1,7) <= ?
         GROUP BY month`
      )
      .bind(first, last)
      .all<{ month: string; expense: number; income: number; tagged: number }>(),
    db
      .prepare(
        `SELECT substr(date,1,7) AS month, COALESCE(category_id, 0) AS cid, -SUM(amount) AS spent
         FROM spending
         WHERE substr(date,1,7) >= ? AND substr(date,1,7) <= ?
           AND gross_amount < 0 AND recurring_id IS NULL AND source <> 'recurring'
         GROUP BY month, cid`
      )
      .bind(first, last)
      .all<{ month: string; cid: number; spent: number }>(),
  ]);

  const totalByMonth = new Map(totals.results.map((r) => [r.month, r]));
  const untaggedByMonthCat = new Map<string, Map<number, number>>();
  for (const r of untagged.results) {
    let mm = untaggedByMonthCat.get(r.month);
    if (!mm) {
      mm = new Map();
      untaggedByMonthCat.set(r.month, mm);
    }
    mm.set(r.cid, r.spent);
  }

  return months.map((month) => {
    const t = totalByMonth.get(month);
    const expense = t?.expense ?? 0;
    const actual = untaggedByMonthCat.get(month) ?? new Map<number, number>();

    let claimed = 0;
    for (const [cid, due] of floor.get(month) ?? []) claimed += Math.min(due, actual.get(cid) ?? 0);

    const fixed = Math.min(expense, (t?.tagged ?? 0) + claimed);
    return { month, fixed, variable: Math.max(0, expense - fixed), income: t?.income ?? 0 };
  });
}

/** What one account usually does in a month: money in, money out, and the net. */
export type AccountFlow = {
  /** Average monthly inflow, positive cents. Transfers in count. */
  in: number;
  /** Average monthly outflow, positive cents. Transfers out count. */
  out: number;
  /** `in − out`. */
  net: number;
  /** Sample std-dev of the monthly net, for the projection band. */
  std: number;
  /** How many months of real history the average is built from. */
  months: number;
};

/**
 * Per-account monthly flows over the trailing `window` months.
 *
 * This one reads the `transactions` TABLE, not the `spending` view, and it is the
 * exception that proves the rule: everything that moves a balance belongs here.
 * The view drops transfers, and cash is fed almost entirely by ATM withdrawals
 * from the current account — through the view, cash sees outflow only and its
 * projected balance falls forever. `excluded` and advance rows move balances too.
 * Spending is a question about behaviour; this is a question about the ledger.
 *
 * Months before an account's first transaction are NOT averaged in. Padding them
 * with zeros would quietly divide a young account's average by the window length,
 * which matters now that the window can be as long as 12 months.
 *
 * `external` is the same arithmetic with transfers between your own accounts
 * dropped from both sides. Per-account flows must count a transfer — it really is
 * money leaving one account and arriving in another — but summing those columns
 * would count every transfer twice at the top. Since transfers cancel,
 * `external.in − external.out` still equals the sum of the per-account nets.
 */
export async function accountFlowStats(
  db: D1Database,
  asOfMonth: string,
  window: number = BASELINE_WINDOW,
  items?: SchedItem[]
): Promise<{ byAccount: Map<number, AccountFlow>; external: AccountFlow }> {
  const months = windowMonths(asOfMonth, window);
  const corr = untaggedByMonth(items ?? (await loadActiveItems(db)), months);

  const [{ results }, { results: firsts }] = await Promise.all([
    db
      .prepare(
        `SELECT t.account_id AS aid, substr(t.date,1,7) AS month,
                SUM(CASE WHEN t.amount > 0 THEN t.amount ELSE 0 END) AS inflow,
                SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END) AS outflow,
                SUM(CASE WHEN t.amount > 0 AND t.transfer_group IS NULL THEN t.amount ELSE 0 END) AS ext_in,
                SUM(CASE WHEN t.amount < 0 AND t.transfer_group IS NULL THEN -t.amount ELSE 0 END) AS ext_out
         FROM transactions t JOIN accounts a ON a.id = t.account_id
         WHERE substr(t.date,1,7) >= ? AND substr(t.date,1,7) < ?
           AND t.recurring_id IS NULL AND t.source <> 'recurring' AND a.archived = 0
         GROUP BY aid, month`
      )
      .bind(months[0], asOfMonth)
      .all<{ aid: number; month: string; inflow: number; outflow: number; ext_in: number; ext_out: number }>(),
    db
      .prepare(
        `SELECT t.account_id AS aid, MIN(substr(t.date,1,7)) AS first_month
         FROM transactions t JOIN accounts a ON a.id = t.account_id
         WHERE a.archived = 0 GROUP BY aid`
      )
      .bind()
      .all<{ aid: number; first_month: string }>(),
  ]);

  const firstMonth = new Map(firsts.map((r) => [r.aid, r.first_month]));
  const perAcc = new Map<number, Map<string, { inflow: number; outflow: number }>>();
  const extByMonth = new Map<string, { inflow: number; outflow: number }>();
  for (const r of results) {
    let mm = perAcc.get(r.aid);
    if (!mm) { mm = new Map(); perAcc.set(r.aid, mm); }
    mm.set(r.month, { inflow: r.inflow, outflow: r.outflow });
    const e = extByMonth.get(r.month) ?? { inflow: 0, outflow: 0 };
    extByMonth.set(r.month, { inflow: e.inflow + r.ext_in, outflow: e.outflow + r.ext_out });
  }

  /** Average a per-month in/out series, netting out the untagged schedule.
   *  Each side is clamped at zero: a gross flow cannot be negative, and a
   *  schedule that never actually charged must not invent one. */
  function summarise(
    observed: string[],
    raw: (m: string) => { inflow: number; outflow: number },
    sub: (m: string) => { inflow: number; outflow: number }
  ): AccountFlow {
    if (observed.length === 0) return { in: 0, out: 0, net: 0, std: 0, months: 0 };
    const ins: number[] = [];
    const outs: number[] = [];
    for (const m of observed) {
      const r = raw(m);
      const c = sub(m);
      ins.push(Math.max(0, r.inflow - c.inflow));
      outs.push(Math.max(0, r.outflow - c.outflow));
    }
    const mean = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;
    const inMean = mean(ins);
    const outMean = mean(outs);
    return {
      in: Math.round(inMean),
      out: Math.round(outMean),
      net: Math.round(inMean - outMean),
      std: stats(ins.map((v, i) => v - outs[i]!)).std,
      months: observed.length,
    };
  }

  const byAccount = new Map<number, AccountFlow>();
  for (const [aid, mm] of perAcc) {
    const from = firstMonth.get(aid) ?? months[0]!;
    const observed = months.filter((m) => m >= from);
    byAccount.set(
      aid,
      summarise(
        observed,
        (m) => mm.get(m) ?? { inflow: 0, outflow: 0 },
        (m) => ({
          inflow: corr.get(m)?.byAccountIn.get(aid) ?? 0,
          outflow: corr.get(m)?.byAccountOut.get(aid) ?? 0,
        })
      )
    );
  }

  const ledgerStart = firsts.length > 0 ? firsts.reduce((a, r) => (r.first_month < a ? r.first_month : a), '9999-12') : months[0]!;
  const external = summarise(
    months.filter((m) => m >= ledgerStart),
    (m) => extByMonth.get(m) ?? { inflow: 0, outflow: 0 },
    // bySign already excludes transfers, which is exactly the external view.
    (m) => ({ inflow: corr.get(m)?.bySign.income ?? 0, outflow: corr.get(m)?.bySign.expense ?? 0 })
  );

  return { byAccount, external };
}

async function loadActiveItems(db: D1Database): Promise<SchedItem[]> {
  const { results } = await db
    .prepare(
      `SELECT r.*, a.interest_rate, a.interest_compound, a.interest_day
       FROM recurring_items r JOIN accounts a ON a.id = r.account_id
       WHERE r.active = 1`
    )
    .all<SchedItem>();
  return results;
}

async function loadAccountBalances(db: D1Database): Promise<AccountBal[]> {
  const { results } = await db
    .prepare(
      `SELECT a.id, a.name, a.type, a.interest_rate, a.interest_compound, a.interest_day,
              a.opening_balance + COALESCE(SUM(t.amount), 0) AS balance
       FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id
       WHERE a.archived = 0
       GROUP BY a.id ORDER BY a.type, a.name`
    )
    .all<AccountBal>();
  return results;
}

// ─── forecastMonth: the primitive ───────────────────────────────────────────

export type CategoryForecast = { category_id: number; expected: number; actual_so_far: number };
export type MonthForecast = {
  month: string;
  kind: 'past' | 'current' | 'future';
  income: Band;
  expenses: Band;
  net: Band;
  actual: { income: number; expenses: number };
  by_category: CategoryForecast[];
};

/** Expected end-of-month totals + band for one month. */
export async function forecastMonth(db: D1Database, month: string): Promise<MonthForecast> {
  const cm = currentMonth();
  const kind: MonthForecast['kind'] = month < cm ? 'past' : month === cm ? 'current' : 'future';
  const today = todayIso();

  const totals = await db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN gross_amount>0 THEN amount ELSE 0 END),0) AS income,
         COALESCE(SUM(CASE WHEN gross_amount<0 THEN -amount ELSE 0 END),0) AS expense,
         COALESCE(SUM(CASE WHEN gross_amount>0 AND recurring_id IS NULL THEN amount ELSE 0 END),0) AS nonrec_income,
         COALESCE(SUM(CASE WHEN gross_amount<0 AND recurring_id IS NULL THEN -amount ELSE 0 END),0) AS nonrec_expense
       FROM spending
       WHERE substr(date,1,7)=?`
    )
    .bind(month)
    .first<{ income: number; expense: number; nonrec_income: number; nonrec_expense: number }>();
  const actIncome = totals?.income ?? 0;
  const actExpense = totals?.expense ?? 0;

  const { results: catActuals } = await db
    .prepare(
      `SELECT category_id AS cid, -SUM(amount) AS spent,
              SUM(CASE WHEN recurring_id IS NULL THEN -amount ELSE 0 END) AS nonrec
       FROM spending
       WHERE substr(date,1,7)=? AND gross_amount<0 AND category_id IS NOT NULL
       GROUP BY cid`
    )
    .bind(month)
    .all<{ cid: number; spent: number; nonrec: number }>();

  if (kind === 'past') {
    return {
      month,
      kind,
      income: flat(actIncome),
      expenses: flat(actExpense),
      net: flat(actIncome - actExpense),
      actual: { income: actIncome, expenses: actExpense },
      by_category: catActuals.map((r) => ({ category_id: r.cid, expected: r.spent, actual_so_far: r.spent })),
    };
  }

  const items = await loadActiveItems(db);
  const [sign, cats] = await Promise.all([signStats(db, cm, items), categoryStats(db, cm, items)]);

  if (kind === 'future') {
    const sched = scheduledRecurringForMonth(items, month);
    const incExp = sched.bySign.income + sign.income.mean;
    const expExp = sched.bySign.expense + sign.expense.mean;
    const incHalf = BAND_SIGMA * sign.income.std;
    const expHalf = BAND_SIGMA * sign.expense.std;
    const byCat: CategoryForecast[] = [];
    for (const id of new Set<number>([...cats.keys(), ...sched.byCategory.keys()])) {
      const expected = Math.round(Math.max(0, -(sched.byCategory.get(id) ?? 0)) + (cats.get(id)?.mean ?? 0));
      if (expected >= MIN_FORECAST) byCat.push({ category_id: id, expected, actual_so_far: 0 });
    }
    return {
      month,
      kind,
      // Gross income and expenses are non-negative quantities: with one or two
      // months of history the ±sigma band is wider than the mean and the low end
      // would otherwise read as "you might earn minus 500 euro". Net keeps its
      // full band — that one really is signed.
      income: band(incExp, incHalf, 0),
      expenses: band(expExp, expHalf, 0),
      net: band(incExp - expExp, Math.hypot(incHalf, expHalf)),
      actual: { income: 0, expenses: 0 },
      by_category: byCat,
    };
  }

  // current (partial) month
  const dim = daysInMonth(month);
  const dayElapsed = Number(today.slice(8, 10));
  const daysLeft = dim - dayElapsed;
  const remaining = scheduledRecurringForMonth(items, month, { after: today });
  // Untagged items that have already posted this month sit inside the actuals AND
  // inside `nonrec_*`. Netting them out keeps the run-rate half of the blend from
  // extrapolating rent day after day.
  const posted = scheduledRecurringForMonth(untaggedItems(items), month, { through: today });
  const nonrecIncome = Math.max(0, (totals?.nonrec_income ?? 0) - posted.bySign.income);
  const nonrecExpense = Math.max(0, (totals?.nonrec_expense ?? 0) - posted.bySign.expense);

  const incVar = blendRemainder(sign.income.mean, nonrecIncome, dayElapsed, daysLeft, dim);
  const expVar = blendRemainder(sign.expense.mean, nonrecExpense, dayElapsed, daysLeft, dim);
  const incExp = actIncome + remaining.bySign.income + incVar;
  const expExp = actExpense + remaining.bySign.expense + expVar;
  const incHalf = BAND_SIGMA * sign.income.std * (daysLeft / dim);
  const expHalf = BAND_SIGMA * sign.expense.std * (daysLeft / dim);

  const actualByCat = new Map(catActuals.map((r) => [r.cid, r]));
  const byCat: CategoryForecast[] = [];
  for (const id of new Set<number>([...cats.keys(), ...remaining.byCategory.keys(), ...actualByCat.keys()])) {
    const spent = actualByCat.get(id)?.spent ?? 0;
    const nonrec = Math.max(0, (actualByCat.get(id)?.nonrec ?? 0) - Math.max(0, -(posted.byCategory.get(id) ?? 0)));
    const remSched = Math.max(0, -(remaining.byCategory.get(id) ?? 0));
    const variableRem = blendRemainder(cats.get(id)?.mean ?? 0, nonrec, dayElapsed, daysLeft, dim);
    const expected = Math.round(spent + remSched + variableRem);
    if (spent > 0 || expected >= MIN_FORECAST) byCat.push({ category_id: id, expected, actual_so_far: spent });
  }

  return {
    month,
    kind,
    // The floor for the month in flight is what has already happened, not zero:
    // money that is spent cannot be un-spent, so the low end of the band can
    // never sit below the actuals.
    income: band(incExp, incHalf, actIncome),
    expenses: band(expExp, expHalf, actExpense),
    net: band(incExp - expExp, Math.hypot(incHalf, expHalf)),
    actual: { income: actIncome, expenses: actExpense },
    by_category: byCat,
  };
}

// ─── forecastHorizon: net-worth simulation ──────────────────────────────────

/**
 * One account's month. The three sources are the whole model, so
 * `scheduled + drift + interest` is exactly that month's change in `balance` —
 * which is what lets the breakdown table add up in both directions.
 */
/**
 * One account's month. `money_in − money_out` is exactly that month's change in
 * `balance`, which is what lets the breakdown table add up in both directions.
 * Interest is folded into `money_in`: on a savings account, what you get from it
 * IS the interest, and a column of dashes for every other account earns nothing.
 */
export type HorizonAccount = {
  id: number;
  balance: number;
  money_in: number;
  money_out: number;
};
export type HorizonMonth = {
  month: string;
  accounts: HorizonAccount[];
  /** In/out with transfers between your own accounts dropped from both sides. */
  external: { money_in: number; money_out: number };
  total: number;
  low: number;
  high: number;
};
export type HorizonForecast = {
  account_names: { id: number; name: string; type: string }[];
  months: HorizonMonth[];
  /** Trailing months the "usual" averages were built from — it follows the horizon. */
  window: number;
  /** Fewer than `window` when the ledger does not go back that far. */
  window_observed: number;
};

type Accruer = {
  account_id: number;
  rate: number;
  compound: Compound;
  /** Day of the month the payout lands; clamped to short months at read time. */
  day: number;
  start_date: string | null;
  end_date: string | null;
};

/**
 * Which accounts earn interest over the horizon.
 *
 * The rate and the compounding live on the ACCOUNT, so an account carrying both
 * accrues — no bookkeeping row required. A `kind='interest'` recurring item is
 * still honoured for its start/end dates, and is what keeps an account from being
 * counted twice; without it the account simply accrues for the whole horizon.
 */
export function interestAccruers(
  accounts: {
    id: number;
    interest_rate: number | null;
    interest_compound: Compound | null;
    interest_day?: number;
  }[],
  items: SchedItem[]
): Accruer[] {
  const itemByAccount = new Map(items.filter((i) => i.kind === 'interest').map((i) => [i.account_id, i]));
  const out: Accruer[] = [];
  for (const a of accounts) {
    if (a.interest_rate == null || a.interest_compound == null || a.interest_rate === 0) continue;
    const it = itemByAccount.get(a.id);
    out.push({
      account_id: a.id,
      rate: a.interest_rate,
      compound: a.interest_compound,
      day: a.interest_day ?? 1,
      start_date: it?.start_date ?? null,
      end_date: it?.end_date ?? null,
    });
  }
  return out;
}

/**
 * Roll every account balance forward for `months` months. Each month applies its
 * scheduled recurring items + the account's usual flows, then compounds interest
 * on the running balance. Per-account variance accumulates so the net-worth band
 * widens ≈ √k with the horizon. Includes the current (partial) month as the first
 * snapshot. Writes nothing.
 *
 * The lookback window MATCHES the horizon: projecting 3 months averages the last
 * 3, projecting 12 averages the last 12. Asking about a year on the strength of
 * one quarter overweights whatever that quarter happened to contain, and the
 * symmetry is the honest reading of "how far ahead am I asking about".
 */
export async function forecastHorizon(db: D1Database, months: number): Promise<HorizonForecast> {
  const cm = currentMonth();
  const today = todayIso();
  const window = Math.max(1, months);
  const [accounts, items, owedRow] = await Promise.all([
    loadAccountBalances(db),
    loadActiveItems(db),
    // What you are owed back. Net worth history counts it as an asset, so the
    // projection must too or the line steps down by exactly this at today. Held
    // flat: a repayment moves money from "owed" into a balance, net worth unchanged.
    db
      .prepare(
        `SELECT COALESCE(-SUM(t.amount), 0) AS owed
         FROM transactions t
         LEFT JOIN categories c ON c.id = t.category_id
         LEFT JOIN transactions tgt ON tgt.id = t.offsets_id
         LEFT JOIN categories tc ON tc.id = tgt.category_id
         WHERE COALESCE(c.is_advance, 0) = 1 OR COALESCE(tc.is_advance, 0) = 1`
      )
      .first<{ owed: number }>(),
  ]);
  const owed = owedRow?.owed ?? 0;
  const { byAccount: accFlow, external: extFlow } = await accountFlowStats(db, cm, window, items);

  const balances = new Map(accounts.map((a) => [a.id, a.balance as number]));
  const varAcc = new Map<number, number>();
  const accruers = interestAccruers(accounts, items);

  const out: HorizonMonth[] = [];
  let m = cm;
  for (let k = 0; k <= months; k++) {
    const isCurrent = m === cm;
    const dim = daysInMonth(m);
    const dayElapsed = isCurrent ? Number(today.slice(8, 10)) : 0;
    const frac = isCurrent ? (dim - dayElapsed) / dim : 1;

    // Money in and out per account this month, so the UI can explain the line
    // instead of just drawing it.
    const src = new Map(accounts.map((a) => [a.id, { in: 0, out: 0 }]));
    const ext = { in: 0, out: 0 };

    const sched = isCurrent
      ? scheduledRecurringForMonth(items, m, { after: today })
      : scheduledRecurringForMonth(items, m);
    for (const [aid, net] of sched.byAccount) balances.set(aid, (balances.get(aid) ?? 0) + net);
    for (const [aid, v] of sched.byAccountIn) src.get(aid) && (src.get(aid)!.in += v);
    for (const [aid, v] of sched.byAccountOut) src.get(aid) && (src.get(aid)!.out += v);
    ext.in += sched.bySign.income;
    ext.out += sched.bySign.expense;

    for (const a of accounts) {
      const f = accFlow.get(a.id);
      if (!f) continue;
      balances.set(a.id, (balances.get(a.id) ?? 0) + f.net * frac);
      src.get(a.id)!.in += f.in * frac;
      src.get(a.id)!.out += f.out * frac;
      varAcc.set(a.id, (varAcc.get(a.id) ?? 0) + (f.std * frac) ** 2);
    }
    ext.in += extFlow.in * frac;
    ext.out += extFlow.out * frac;

    for (const it of accruers) {
      for (let d = 1; d <= dim; d++) {
        const date = `${m}-${String(d).padStart(2, '0')}`;
        if (isCurrent && date <= today) continue;
        if (it.start_date && date < it.start_date) continue;
        if (it.end_date && date > it.end_date) continue;
        if (isInterestDue(it.compound, date, it.day)) {
          const bal = balances.get(it.account_id) ?? 0;
          const earned = interestCents(bal, it.rate, it.compound);
          balances.set(it.account_id, bal + earned);
          const c = src.get(it.account_id);
          if (c) c.in += earned;
          ext.in += earned;
        }
      }
    }

    const accs: HorizonAccount[] = accounts.map((a) => {
      const c = src.get(a.id)!;
      return {
        id: a.id,
        balance: Math.round(balances.get(a.id) ?? 0),
        money_in: Math.round(c.in),
        money_out: Math.round(c.out),
      };
    });
    const total = accs.reduce((s, a) => s + a.balance, 0) + owed;
    const half = BAND_SIGMA * Math.sqrt([...varAcc.values()].reduce((s, v) => s + v, 0));
    out.push({
      month: m,
      accounts: accs,
      external: { money_in: Math.round(ext.in), money_out: Math.round(ext.out) },
      total,
      low: Math.round(total - half),
      high: Math.round(total + half),
    });
    m = addMonthsIso(m, 1);
  }

  return {
    account_names: accounts.map((a) => ({ id: a.id, name: a.name, type: a.type })),
    months: out,
    window,
    window_observed: extFlow.months,
  };
}
