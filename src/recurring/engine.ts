// Recurring-items engine. Runs from the daily Cron Trigger (and the manual
// /api/recurring/run endpoint). Materializes due items into transactions with
// source='recurring'. Idempotent: never double-posts for the same
// recurring_id + date — checked against the DB before every insert.

import { isIsoDate } from '../lib/dates';

export type RecurringItem = {
  id: number;
  name: string;
  kind: 'expense' | 'income' | 'transfer' | 'interest';
  account_id: number;
  to_account_id: number | null;
  category_id: number | null;
  amount: number | null; // signed cents; NULL for kind='interest'
  schedule: string;
  start_date: string;
  end_date: string | null;
  auto_post: number;
  active: number;
};

export type Schedule =
  | { type: 'monthly'; day: number }
  | { type: 'yearly'; monthDay: string }
  | { type: 'weekly'; dow: number };

const DOW: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

/** Parse 'monthly:1' | 'yearly:03-15' | 'weekly:mon'. Throws on anything else. */
export function parseSchedule(s: string): Schedule {
  const [type, arg] = s.split(':');
  if (type === 'monthly') {
    const day = Number(arg);
    if (!Number.isInteger(day) || day < 1 || day > 31) throw new Error(`bad monthly schedule: ${s}`);
    return { type: 'monthly', day };
  }
  if (type === 'yearly') {
    if (!/^\d{2}-\d{2}$/.test(arg ?? '')) throw new Error(`bad yearly schedule: ${s}`);
    return { type: 'yearly', monthDay: arg! };
  }
  if (type === 'weekly') {
    const dow = DOW[arg ?? ''];
    if (dow === undefined) throw new Error(`bad weekly schedule: ${s}`);
    return { type: 'weekly', dow };
  }
  throw new Error(`unknown schedule: ${s}`);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Is `date` (YYYY-MM-DD) a due date for `schedule`? Monthly days past the
 * month's end clamp to the last day (monthly:31 posts on Feb 28/29). */
export function isDue(schedule: string, date: string): boolean {
  const sched = parseSchedule(schedule);
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  if (sched.type === 'monthly') {
    return day === Math.min(sched.day, daysInMonth(year, month));
  }
  if (sched.type === 'yearly') {
    const target = sched.monthDay === '02-29' && daysInMonth(year, 2) === 28 ? '02-28' : sched.monthDay;
    return date.slice(5) === target;
  }
  return new Date(`${date}T00:00:00Z`).getUTCDay() === sched.dow;
}

/**
 * Payout dates for interest come from the ACCOUNT, not from a recurring item's
 * schedule: `interest_day` of every month / quarter (Jan Apr Jul Oct) / year.
 *
 * The day is clamped to the month's length the same way a `monthly:31` schedule
 * is, so an account paying on the 31st still pays in February.
 */
export function isInterestDue(
  compound: 'monthly' | 'quarterly' | 'yearly',
  date: string,
  day: number = 1
): boolean {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  if (Number(date.slice(8, 10)) !== Math.min(day, daysInMonth(year, month))) return false;
  if (compound === 'monthly') return true;
  if (compound === 'quarterly') return month === 1 || month === 4 || month === 7 || month === 10;
  return month === 1;
}

export function periodsPerYear(compound: 'monthly' | 'quarterly' | 'yearly'): number {
  return compound === 'monthly' ? 12 : compound === 'quarterly' ? 4 : 1;
}

/** Interest for one period, in cents, off the current balance. */
export function interestCents(balance: number, ratePercent: number, compound: 'monthly' | 'quarterly' | 'yearly'): number {
  return Math.round((balance * ratePercent) / 100 / periodsPerYear(compound));
}

function shiftDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

type ItemWithAccount = RecurringItem & {
  interest_rate: number | null;
  interest_compound: 'monthly' | 'quarterly' | 'yearly' | null;
  interest_day: number;
};

/**
 * Post everything due up to `today`. Looks back a few days so a missed cron
 * run self-heals; idempotency makes the overlap harmless.
 */
export async function runRecurringEngine(
  db: D1Database,
  today: string,
  lookbackDays = 7
): Promise<{ posted: number; skipped: number }> {
  if (!isIsoDate(today)) throw new Error(`bad date: ${today}`);

  const { results: items } = await db
    .prepare(
      `SELECT r.*, a.interest_rate, a.interest_compound, a.interest_day
       FROM recurring_items r
       JOIN accounts a ON a.id = r.account_id
       WHERE r.active = 1 AND r.auto_post = 1 AND r.start_date <= ?`
    )
    .bind(today)
    .all<ItemWithAccount>();

  let posted = 0;
  let skipped = 0;

  for (const item of items) {
    for (let offset = lookbackDays; offset >= 0; offset--) {
      const date = shiftDays(today, -offset);
      if (date < item.start_date) continue;
      if (item.end_date && date > item.end_date) continue;

      const due =
        item.kind === 'interest'
          ? item.interest_compound !== null && isInterestDue(item.interest_compound, date, item.interest_day)
          : isDue(item.schedule, date);
      if (!due) continue;

      // Idempotency: one recurring_id + date, ever.
      const existing = await db
        .prepare('SELECT id FROM transactions WHERE recurring_id = ? AND date = ? LIMIT 1')
        .bind(item.id, date)
        .first();
      if (existing) {
        skipped++;
        continue;
      }

      if (item.kind === 'interest') {
        if (item.interest_rate === null || item.interest_compound === null) continue;
        // As of the accrual date, like accrueAccountInterest: a run healing a
        // missed cron must not pay back-dated interest on today's balance.
        const bal = await db
          .prepare(
            `SELECT a.opening_balance + COALESCE(SUM(t.amount), 0) AS balance
             FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id AND t.date <= ?
             WHERE a.id = ? GROUP BY a.id`
          )
          .bind(date, item.account_id)
          .first<{ balance: number }>();
        const amount = interestCents(bal?.balance ?? 0, item.interest_rate, item.interest_compound);
        if (amount === 0) continue;
        await db
          .prepare(
            `INSERT INTO transactions (account_id, date, amount, payee, category_id, source, recurring_id)
             VALUES (?, ?, ?, ?, ?, 'recurring', ?)`
          )
          .bind(item.account_id, date, amount, item.name, item.category_id, item.id)
          .run();
        posted++;
      } else if (item.kind === 'transfer') {
        if (item.to_account_id === null || item.amount === null) continue;
        const magnitude = Math.abs(item.amount);
        const group = crypto.randomUUID();
        const insert = db.prepare(
          `INSERT INTO transactions (account_id, date, amount, payee, source, recurring_id, transfer_group)
           VALUES (?, ?, ?, ?, 'recurring', ?, ?)`
        );
        await db.batch([
          insert.bind(item.account_id, date, -magnitude, item.name, item.id, group),
          insert.bind(item.to_account_id, date, magnitude, item.name, item.id, group),
        ]);
        posted++;
      } else {
        if (item.amount === null || item.amount === 0) continue;
        await db
          .prepare(
            `INSERT INTO transactions (account_id, date, amount, payee, category_id, source, recurring_id)
             VALUES (?, ?, ?, ?, ?, 'recurring', ?)`
          )
          .bind(item.account_id, date, item.amount, item.name, item.category_id, item.id)
          .run();
        posted++;
      }
    }
  }

  const accrued = await accrueAccountInterest(db, today, lookbackDays);
  return { posted: posted + accrued.posted, skipped: skipped + accrued.skipped };
}

/**
 * Interest for accounts that carry a rate but no `kind='interest'` recurring item.
 *
 * The rate and the compounding period are ACCOUNT fields, so filling them in is
 * the whole setup — requiring a second bookkeeping row to make them do anything
 * was a trap that left a 2.25% savings account silently earning nothing for
 * months. An account that DOES have an interest item is skipped here; that item
 * still posts it above, with its own start/end dates.
 *
 * Idempotency has no `recurring_id` to hang off, so the key is the row's own
 * shape: one `source='recurring'` row with a NULL `recurring_id`, per account,
 * per date.
 *
 * The row files itself under the `is_interest` category, so filling in an
 * account's rate, payout period and day is the entire setup — there is nothing
 * left to categorize by hand every month. Interest charged on a negative balance
 * is deliberately left uncategorized instead: it is an expense, and quietly
 * filing it under an income category would corrupt every report that trusts a
 * category's `kind`. That case lands in the Inbox to be named.
 */
async function accrueAccountInterest(
  db: D1Database,
  today: string,
  lookbackDays: number
): Promise<{ posted: number; skipped: number }> {
  const [{ results: accounts }, { results: tracked }, interestCat] = await Promise.all([
    db
      .prepare(
        `SELECT id, interest_rate, interest_compound, interest_day FROM accounts
         WHERE archived = 0 AND interest_rate IS NOT NULL AND interest_rate != 0
           AND interest_compound IS NOT NULL`
      )
      .all<{
        id: number;
        interest_rate: number;
        interest_compound: 'monthly' | 'quarterly' | 'yearly';
        interest_day: number;
      }>(),
    db
      .prepare(`SELECT DISTINCT account_id FROM recurring_items WHERE active = 1 AND kind = 'interest'`)
      .all<{ account_id: number }>(),
    db.prepare(`SELECT id FROM categories WHERE is_interest = 1 AND archived = 0 LIMIT 1`).first<{ id: number }>(),
  ]);
  const hasItem = new Set(tracked.map((r) => r.account_id));

  let posted = 0;
  let skipped = 0;
  for (const acc of accounts) {
    if (hasItem.has(acc.id)) continue;
    for (let offset = lookbackDays; offset >= 0; offset--) {
      const date = shiftDays(today, -offset);
      if (!isInterestDue(acc.interest_compound, date, acc.interest_day)) continue;

      const existing = await db
        .prepare(
          `SELECT id FROM transactions
           WHERE account_id = ? AND date = ? AND source = 'recurring' AND recurring_id IS NULL LIMIT 1`
        )
        .bind(acc.id, date)
        .first();
      if (existing) {
        skipped++;
        continue;
      }

      // Balance as it stood on the accrual date, not today — so a run that heals
      // a missed cron pays the interest the account actually earned back then.
      const bal = await db
        .prepare(
          `SELECT a.opening_balance + COALESCE(SUM(t.amount), 0) AS balance
           FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id AND t.date <= ?
           WHERE a.id = ? GROUP BY a.id`
        )
        .bind(date, acc.id)
        .first<{ balance: number }>();
      const amount = interestCents(bal?.balance ?? 0, acc.interest_rate, acc.interest_compound);
      if (amount === 0) continue;

      await db
        .prepare(
          `INSERT INTO transactions (account_id, date, amount, payee, category_id, source)
           VALUES (?, ?, ?, 'Interest', ?, 'recurring')`
        )
        .bind(acc.id, date, amount, amount > 0 ? (interestCat?.id ?? null) : null)
        .run();
      posted++;
    }
  }
  return { posted, skipped };
}

/** Next due date strictly after `after`, within one year. Null if none (ended). */
export function nextDue(
  item: Pick<RecurringItem, 'schedule' | 'kind' | 'start_date' | 'end_date'>,
  after: string,
  compound?: 'monthly' | 'quarterly' | 'yearly' | null,
  interestDay?: number | null
): string | null {
  let date = after;
  for (let i = 0; i < 366; i++) {
    date = shiftDays(date, 1);
    if (date < item.start_date) continue;
    if (item.end_date && date > item.end_date) return null;
    const due =
      item.kind === 'interest'
        ? compound != null && isInterestDue(compound, date, interestDay ?? 1)
        : isDue(item.schedule, date);
    if (due) return date;
  }
  return null;
}

/** Normalize an item's cost to a monthly equivalent in cents (for the
 * subscriptions overview). Interest items return null — amount varies. */
export function monthlyEquivalent(item: Pick<RecurringItem, 'kind' | 'amount' | 'schedule'>): number | null {
  if (item.kind === 'interest' || item.amount === null) return null;
  const sched = parseSchedule(item.schedule);
  if (sched.type === 'monthly') return item.amount;
  if (sched.type === 'yearly') return Math.round(item.amount / 12);
  return Math.round((item.amount * 52) / 12);
}
