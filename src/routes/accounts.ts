import { Hono } from 'hono';
import { ACCOUNT_TYPES, type Env } from '../types';
import { assertCents } from '../lib/money';
import { isIsoDate, todayIso } from '../lib/dates';

const accounts = new Hono<{ Bindings: Env }>();

/** Day of the month interest lands. 1–31; short months clamp at read time. */
function assertInterestDay(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 31) {
    throw new Error('interest_day must be a whole number between 1 and 31');
  }
  return value as number;
}

const BALANCE_SELECT = `
  SELECT a.id, a.name, a.type, a.opening_balance, a.currency,
         a.interest_rate, a.interest_compound, a.interest_day, a.archived,
         a.opening_balance + COALESCE(SUM(t.amount), 0) AS balance
  FROM accounts a
  LEFT JOIN transactions t ON t.account_id = a.id
`;

// GET /api/accounts — non-archived with computed balances; ?archived=1 includes archived
accounts.get('/', async (c) => {
  const includeArchived = c.req.query('archived') === '1';
  const where = includeArchived ? '' : 'WHERE a.archived = 0';
  const { results } = await c.env.DB.prepare(
    `${BALANCE_SELECT} ${where} GROUP BY a.id ORDER BY a.archived, a.type, a.name`
  ).all();
  return c.json(results);
});

accounts.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.name !== 'string' || body.name.trim() === '') {
    return c.json({ error: 'name is required' }, 400);
  }
  if (!ACCOUNT_TYPES.includes(body.type)) {
    return c.json({ error: `type must be one of ${ACCOUNT_TYPES.join(', ')}` }, 400);
  }
  let openingBalance = 0;
  try {
    if (body.opening_balance !== undefined) openingBalance = assertCents(body.opening_balance, 'opening_balance');
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  const interestRate = body.interest_rate ?? null;
  const interestCompound = body.interest_compound ?? null;
  if (interestRate !== null && typeof interestRate !== 'number') {
    return c.json({ error: 'interest_rate must be a number (annual %)' }, 400);
  }
  if (interestCompound !== null && !['monthly', 'quarterly', 'yearly'].includes(interestCompound)) {
    return c.json({ error: 'interest_compound must be monthly, quarterly or yearly' }, 400);
  }
  let interestDay = 1;
  try {
    if (body.interest_day !== undefined) interestDay = assertInterestDay(body.interest_day);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }

  const row = await c.env.DB.prepare(
    `INSERT INTO accounts (name, type, opening_balance, interest_rate, interest_compound, interest_day)
     VALUES (?, ?, ?, ?, ?, ?) RETURNING *`
  )
    .bind(body.name.trim(), body.type, openingBalance, interestRate, interestCompound, interestDay)
    .first();
  return c.json({ ...row, balance: openingBalance }, 201);
});

accounts.patch('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  if (!Number.isInteger(id) || !body) return c.json({ error: 'bad request' }, 400);

  const sets: string[] = [];
  const binds: unknown[] = [];
  try {
    if (body.name !== undefined) {
      if (typeof body.name !== 'string' || body.name.trim() === '') throw new Error('name must be a non-empty string');
      sets.push('name = ?');
      binds.push(body.name.trim());
    }
    if (body.type !== undefined) {
      if (!ACCOUNT_TYPES.includes(body.type)) throw new Error('invalid type');
      sets.push('type = ?');
      binds.push(body.type);
    }
    if (body.opening_balance !== undefined) {
      sets.push('opening_balance = ?');
      binds.push(assertCents(body.opening_balance, 'opening_balance'));
    }
    if (body.interest_rate !== undefined) {
      if (body.interest_rate !== null && typeof body.interest_rate !== 'number') throw new Error('interest_rate must be a number or null');
      sets.push('interest_rate = ?');
      binds.push(body.interest_rate);
    }
    if (body.interest_compound !== undefined) {
      if (body.interest_compound !== null && !['monthly', 'quarterly', 'yearly'].includes(body.interest_compound)) {
        throw new Error('invalid interest_compound');
      }
      sets.push('interest_compound = ?');
      binds.push(body.interest_compound);
    }
    if (body.interest_day !== undefined) {
      sets.push('interest_day = ?');
      binds.push(assertInterestDay(body.interest_day));
    }
    if (body.archived !== undefined) {
      if (body.archived !== 0 && body.archived !== 1) throw new Error('archived must be 0 or 1');
      // Archiving goes through POST /:id/archive, which settles the balance
      // first. Unarchiving is harmless and stays here.
      if (body.archived === 1) throw new Error('archive with POST /api/accounts/:id/archive');
      sets.push('archived = ?');
      binds.push(body.archived);
    }
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  if (sets.length === 0) return c.json({ error: 'nothing to update' }, 400);

  const row = await c.env.DB.prepare(`UPDATE accounts SET ${sets.join(', ')} WHERE id = ? RETURNING *`)
    .bind(...binds, id)
    .first();
  if (!row) return c.json({ error: 'account not found' }, 404);

  const bal = await c.env.DB.prepare(
    `${BALANCE_SELECT} WHERE a.id = ? GROUP BY a.id`
  ).bind(id).first();
  return c.json(bal);
});

// POST /api/accounts/:id/archive — { transfer_to?: account id }.
//
// An archived account stays in net-worth HISTORY forever (archiving hides it
// from lists, it never rewrites the past). For that to be safe its balance must
// be zero from the archive date on, so any money left is settled first, today:
//   - transfer_to given → an ordinary transfer to/from that account (a debt on
//     the archived account is paid off from it);
//   - otherwise → written off: one `excluded` row that zeroes the balance, so it
//     shows as a dated step in net worth and never as spending.
accounts.post('/:id/archive', async (c) => {
  const id = Number(c.req.param('id'));
  const body = (await c.req.json().catch(() => ({}))) ?? {};
  if (!Number.isInteger(id)) return c.json({ error: 'bad request' }, 400);

  const acct = await c.env.DB.prepare(
    `SELECT a.archived, a.opening_balance + COALESCE(SUM(t.amount), 0) AS balance
     FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id
     WHERE a.id = ? GROUP BY a.id`
  ).bind(id).first<{ archived: number; balance: number }>();
  if (!acct) return c.json({ error: 'account not found' }, 404);
  if (acct.archived) return c.json({ error: 'account is already archived' }, 409);

  const to = body.transfer_to ?? null;
  if (to !== null) {
    if (!Number.isInteger(to) || to === id) return c.json({ error: 'transfer_to must be another account' }, 400);
    const dest = await c.env.DB.prepare('SELECT id FROM accounts WHERE id = ? AND archived = 0').bind(to).first();
    if (!dest) return c.json({ error: 'transfer_to account not found' }, 404);
  }

  const date = todayIso();
  const stmts: D1PreparedStatement[] = [];
  let settled: 'none' | 'transfer' | 'write_off' = 'none';
  if (acct.balance !== 0) {
    if (to !== null) {
      settled = 'transfer';
      const group = crypto.randomUUID();
      const insert = c.env.DB.prepare(
        `INSERT INTO transactions (account_id, date, amount, payee, notes, source, transfer_group)
         VALUES (?, ?, ?, ?, 'Closing balance on archive', 'manual', ?)`
      );
      // Money flows out of the archived account if it holds some, into it if it owes.
      const [from, into, amt] = acct.balance > 0 ? [id, to, acct.balance] : [to, id, -acct.balance];
      stmts.push(
        insert.bind(from, date, -amt, 'Transfer out', group),
        insert.bind(into, date, amt, 'Transfer in', group)
      );
    } else {
      settled = 'write_off';
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO transactions (account_id, date, amount, payee, notes, source, excluded)
           VALUES (?, ?, ?, 'Written off on archive', NULL, 'manual', 1)`
        ).bind(id, date, -acct.balance)
      );
    }
  }
  stmts.push(c.env.DB.prepare('UPDATE accounts SET archived = 1 WHERE id = ?').bind(id));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, settled, amount: acct.balance, date });
});

// POST /api/accounts/:id/reconcile — { target_balance, date?, notes? }.
// Posts a single excluded adjustment transaction for (target − current computed
// balance) so the account balance matches reality to the cent. The entry counts
// toward the balance but is excluded from all spending/income/budget math.
accounts.post('/:id/reconcile', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  if (!Number.isInteger(id) || !body) return c.json({ error: 'bad request' }, 400);

  let target: number;
  try {
    target = assertCents(body.target_balance, 'target_balance');
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  const date = body.date ?? todayIso();
  if (typeof date !== 'string' || !isIsoDate(date)) return c.json({ error: 'date must be YYYY-MM-DD' }, 400);

  const current = await c.env.DB.prepare(
    `SELECT a.opening_balance + COALESCE(SUM(t.amount), 0) AS balance
     FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id
     WHERE a.id = ? GROUP BY a.id`
  ).bind(id).first<{ balance: number }>();
  if (!current) return c.json({ error: 'account not found' }, 404);

  const delta = target - current.balance;
  if (delta === 0) {
    return c.json({ ok: true, adjusted: false, balance: current.balance, transaction: null });
  }

  const notes = typeof body.notes === 'string' && body.notes.trim() !== '' ? body.notes.trim() : null;
  const row = await c.env.DB.prepare(
    `INSERT INTO transactions (account_id, date, amount, payee, notes, source, excluded)
     VALUES (?, ?, ?, 'Balance adjustment', ?, 'manual', 1) RETURNING *`
  )
    .bind(id, date, delta, notes)
    .first();
  return c.json({ ok: true, adjusted: true, balance: target, transaction: row }, 201);
});

export default accounts;
