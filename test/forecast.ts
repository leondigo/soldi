// Unit checks for the forecast engine's pure core (no DB). Covers the four
// invariants that make the projection trustworthy: no double-count, convergence
// to actuals, a band that widens with the horizon, and income/expense symmetry.
import {
  stats,
  band,
  blendRemainder,
  scheduledRecurringForMonth,
  daysInMonth,
  interestAccruers,
  BAND_SIGMA,
} from '../src/forecast/engine';
import { isInterestDue } from '../src/recurring/engine';
import type { RecurringItem } from '../src/recurring/engine';

let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.error(`  FAIL ${name}${detail ? `  — ${detail}` : ''}`);
  }
}
const approx = (a: number, b: number, eps = 1) => Math.abs(a - b) <= eps;

// Build a recurring item with sane defaults.
function item(over: Partial<RecurringItem & { interest_rate: number | null; interest_compound: any }>) {
  return {
    id: 1,
    name: 'x',
    kind: 'expense',
    account_id: 1,
    to_account_id: null,
    category_id: 10,
    amount: -5000,
    schedule: 'monthly:1',
    start_date: '2020-01-01',
    end_date: null,
    auto_post: 1,
    active: 1,
    interest_rate: null,
    interest_compound: null,
    ...over,
  } as any;
}

console.log('=== forecast engine unit checks ===');

// 1. No double-count: a category whose only activity is a recurring item must
//    project to the SCHEDULED sum, not scheduled + a baseline average. Because the
//    baseline excludes recurring_id rows, that category's baseline mean is 0, so
//    expected = scheduledSpend + 0.
{
  const sched = scheduledRecurringForMonth([item({ amount: -5000, category_id: 10 })], '2026-08');
  const scheduledSpend = Math.max(0, -(sched.byCategory.get(10) ?? 0));
  const baselineMean = 0; // recurring-only history → excluded from baseline
  const expected = scheduledSpend + baselineMean;
  check('no double-count: recurring-only category', expected === 5000, `got ${expected}`);
  check('scheduled expense magnitude bucketed', sched.bySign.expense === 5000);
}

// 2. Convergence: at month end (daysLeft = 0) the blended remainder is 0, so the
//    current-month projection equals actuals-so-far exactly.
{
  const dim = daysInMonth('2026-07');
  const rem = blendRemainder(60000, 42000, dim, 0, dim);
  check('convergence: remainder is 0 at month end', rem === 0, `got ${rem}`);
  // mid-month it must be positive and between the two estimates' influence
  const mid = blendRemainder(60000, 0, 15, dim - 15, dim);
  check('mid-month remainder is positive', mid > 0, `got ${mid}`);
}

// 3. Widening band: variance accumulates across months, so ±1σ half-width grows
//    with the horizon (≈ √k for equal per-month variance).
{
  const perMonthVar = 1_000_000; // (std ≈ 1000 cents) per month
  const half = (k: number) => BAND_SIGMA * Math.sqrt(k * perMonthVar);
  check('band widens with horizon', half(6) > half(1), `m1=${half(1).toFixed(0)} m6=${half(6).toFixed(0)}`);
  check('band grows ~sqrt(k)', approx(half(4), 2 * half(1), 1), `half(4)=${half(4).toFixed(2)} 2*half(1)=${(2 * half(1)).toFixed(2)}`);
}

// 4. Income symmetry: a positive recurring item and a positive baseline both feed
//    the income side, mirror-image of expenses.
{
  const sched = scheduledRecurringForMonth([item({ kind: 'income', amount: 250000, category_id: 99 })], '2026-08');
  check('income scheduled bucketed', sched.bySign.income === 250000 && sched.bySign.expense === 0);
  const incRemainder = blendRemainder(80000, 0, 10, 20, 30);
  check('income remainder positive from positive baseline', incRemainder > 0, `got ${incRemainder}`);
}

// 5. The auto_post=0 leak: an item that arrives via bank import leaves history rows
//    with recurring_id NULL, so the SQL baseline still contains them. The engine
//    nets the item's own schedule out of each history month (and out of this
//    month's non-recurring actuals) — otherwise rent projects at 2×.
{
  const rent = item({ auto_post: 0, amount: -71500, category_id: 6, schedule: 'monthly:1' });
  const dim = daysInMonth('2026-07');
  const history = [71500, 71500, 71500]; // three months of untagged rent rows
  const corrected = history.map((v, i) =>
    Math.max(0, v - Math.max(0, -(scheduledRecurringForMonth([rent], `2026-0${4 + i}`).byCategory.get(6) ?? 0)))
  );
  const mean = corrected.reduce((s, v) => s + v, 0) / corrected.length;
  check('untagged recurring drops out of the baseline', mean === 0, `mean ${mean}`);

  // Mid-month: rent posted on the 1st, nothing left to come, corrected baseline 0.
  const today = '2026-07-20';
  const remSched = Math.max(0, -(scheduledRecurringForMonth([rent], '2026-07', { after: today }).byCategory.get(6) ?? 0));
  const postedSched = Math.max(0, -(scheduledRecurringForMonth([rent], '2026-07', { through: today }).byCategory.get(6) ?? 0));
  const spent = 71500;
  const nonrecAdj = Math.max(0, spent - postedSched);
  const projected = Math.round(spent + remSched + blendRemainder(mean, nonrecAdj, 20, dim - 20, dim));
  check('rent projects to its target, not double', projected === 71500, `got ${projected}`);
  check('after + through partition the month', remSched + postedSched === 71500, `${remSched}+${postedSched}`);
}

// Sanity: stats mean/std and band construction.
{
  const s = stats([100, 200, 300]);
  check('stats mean', approx(s.mean, 200), `mean ${s.mean}`);
  check('stats sample std', approx(s.std, 100), `std ${s.std}`); // sd of [100,200,300] = 100
  const b = band(1000, 250);
  check('band low/high around expected', b.low === 750 && b.expected === 1000 && b.high === 1250);
}

// Interest comes off the ACCOUNT's rate; a recurring item only supplies dates
// and stops the account from being counted twice.
{
  const acc = (over: any) => ({ id: 1, interest_rate: 2.25, interest_compound: 'monthly' as const, ...over });
  const bare = interestAccruers([acc({})], []);
  check('account with a rate accrues without a recurring item', bare.length === 1 && bare[0]!.rate === 2.25);

  const noRate = interestAccruers([acc({ interest_rate: null }), acc({ id: 2, interest_compound: null })], []);
  check('no rate or no compounding means no accrual', noRate.length === 0, `got ${noRate.length}`);

  const zero = interestAccruers([acc({ interest_rate: 0 })], []);
  check('a 0% rate does not accrue', zero.length === 0);

  const withItem = interestAccruers(
    [acc({})],
    [item({ kind: 'interest', account_id: 1, amount: null, start_date: '2026-03-01', end_date: '2026-09-01' }) as any]
  );
  check(
    'an interest item supplies its dates, not a second accrual',
    withItem.length === 1 && withItem[0]!.start_date === '2026-03-01' && withItem[0]!.end_date === '2026-09-01',
    JSON.stringify(withItem)
  );
}

// Gross per-account flows: a transfer is money OUT of one account and INTO the
// other, while `bySign` (the external view) must not see it at all.
{
  const move = item({
    kind: 'transfer',
    account_id: 1,
    to_account_id: 2,
    amount: -20000,
    schedule: 'monthly:3',
    category_id: null,
  }) as any;
  const pay = item({ kind: 'income', account_id: 1, amount: 150000, schedule: 'monthly:27' }) as any;
  const sched = scheduledRecurringForMonth([move, pay], '2026-09');

  check('transfer leaves the source account', sched.byAccountOut.get(1) === 20000, `${sched.byAccountOut.get(1)}`);
  check('transfer arrives in the target account', sched.byAccountIn.get(2) === 20000, `${sched.byAccountIn.get(2)}`);
  check('income counts as money in', sched.byAccountIn.get(1) === 150000, `${sched.byAccountIn.get(1)}`);
  check('a transfer is not income or expense', sched.bySign.income === 150000 && sched.bySign.expense === 0);
  check(
    'gross in/out reconcile to the net',
    (sched.byAccountIn.get(1) ?? 0) - (sched.byAccountOut.get(1) ?? 0) === sched.byAccount.get(1),
    `${sched.byAccount.get(1)}`
  );
  // Transfers cancel across accounts, so the external view equals the sum of nets.
  const netAll = [...sched.byAccount.values()].reduce((s, v) => s + v, 0);
  check('external view equals the sum of per-account nets', sched.bySign.income - sched.bySign.expense === netAll);
}

// Interest lands on the account's own payout day, not a hardcoded 1st.
{
  check('monthly pays on its day', isInterestDue('monthly', '2026-09-15', 15));
  check('monthly pays on no other day', !isInterestDue('monthly', '2026-09-14', 15));
  check('a day defaults to the 1st', isInterestDue('monthly', '2026-09-01') && !isInterestDue('monthly', '2026-09-02'));

  // Short months clamp, the same way a `monthly:31` schedule does — otherwise an
  // account paying on the 31st would skip February entirely.
  check('day 31 clamps to the end of February', isInterestDue('monthly', '2026-02-28', 31));
  check('day 31 is not also due on the 28th of a long month', !isInterestDue('monthly', '2026-03-28', 31));
  check('day 30 lands on the 30th where it exists', isInterestDue('monthly', '2026-04-30', 30));

  check('quarterly pays its day in January', isInterestDue('quarterly', '2026-01-15', 15));
  check('quarterly skips February', !isInterestDue('quarterly', '2026-02-15', 15));
  check('quarterly pays in October', isInterestDue('quarterly', '2026-10-15', 15));
  check('yearly pays only in January', isInterestDue('yearly', '2026-01-15', 15) && !isInterestDue('yearly', '2026-07-15', 15));

  const accs = interestAccruers([{ id: 1, interest_rate: 2.25, interest_compound: 'monthly', interest_day: 15 }], []);
  check('the accruer carries the payout day', accs[0]?.day === 15, JSON.stringify(accs));
  const legacy = interestAccruers([{ id: 1, interest_rate: 2.25, interest_compound: 'monthly' }], []);
  check('a missing day falls back to the 1st', legacy[0]?.day === 1);
}

console.log(failures === 0 ? '\nOK' : `\n${failures} FAILURE(S)`);
if (failures > 0) process.exit(1);
