import { Hono } from 'hono';
import type { Env } from '../types';
import { addMonthsIso, currentMonth } from '../lib/dates';
import { forecastHorizon } from '../forecast/engine';

const networth = new Hono<{ Bindings: Env }>();

const ASSET_TYPES = ['checking', 'savings', 'cash', 'investment'];

type AccountBalance = {
  id: number;
  name: string;
  type: string;
  balance: number;
  interest_rate: number | null;
  interest_compound: 'monthly' | 'quarterly' | 'yearly' | null;
  interest_day: number;
};

async function loadBalances(db: D1Database): Promise<AccountBalance[]> {
  const { results } = await db
    .prepare(
      `SELECT a.id, a.name, a.type, a.interest_rate, a.interest_compound, a.interest_day,
              a.opening_balance + COALESCE(SUM(t.amount), 0) AS balance
       FROM accounts a
       LEFT JOIN transactions t ON t.account_id = a.id
       GROUP BY a.id
       -- Archiving zeroes the balance (POST /accounts/:id/archive), so an archived
       -- account normally drops out here. If one still holds money it stays
       -- listed, or today's total would disagree with the history line below.
       HAVING a.archived = 0 OR balance <> 0
       ORDER BY a.type, a.name`
    )
    .all<AccountBalance>();
  return results;
}

// GET /api/networth?months=12 — current per-account balances grouped
// assets/liabilities, plus historical month-end net worth.
//
// Outstanding ADVANCES count as an asset. An advance is real money that left a
// real account, so balances already dropped — but it is owed back to you, and
// without carrying it here the identity
//     Δbalance = income − expenses − Δoutstanding
// would not tie out. What you are owed moves with each row's own date: the
// advance raises it on the day you fronted the money, each repayment
// lowers it on the day the money actually arrived.
networth.get('/', async (c) => {
  const months = Math.min(Math.max(Number(c.req.query('months') ?? 12) || 12, 1), 60);

  const [accounts, deltas, openings, advanceDeltas] = await Promise.all([
    loadBalances(c.env.DB),
    // History counts EVERY account, archived or not: archiving hides an account,
    // it doesn't rewrite the months when it held money (TODO 3.5).
    c.env.DB.prepare(
      `SELECT t.account_id, substr(t.date, 1, 7) AS month, SUM(t.amount) AS delta
       FROM transactions t
       GROUP BY t.account_id, month ORDER BY month`
    ).all<{ account_id: number; month: string; delta: number }>(),
    c.env.DB.prepare('SELECT id, opening_balance FROM accounts').all<{
      id: number;
      opening_balance: number;
    }>(),
    // Per-month change in what you are owed: advance rows push it up, the
    // offsets that settle them pull it back down.
    c.env.DB.prepare(
      `SELECT substr(t.date, 1, 7) AS month, -SUM(t.amount) AS delta
       FROM transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       LEFT JOIN transactions tgt ON tgt.id = t.offsets_id
       LEFT JOIN categories tc ON tc.id = tgt.category_id
       WHERE COALESCE(c.is_advance, 0) = 1 OR COALESCE(tc.is_advance, 0) = 1
       GROUP BY month ORDER BY month`
    ).all<{ month: string; delta: number }>(),
  ]);

  const accountAssets = accounts.filter((a) => ASSET_TYPES.includes(a.type)).reduce((s, a) => s + a.balance, 0);
  const liabilities = accounts.filter((a) => !ASSET_TYPES.includes(a.type)).reduce((s, a) => s + a.balance, 0);
  const advanceByMonth = new Map(advanceDeltas.results.map((r) => [r.month, r.delta]));
  const advancesOutstanding = advanceDeltas.results.reduce((s, r) => s + r.delta, 0);
  const assets = accountAssets + advancesOutstanding;

  // Month-end net worth: openings + cumulative transaction deltas up to each month.
  const start = addMonthsIso(currentMonth(), -(months - 1));
  const totalOpening = openings.results.reduce((s, a) => s + a.opening_balance, 0);
  const history: { month: string; total: number }[] = [];
  let cumulative = totalOpening;
  let owed = 0;
  let di = 0;
  const rows = deltas.results;
  // Deltas from months before the window still count toward the running total.
  for (let m = rows.length > 0 && rows[0]!.month < start ? rows[0]!.month : start; m <= currentMonth(); m = addMonthsIso(m, 1)) {
    while (di < rows.length && rows[di]!.month === m) {
      cumulative += rows[di]!.delta;
      di++;
    }
    owed += advanceByMonth.get(m) ?? 0;
    if (m >= start) history.push({ month: m, total: cumulative + owed });
  }

  return c.json({
    accounts,
    assets,
    account_assets: accountAssets,
    advances_outstanding: advancesOutstanding,
    liabilities,
    total: assets + liabilities,
    history,
  });
});

// GET /api/networth/projection?months=6 — simulate net worth forward via the
// shared forecast engine: recurring items (incl. auto_post=0 estimates) + each
// account's usual variable drift learned from history + interest, with a band
// that widens over the horizon. A simulation only: writes nothing.
networth.get('/projection', async (c) => {
  const months = Math.min(Math.max(Number(c.req.query('months') ?? 6) || 6, 1), 12);
  const result = await forecastHorizon(c.env.DB, months);
  return c.json(result);
});

export default networth;
