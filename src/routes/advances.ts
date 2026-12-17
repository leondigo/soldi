import { Hono, type Context } from 'hono';
import type { Env } from '../types';
import { assertCents, formatCents } from '../lib/money';
import { applyNew, planOffsets, type OffsetRow } from '../lib/offsets';
import { isIsoDate, todayIso } from '../lib/dates';

/**
 * Advances — money you fronted that is not your spending.
 *
 * An advance is any transaction in a category flagged `is_advance` (seeded:
 * `anticipi`). It is already dropped from all spending math by the `spending`
 * view, so category totals are honest on day one. What is still owed to you is
 * the advance minus the offsets pointing at it — see migrations/0010.
 *
 * This file is the "Owed to me" screen's backend. The hard part of the feature
 * is not the model, it is the MATCHING: a €20 cash entry or an anonymous SEPA
 * transfer weeks later carries nothing saying which dinner it belongs to. So
 * candidates are proposed from here rather than interrogating every incoming
 * row in the Inbox — a positive row is far more often ordinary income.
 */
const advances = new Hono<{ Bindings: Env }>();

type AdvanceRow = {
  id: number;
  account_id: number;
  account_name: string;
  date: string;
  amount: number;
  payee: string | null;
  notes: string | null;
  category_id: number;
  category_name: string;
  split_group: string | null;
  debt: string | null;
  settled: number; // positive cents already repaid
};

const ADVANCE_SELECT = `
  SELECT t.id, t.account_id, a.name AS account_name, t.date, t.amount, t.payee, t.notes,
         t.category_id, c.name AS category_name, t.split_group, t.debt,
         COALESCE(o.settled, 0) AS settled
  FROM transactions t
  JOIN accounts a ON a.id = t.account_id
  JOIN categories c ON c.id = t.category_id
  LEFT JOIN (SELECT offsets_id, SUM(amount) AS settled FROM transactions
             WHERE offsets_id IS NOT NULL GROUP BY offsets_id) o ON o.offsets_id = t.id
  WHERE c.is_advance = 1
`;

/** Still owed on this advance, in positive cents. */
function remainingOf(row: AdvanceRow): number {
  return Math.abs(row.amount + row.settled);
}

function daysSince(iso: string): number {
  return Math.max(0, Math.round((Date.parse(todayIso()) - Date.parse(iso)) / 86400000));
}

async function loadAdvance(db: D1Database, id: number): Promise<AdvanceRow | null> {
  return db.prepare(`${ADVANCE_SELECT} AND t.id = ?`).bind(id).first<AdvanceRow>();
}

// GET /api/advances?status=open|settled|all — everything you have fronted.
advances.get('/', async (c) => {
  const status = c.req.query('status') ?? 'open';
  if (!['open', 'settled', 'all'].includes(status)) {
    return c.json({ error: 'status must be open, settled or all' }, 400);
  }

  const { results } = await c.env.DB.prepare(`${ADVANCE_SELECT} ORDER BY t.date DESC, t.id DESC`).all<AdvanceRow>();

  const rows = results
    .map((r) => ({
      ...r,
      remaining: remainingOf(r),
      age_days: daysSince(r.date),
    }))
    .filter((r) => (status === 'open' ? r.remaining > 0 : status === 'settled' ? r.remaining === 0 : true));

  // Repayments already attached, so the screen can show who has paid.
  const ids = rows.map((r) => r.id);
  let offsets: Record<number, unknown[]> = {};
  if (ids.length > 0) {
    const { results: offRows } = await c.env.DB.prepare(
      `SELECT t.id, t.offsets_id, t.date, t.amount, t.payee, t.notes, t.split_group, a.name AS account_name
       FROM transactions t JOIN accounts a ON a.id = t.account_id
       WHERE t.offsets_id IN (${ids.map(() => '?').join(', ')})
       ORDER BY t.date, t.id`
    )
      .bind(...ids)
      .all<{ id: number; offsets_id: number }>();
    offsets = offRows.reduce<Record<number, unknown[]>>((acc, o) => {
      (acc[o.offsets_id] ??= []).push(o);
      return acc;
    }, {});
  }

  const outstanding = rows.reduce((s, r) => s + r.remaining, 0);
  // Titles of debts still open, for autocomplete — a later coffee joins the tab.
  const debts = [...new Set(results.filter((r) => r.debt && remainingOf(r) > 0).map((r) => r.debt!))].sort();
  return c.json({
    advances: rows.map((r) => ({ ...r, offsets: offsets[r.id] ?? [] })),
    outstanding,
    debts,
  });
});

// GET /api/advances/summary — one number for the Net worth screen.
advances.get('/summary', async (c) => {
  const { results } = await c.env.DB.prepare(ADVANCE_SELECT).all<AdvanceRow>();
  const open = results.map(remainingOf).filter((r) => r > 0);
  return c.json({
    outstanding: open.reduce((s, r) => s + r, 0),
    open_count: open.length,
  });
});

type Candidate = {
  id: number;
  date: string;
  amount: number;
  payee: string | null;
  raw_description: string | null;
  account_name: string;
  category_name: string | null;
};

// GET /api/advances/:id/candidates and GET /api/advances/candidates?ids=1,2,3 —
// money already in the ledger that could be this repayment. With several ids
// (one debt: 22 + 10 + 8 € for one night out) the candidate is money that could
// repay the debt as a whole. Deterministic arithmetic + string matching, no LLM
// (same rule as the categorization engine).
//
// A candidate must be: positive, not already an offset, not a transfer leg or
// split part, dated on or after the earliest advance and within 180 days, and no
// larger than what is still owed (rounded up to the euro). Ranking: an exact hit
// on the remainder first, then a clean division of it (a €60 tab settled €20 at
// a time by three people), then a payee-name match, then date proximity.
async function candidatesFor(db: D1Database, list: AdvanceRow[]) {
  const remaining = list.reduce((s, a) => s + remainingOf(a), 0);
  if (remaining === 0) return { remaining: 0, candidates: [] };
  const from = list.map((a) => a.date).sort()[0]!;

  const cutoff = new Date(Date.parse(from) + 180 * 86400000).toISOString().slice(0, 10);
  // Rounded-up repayments are normal (44,99 € comes back as 45,00 €), so the
  // ceiling is the next whole euro rather than the exact remainder. The extra
  // becomes income when the link is made, not a bigger undo.
  const ceiling = Math.ceil(remaining / 100) * 100;
  const { results } = await db.prepare(
    `SELECT t.id, t.date, t.amount, t.payee, t.raw_description, a.name AS account_name,
            c.name AS category_name
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     LEFT JOIN categories c ON c.id = t.category_id
     WHERE t.amount > 0 AND t.amount <= ?
       AND t.date >= ? AND t.date <= ?
       AND t.offsets_id IS NULL AND t.transfer_group IS NULL AND t.split_group IS NULL
       AND t.excluded = 0
     ORDER BY t.date, t.id`
  )
    .bind(ceiling, from, cutoff)
    .all<Candidate>();

  // Names on the advances ("Marco, Luca, Giulia") and the debt title are the
  // strongest hints available.
  const names = [...new Set(list.flatMap((a) => [a.payee ?? '', a.debt ?? '']))]
    .flatMap((s) => s.split(/[,;/&]| e | and /i))
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 3);

  const scored = results.map((r) => {
    let score = 0;
    const reasons: string[] = [];
    if (r.amount === remaining) {
      score += 100;
      reasons.push('exactly what is still owed');
    } else if (r.amount > remaining) {
      score += 80;
      reasons.push(`rounded up — ${formatCents(r.amount - remaining)} more than owed`);
    } else if (remaining % r.amount === 0 && remaining / r.amount <= 6) {
      score += 60;
      reasons.push(`${remaining / r.amount} equal shares of what is owed`);
    }
    const hay = `${r.payee ?? ''} ${r.raw_description ?? ''}`.toLowerCase();
    const hit = names.find((n) => hay.includes(n));
    if (hit) {
      score += 50;
      reasons.push(`mentions "${hit}"`);
    }
    const gap = Math.round((Date.parse(r.date) - Date.parse(from)) / 86400000);
    score += Math.max(0, 30 - gap); // sooner is likelier
    return { ...r, score, reasons, days_after: gap };
  });

  scored.sort((a, b) => b.score - a.score || a.date.localeCompare(b.date));
  return { remaining, candidates: scored.slice(0, 25) };
}

/**
 * Load advances by id, keeping only the ones still open, oldest first — the
 * order a repayment fills them in when the screen does not say otherwise.
 * Returns an error string if an id is not an advance.
 */
async function loadOpen(db: D1Database, ids: number[]): Promise<AdvanceRow[] | string> {
  if (ids.length === 0 || !ids.every(Number.isInteger)) return 'ids must be advance ids';
  const out: AdvanceRow[] = [];
  for (const id of ids) {
    const a = await loadAdvance(db, id);
    if (!a) return 'advance not found';
    if (remainingOf(a) > 0) out.push(a);
  }
  return out.sort((x, y) => x.date.localeCompare(y.date) || x.id - y.id);
}

advances.get('/candidates', async (c) => {
  const ids = (c.req.query('ids') ?? '').split(',').filter(Boolean).map(Number);
  const list = await loadOpen(c.env.DB, ids);
  if (typeof list === 'string') return c.json({ error: list }, 400);
  return c.json(await candidatesFor(c.env.DB, list));
});

advances.get('/:id/candidates', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ error: 'bad request' }, 400);
  const advance = await loadAdvance(c.env.DB, id);
  if (!advance) return c.json({ error: 'advance not found' }, 404);
  return c.json(await candidatesFor(c.env.DB, [advance]));
});

// PATCH /api/advances/:id — { debt: string | null }. Give an advance a debt
// title (a person or an occasion); advances sharing one read as one debt.
// See migrations/0016.
advances.patch('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  if (!Number.isInteger(id) || !body || !('debt' in body)) return c.json({ error: 'debt is required' }, 400);
  if (body.debt !== null && typeof body.debt !== 'string') return c.json({ error: 'debt must be text or null' }, 400);
  const debt = typeof body.debt === 'string' ? body.debt.trim().replace(/\s+/g, ' ').slice(0, 80) || null : null;
  const advance = await loadAdvance(c.env.DB, id);
  if (!advance) return c.json({ error: 'only an advance can carry a debt title' }, 404);
  await c.env.DB.prepare('UPDATE transactions SET debt = ? WHERE id = ?').bind(debt, id).run();
  return c.json({ ok: true, debt });
});

// POST /api/advances/:id/settle and POST /api/advances/settle { advance_ids } —
// record a repayment that is NOT already in the ledger (cash handed to you) and
// link it in one step. Several ids settle one debt: the money fills them oldest
// first (lib/offsets.ts). To link money that is already there (an imported
// transfer), use POST /api/transactions/:id/offset.
async function settle(c: Context<{ Bindings: Env }>, ids: number[]) {
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: 'bad request' }, 400);
  const list = await loadOpen(c.env.DB, ids);
  if (typeof list === 'string') return c.json({ error: list }, list === 'advance not found' ? 404 : 400);
  if (list.length === 0) return c.json({ error: 'this advance is fully settled' }, 400);

  let amount: number;
  try {
    amount = assertCents(body.amount, 'amount');
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  if (amount <= 0) return c.json({ error: 'amount must be positive cents' }, 400);

  const date = body.date ?? todayIso();
  if (!isIsoDate(date)) return c.json({ error: 'date must be YYYY-MM-DD' }, 400);

  // Cash usually comes back into the cash account, but the caller decides.
  const first = list[0]!;
  const accountId = Number.isInteger(body.account_id) ? body.account_id : first.account_id;
  const account = await c.env.DB.prepare('SELECT id FROM accounts WHERE id = ?').bind(accountId).first();
  if (!account) return c.json({ error: 'account not found' }, 404);

  // A row that does not exist yet (id 0): only its sign and amount matter.
  const pending: OffsetRow = {
    id: 0, account_id: accountId, date, amount, payee: null, raw_description: null, notes: null,
    source: 'manual', excluded: 0, transfer_group: null, split_group: null, offsets_id: null,
  };
  // Handing back more than was owed (44,99 € settled with a 45,00 € note) is
  // normal. Only what was owed undoes the advances; the rest is real income.
  const plan = await planOffsets(c.env.DB, pending, list.map((a) => a.id), body.allow_excess === true);
  if ('error' in plan) {
    return c.json(plan.excess !== undefined ? { error: plan.error, remaining: plan.capacity, excess: plan.excess } : plan, 400);
  }
  await applyNew(
    c.env.DB,
    { account_id: accountId, date, payee: body.payee ?? first.debt ?? first.payee, notes: body.notes ?? null },
    plan
  );

  const after = await Promise.all(list.map((a) => loadAdvance(c.env.DB, a.id)));
  const remaining = after.reduce((s, a) => s + (a ? remainingOf(a) : 0), 0);
  return c.json({ ok: true, excess: plan.excess, remaining }, 201);
}

advances.post('/settle', async (c) => {
  // Hono caches the parsed body, so `settle` can read it again.
  const body = await c.req.json<{ advance_ids?: unknown }>().catch(() => null);
  if (!body || !Array.isArray(body.advance_ids)) return c.json({ error: 'advance_ids is required' }, 400);
  return settle(c, body.advance_ids as number[]);
});

advances.post('/:id/settle', (c) => settle(c, [Number(c.req.param('id'))]));

// POST /api/advances/:id/write-off — { category_id }. Somebody is never paying
// you back. The unsettled remainder stops being a loan and becomes real spending
// in a category of your choice — which is the only place "how much do I lose by
// picking up the bill" can honestly be read off.
//
// If part of the advance was repaid, the row is SPLIT: the repaid portion stays
// in the advance category (keeping the offsets attached to it, since a split
// reuses the original row as its first part) and the remainder takes the new
// category. A wholly unpaid advance is just recategorized.
advances.post('/:id/write-off', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  if (!Number.isInteger(id) || !body) return c.json({ error: 'bad request' }, 400);
  if (!Number.isInteger(body.category_id)) return c.json({ error: 'category_id is required' }, 400);

  const advance = await loadAdvance(c.env.DB, id);
  if (!advance) return c.json({ error: 'advance not found' }, 404);
  const remaining = remainingOf(advance);
  if (remaining === 0) return c.json({ error: 'this advance is fully settled' }, 400);

  const cat = await c.env.DB.prepare('SELECT id, kind, is_advance FROM categories WHERE id = ?')
    .bind(body.category_id)
    .first<{ id: number; kind: string; is_advance: number }>();
  if (!cat) return c.json({ error: 'category not found' }, 404);
  if (cat.is_advance === 1) return c.json({ error: 'write off into a real category, not another advance' }, 400);
  if (cat.kind !== 'expense') return c.json({ error: 'an unpaid advance becomes an expense' }, 400);

  if (advance.settled === 0) {
    await c.env.DB.prepare('UPDATE transactions SET category_id = ? WHERE id = ?')
      .bind(body.category_id, id)
      .run();
    return c.json({ ok: true, written_off: remaining, split: false });
  }

  // Parts must sum exactly to the original row and share its sign. `settled` always
  // has the opposite sign to the advance (an offset must), so negating it gives the
  // repaid portion in the advance's own sign.
  const sign = Math.sign(advance.amount);
  const settledPart = -advance.settled;
  const group = advance.split_group ?? crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE transactions SET amount = ?, split_group = ? WHERE id = ?').bind(
      settledPart,
      group,
      advance.id
    ),
    c.env.DB.prepare(
      `INSERT INTO transactions (account_id, date, amount, payee, notes, category_id, source, split_group)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      advance.account_id,
      advance.date,
      remaining * sign,
      advance.payee,
      body.notes ?? 'written off — never repaid',
      body.category_id,
      'manual',
      group
    ),
  ]);
  return c.json({ ok: true, written_off: remaining, split: true });
});

export default advances;
