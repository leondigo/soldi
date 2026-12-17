// "Usual" — the ONE definition of what a normal month looks like (TODO 4.1).
//
//   usual = MEDIAN of the last USUAL_WINDOW full months before the month asked about,
//           never reaching back before the ledger's first transaction.
//
// A median, because "usual" answers "is this month normal for me?": one lump (a
// flight, a deposit, a tax refund) drags a mean up and makes every ordinary month
// afterwards read as "below usual"; the median shrugs it off. Inside the ledger a
// month with nothing in it is a real zero and counts; a month from before the
// ledger is an absence and doesn't (the phase-16 rule).
//
// Its sibling is the AVERAGE (the forecast's `stats`, the Budget per-category figure,
// the habits card): those answer "how much does this cost per month?", where a
// median would turn a once-a-year bill into €0. Don't swap one for the other —
// and label an average "avg" on screen, never "usual".
//
// Every "vs usual" in the app comes from here: Dashboard tiles, the pace line and the
// Budget page's usual income. Analysis compares with the previous period instead
// (lib/periods.ts) and never calls that "usual".

import { addMonthsIso } from '../lib/dates';
import { ledgerStartMonth } from './engine';

export const USUAL_WINDOW = 6;

/** Median of cents, rounded. 0 for an empty list. */
export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return 0;
  return n % 2 ? s[(n - 1) / 2]! : Math.round((s[n / 2 - 1]! + s[n / 2]!) / 2);
}

/**
 * The full months "usual" looks at for `month`: up to USUAL_WINDOW months before it,
 * oldest first, trimmed at the ledger's first month. Empty on a ledger with no full
 * month yet — callers must treat that as "no usual", not as zero.
 */
export async function usualMonths(db: D1Database, month: string): Promise<string[]> {
  const start = await ledgerStartMonth(db);
  if (!start) return [];
  const out: string[] = [];
  for (let i = USUAL_WINDOW; i >= 1; i--) {
    const m = addMonthsIso(month, -i);
    if (m >= start) out.push(m);
  }
  return out;
}

export type Usual = {
  month: string;
  /** The months the medians were taken over — so the UI can show its work. */
  months: string[];
  income: number;
  expenses: number;
  /** Month by month, for "show the work" lists. */
  income_months: { month: string; amount: number }[];
  /** Usual spend per expense category (positive cents). Uncategorized has no row. */
  by_category: { category_id: number; usual: number }[];
  /** Usual spend per category GROUP — the median of the group's monthly totals,
      which is not the sum of its categories' medians. */
  by_group: { group_name: string; usual: number }[];
};

/** Everything "usual" for one month, in one query over `spending`. */
export async function usualFor(db: D1Database, month: string): Promise<Usual> {
  const months = await usualMonths(db, month);
  const empty: Usual = { month, months, income: 0, expenses: 0, income_months: [], by_category: [], by_group: [] };
  if (months.length === 0) return empty;

  const { results } = await db
    .prepare(
      `SELECT substr(t.date, 1, 7) AS month, t.category_id AS cid, g.name AS gname,
              SUM(CASE WHEN t.gross_amount > 0 THEN t.amount ELSE 0 END) AS income,
              SUM(CASE WHEN t.gross_amount < 0 THEN -t.amount ELSE 0 END) AS expense
       FROM spending t
       LEFT JOIN categories c ON c.id = t.category_id
       LEFT JOIN category_groups g ON g.id = c.group_id
       WHERE substr(t.date, 1, 7) >= ? AND substr(t.date, 1, 7) < ?
       GROUP BY month, t.category_id`
    )
    .bind(months[0], month)
    .all<{ month: string; cid: number | null; gname: string | null; income: number; expense: number }>();

  const income = new Map<string, number>();
  const expense = new Map<string, number>();
  const perCat = new Map<number, Map<string, number>>();
  const perGroup = new Map<string, Map<string, number>>();
  const add = <K>(outer: Map<K, Map<string, number>>, k: K, m: string, v: number) => {
    let mm = outer.get(k);
    if (!mm) { mm = new Map(); outer.set(k, mm); }
    mm.set(m, (mm.get(m) ?? 0) + v);
  };
  for (const r of results) {
    income.set(r.month, (income.get(r.month) ?? 0) + r.income);
    expense.set(r.month, (expense.get(r.month) ?? 0) + r.expense);
    if (r.expense > 0 && r.cid !== null) {
      add(perCat, r.cid, r.month, r.expense);
      if (r.gname) add(perGroup, r.gname, r.month, r.expense);
    }
  }
  // Every window month takes part; a month with nothing in it is a zero.
  const over = (mm: Map<string, number>) => median(months.map((m) => mm.get(m) ?? 0));

  return {
    month,
    months,
    income: over(income),
    expenses: over(expense),
    income_months: months.map((m) => ({ month: m, amount: income.get(m) ?? 0 })),
    by_category: [...perCat].map(([category_id, mm]) => ({ category_id, usual: over(mm) })),
    by_group: [...perGroup].map(([group_name, mm]) => ({ group_name, usual: over(mm) })),
  };
}
