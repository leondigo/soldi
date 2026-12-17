import { Hono } from 'hono';
import { TRANSACTION_SOURCES, type Env } from '../types';
import { assertCents, formatCents } from '../lib/money';
import { OFFSET_COLS, applyToRow, isRepaymentSplit, planOffsets, unlinkOffset, type OffsetRow } from '../lib/offsets';
import { isIsoDate, isIsoMonth } from '../lib/dates';

const transactions = new Hono<{ Bindings: Env }>();

// The raw ledger, not the `spending` view: this list must show everything,
// including transfers, excluded rows and offsets. `offset_sum` is what has been
// refunded/repaid against a row (so the UI can render gross -> net), and the
// offset_target_* columns describe what an offset row itself undoes.
const LIST_SELECT = `
  SELECT t.id, t.account_id, a.name AS account_name, t.date, t.amount,
         t.payee, t.raw_description, t.notes, t.category_id, c.name AS category_name,
         COALESCE(c.is_advance, 0) AS is_advance,
         t.source, t.recurring_id, t.transfer_group, t.split_group, t.excluded,
         t.offsets_id, COALESCE(o.offset_sum, 0) AS offset_sum, t.debt,
         tgt.date AS offset_target_date, tgt.amount AS offset_target_amount,
         tgt.payee AS offset_target_payee, tc.name AS offset_target_category,
         t.created_at
  FROM transactions t
  JOIN accounts a ON a.id = t.account_id
  LEFT JOIN categories c ON c.id = t.category_id
  LEFT JOIN (SELECT offsets_id, SUM(amount) AS offset_sum FROM transactions
             WHERE offsets_id IS NOT NULL GROUP BY offsets_id) o ON o.offsets_id = t.id
  LEFT JOIN transactions tgt ON tgt.id = t.offsets_id
  LEFT JOIN categories tc ON tc.id = tgt.category_id
`;

const SORTS: Record<string, string> = {
  date_desc: 't.date DESC, t.id DESC',
  date_asc: 't.date ASC, t.id ASC',
  amount_desc: 't.amount DESC, t.date DESC, t.id DESC',
  amount_asc: 't.amount ASC, t.date DESC, t.id DESC',
};

type SplitPart = { amount: number; category_id: number | null; notes: string | null };

/**
 * A category's `kind` and the sign of the money filed under it must agree: an
 * expense category takes negative amounts, an income category positive ones.
 * The pickers in the UI already only offer matching categories; this is the
 * same rule at the API, so no other caller can file income under "caffè" and
 * corrupt everything that trusts `kind`. Returns an error string or null.
 */
async function kindProblem(db: D1Database, categoryIds: (number | null)[], amount: number): Promise<string | null> {
  const ids = [...new Set(categoryIds.filter((id): id is number => id !== null))];
  if (ids.length === 0) return null;
  const { results } = await db
    .prepare(`SELECT id, name, kind FROM categories WHERE id IN (${ids.map(() => '?').join(', ')})`)
    .bind(...ids)
    .all<{ id: number; name: string; kind: string }>();
  if (results.length !== ids.length) return 'category not found';
  const want = amount < 0 ? 'expense' : 'income';
  const bad = results.find((r) => r.kind !== want);
  return bad ? `"${bad.name}" is an ${bad.kind} category and cannot hold ${want === 'expense' ? 'an expense' : 'income'}` : null;
}

/**
 * Validate the parts of a split against the whole it replaces.
 *
 * Money is integer cents, so the parts must sum **exactly** to the total — we
 * never distribute a rounding remainder. Every part carries the same sign as the
 * whole, so a €35 expense can't secretly contain a €5 income leg.
 */
async function parseSplitParts(db: D1Database, total: number, raw: unknown): Promise<SplitPart[]> {
  if (!Array.isArray(raw) || raw.length < 2) {
    throw new Error('splits must be an array of at least 2 parts');
  }
  const parts: SplitPart[] = [];
  let sum = 0;
  for (const p of raw) {
    if (!p || typeof p !== 'object') throw new Error('each split part must be an object');
    const part = p as Record<string, unknown>;
    const amount = assertCents(part.amount, 'split amount');
    if (amount === 0) throw new Error('a split part must not be zero');
    if (Math.sign(amount) !== Math.sign(total)) {
      throw new Error('every split part must have the same sign as the transaction');
    }
    const categoryId = part.category_id ?? null;
    if (categoryId !== null && !Number.isInteger(categoryId)) {
      throw new Error('split category_id must be an integer or null');
    }
    sum += amount;
    parts.push({
      amount,
      category_id: categoryId as number | null,
      notes: typeof part.notes === 'string' && part.notes.trim() !== '' ? part.notes.trim() : null,
    });
  }
  if (sum !== total) throw new Error(`split parts sum to ${sum} cents, expected ${total}`);

  const problem = await kindProblem(db, parts.map((p) => p.category_id), total);
  if (problem) throw new Error(problem);
  return parts;
}

// GET /api/transactions?month=&from=&to=&account_id=&category_id=&direction=&q=&uncategorized=1&sort=&limit=&offset=
transactions.get('/', async (c) => {
  const where: string[] = [];
  const binds: unknown[] = [];

  const month = c.req.query('month');
  if (month !== undefined) {
    if (!isIsoMonth(month)) return c.json({ error: 'month must be YYYY-MM' }, 400);
    where.push("substr(t.date, 1, 7) = ?");
    binds.push(month);
  }
  const from = c.req.query('from');
  if (from !== undefined) {
    if (!isIsoDate(from)) return c.json({ error: 'from must be YYYY-MM-DD' }, 400);
    where.push('t.date >= ?');
    binds.push(from);
  }
  const to = c.req.query('to');
  if (to !== undefined) {
    if (!isIsoDate(to)) return c.json({ error: 'to must be YYYY-MM-DD' }, 400);
    where.push('t.date <= ?');
    binds.push(to);
  }
  const direction = c.req.query('direction');
  if (direction !== undefined) {
    if (direction === 'expense') where.push('t.amount < 0 AND t.transfer_group IS NULL AND t.offsets_id IS NULL');
    else if (direction === 'income') where.push('t.amount > 0 AND t.transfer_group IS NULL AND t.offsets_id IS NULL');
    else if (direction === 'transfer') where.push('t.transfer_group IS NOT NULL');
    else if (direction === 'offset') where.push('t.offsets_id IS NOT NULL');
    else return c.json({ error: 'direction must be expense, income, transfer or offset' }, 400);
  }
  const accountId = c.req.query('account_id');
  if (accountId !== undefined) {
    where.push('t.account_id = ?');
    binds.push(Number(accountId));
  }
  const categoryId = c.req.query('category_id');
  if (categoryId !== undefined) {
    where.push('t.category_id = ?');
    binds.push(Number(categoryId));
  }
  // ?excluded=1 → only flagged/adjustment rows; =0 → only normal rows; absent → all.
  const excluded = c.req.query('excluded');
  if (excluded === '1') where.push('t.excluded = 1');
  else if (excluded === '0') where.push('t.excluded = 0');
  if (c.req.query('uncategorized') === '1') {
    where.push('t.category_id IS NULL AND t.transfer_group IS NULL AND t.excluded = 0 AND t.offsets_id IS NULL');
  }
  const q = c.req.query('q');
  if (q) {
    where.push('(t.payee LIKE ? OR t.raw_description LIKE ? OR t.notes LIKE ?)');
    const like = `%${q}%`;
    binds.push(like, like, like);
  }

  const sort = c.req.query('sort') ?? 'date_desc';
  const orderBy = SORTS[sort];
  if (!orderBy) return c.json({ error: `sort must be one of ${Object.keys(SORTS).join(', ')}` }, 400);

  const limit = Math.min(Number(c.req.query('limit') ?? 100) || 100, 500);
  const offset = Number(c.req.query('offset') ?? 0) || 0;
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  // What the WHOLE filtered set adds up to, not just the page on screen. Same
  // definition as the `spending` view (no transfers, excluded, offset or advance
  // rows; a refunded row counts net), with the sign taken from the gross amount.
  const counts = [
    ...where,
    't.transfer_group IS NULL AND t.excluded = 0 AND t.offsets_id IS NULL AND COALESCE(c.is_advance, 0) = 0',
  ].join(' AND ');
  const [rows, count, sums] = await Promise.all([
    c.env.DB.prepare(`${LIST_SELECT} ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
      .bind(...binds, limit, offset)
      .all(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM transactions t ${whereSql}`)
      .bind(...binds)
      .first<{ n: number }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(CASE WHEN t.amount > 0 THEN t.amount + COALESCE(o.offset_sum, 0) ELSE 0 END), 0) AS income,
              COALESCE(SUM(CASE WHEN t.amount < 0 THEN t.amount + COALESCE(o.offset_sum, 0) ELSE 0 END), 0) AS expenses
       FROM transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       LEFT JOIN (SELECT offsets_id, SUM(amount) AS offset_sum FROM transactions
                  WHERE offsets_id IS NOT NULL GROUP BY offsets_id) o ON o.offsets_id = t.id
       WHERE ${counts}`
    )
      .bind(...binds)
      .first<{ income: number; expenses: number }>(),
  ]);
  return c.json({
    transactions: rows.results,
    total: count?.n ?? 0,
    summary: { income: sums?.income ?? 0, expenses: sums?.expenses ?? 0 },
    limit,
    offset,
  });
});

// POST /api/transactions — manual entry. amount is integer cents, negative = expense.
transactions.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: 'invalid JSON' }, 400);

  if (!Number.isInteger(body.account_id)) return c.json({ error: 'account_id is required' }, 400);
  if (typeof body.date !== 'string' || !isIsoDate(body.date)) return c.json({ error: 'date must be YYYY-MM-DD' }, 400);
  let amount: number;
  try {
    amount = assertCents(body.amount, 'amount');
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  if (amount === 0) return c.json({ error: 'amount must not be zero' }, 400);

  const source = body.source ?? 'manual';
  if (!TRANSACTION_SOURCES.includes(source)) return c.json({ error: 'invalid source' }, 400);

  const account = await c.env.DB.prepare('SELECT id FROM accounts WHERE id = ?').bind(body.account_id).first();
  if (!account) return c.json({ error: 'account not found' }, 404);

  const categoryId = body.category_id ?? null;
  if (categoryId !== null && body.splits === undefined) {
    if (!Number.isInteger(categoryId)) return c.json({ error: 'category_id must be an integer or null' }, 400);
    const problem = await kindProblem(c.env.DB, [categoryId], amount);
    if (problem) return c.json({ error: problem }, problem === 'category not found' ? 404 : 400);
  }

  const excluded = body.excluded ? 1 : 0;

  // Split entry: one purchase spanning several categories becomes N sibling rows
  // sharing a split_group. `category_id` on the body is ignored — the parts carry
  // the categories. See migrations/0009 for why splits are rows, not a sub-table.
  if (body.splits !== undefined) {
    let parts: SplitPart[];
    try {
      parts = await parseSplitParts(c.env.DB, amount, body.splits);
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
    const group = crypto.randomUUID();
    const insert = c.env.DB.prepare(
      `INSERT INTO transactions (account_id, date, amount, payee, raw_description, notes, category_id, source, excluded, split_group)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    await c.env.DB.batch(
      parts.map((p) =>
        insert.bind(
          body.account_id,
          body.date,
          p.amount,
          body.payee ?? null,
          body.raw_description ?? null,
          p.notes ?? body.notes ?? null,
          p.category_id,
          source,
          excluded,
          group
        )
      )
    );
    const { results } = await c.env.DB.prepare(`${LIST_SELECT} WHERE t.split_group = ? ORDER BY t.id`)
      .bind(group)
      .all();
    return c.json({ split_group: group, transactions: results }, 201);
  }

  const row = await c.env.DB.prepare(
    `INSERT INTO transactions (account_id, date, amount, payee, raw_description, notes, category_id, source, excluded)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
  )
    .bind(
      body.account_id,
      body.date,
      amount,
      body.payee ?? null,
      body.raw_description ?? null,
      body.notes ?? null,
      categoryId,
      source,
      excluded
    )
    .first();
  return c.json(row, 201);
});

// POST /api/transactions/transfer — two linked legs; excluded from spending math.
transactions.post('/transfer', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: 'invalid JSON' }, 400);
  if (!Number.isInteger(body.from_account_id) || !Number.isInteger(body.to_account_id)) {
    return c.json({ error: 'from_account_id and to_account_id are required' }, 400);
  }
  if (body.from_account_id === body.to_account_id) return c.json({ error: 'accounts must differ' }, 400);
  if (typeof body.date !== 'string' || !isIsoDate(body.date)) return c.json({ error: 'date must be YYYY-MM-DD' }, 400);
  let amount: number;
  try {
    amount = assertCents(body.amount, 'amount');
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  if (amount <= 0) return c.json({ error: 'amount must be positive cents' }, 400);

  const accounts = await c.env.DB.prepare('SELECT id FROM accounts WHERE id IN (?, ?)')
    .bind(body.from_account_id, body.to_account_id)
    .all();
  if (accounts.results.length !== 2) return c.json({ error: 'account not found' }, 404);

  const group = crypto.randomUUID();
  const notes = body.notes ?? null;
  const insert = c.env.DB.prepare(
    `INSERT INTO transactions (account_id, date, amount, payee, notes, source, transfer_group)
     VALUES (?, ?, ?, ?, ?, 'manual', ?)`
  );
  await c.env.DB.batch([
    insert.bind(body.from_account_id, body.date, -amount, 'Transfer out', notes, group),
    insert.bind(body.to_account_id, body.date, amount, 'Transfer in', notes, group),
  ]);
  const { results } = await c.env.DB.prepare(`${LIST_SELECT} WHERE t.transfer_group = ? ORDER BY t.amount`)
    .bind(group)
    .all();
  return c.json({ transfer_group: group, transactions: results }, 201);
});

type SplittableRow = {
  id: number;
  account_id: number;
  date: string;
  amount: number;
  payee: string | null;
  raw_description: string | null;
  notes: string | null;
  source: string;
  excluded: number;
  transfer_group: string | null;
  split_group: string | null;
};

// POST /api/transactions/:id/split — { splits: [{ amount, category_id, notes? }, …] }
// Turns one transaction into N sibling rows. The original row is REUSED as the
// first part so its id, import_hash and recurring_id survive (import dedupe must
// keep working after a split); the remaining parts are new rows.
transactions.post('/:id/split', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ error: 'bad request' }, 400);
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: 'invalid JSON' }, 400);

  const row = await c.env.DB.prepare(
    `SELECT id, account_id, date, amount, payee, raw_description, notes, source, excluded,
            transfer_group, split_group, offsets_id,
            (SELECT COALESCE(SUM(amount), 0) FROM transactions o WHERE o.offsets_id = transactions.id) AS offset_sum
     FROM transactions WHERE id = ?`
  )
    .bind(id)
    .first<SplittableRow & { offsets_id: number | null; offset_sum: number }>();
  if (!row) return c.json({ error: 'transaction not found' }, 404);
  // A transfer leg has a mirror leg on the other account; splitting one side
  // would break the pairing. Split the spending, not the movement.
  if (row.transfer_group) return c.json({ error: 'a transfer cannot be split' }, 400);
  // An offset's identity is its link. The new parts would not carry it, so half
  // a refund would quietly turn back into income.
  if (row.offsets_id !== null) return c.json({ error: 'this row undoes another one — unlink it before splitting' }, 400);

  let parts: SplitPart[];
  try {
    parts = await parseSplitParts(c.env.DB, row.amount, body.splits);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }

  // Splitting a part of an existing split stays in the same group, so the
  // group still sums to the original purchase.
  const group = row.split_group ?? crypto.randomUUID();
  const [first, ...rest] = parts as [SplitPart, ...SplitPart[]];
  // Refunds already linked here stay on the reused first part, which must still
  // be big enough to absorb them — you cannot get back more than a part cost.
  if (Math.abs(row.offset_sum) > Math.abs(first.amount)) {
    return c.json(
      { error: `${formatCents(Math.abs(row.offset_sum))} has already come back on this row — make the first part at least that big` },
      400
    );
  }
  const insert = c.env.DB.prepare(
    `INSERT INTO transactions (account_id, date, amount, payee, raw_description, notes, category_id, source, excluded, split_group)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  await c.env.DB.batch([
    c.env.DB.prepare(
      'UPDATE transactions SET amount = ?, category_id = ?, notes = ?, split_group = ? WHERE id = ?'
    ).bind(first.amount, first.category_id, first.notes ?? row.notes, group, row.id),
    ...rest.map((p) =>
      insert.bind(
        row.account_id,
        row.date,
        p.amount,
        row.payee,
        row.raw_description,
        p.notes ?? row.notes,
        p.category_id,
        row.source,
        row.excluded,
        group
      )
    ),
  ]);

  const { results } = await c.env.DB.prepare(`${LIST_SELECT} WHERE t.split_group = ? ORDER BY t.id`)
    .bind(group)
    .all();
  return c.json({ split_group: group, transactions: results }, 201);
});

// DELETE /api/transactions/:id/split — undo a split: merge every part of the
// group back into the oldest row (the one that still carries import_hash).
transactions.delete('/:id/split', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ error: 'bad request' }, 400);

  const row = await c.env.DB.prepare('SELECT split_group FROM transactions WHERE id = ?')
    .bind(id)
    .first<{ split_group: string | null }>();
  if (!row) return c.json({ error: 'transaction not found' }, 404);
  if (!row.split_group) return c.json({ error: 'transaction is not split' }, 400);
  // Merging would hand the whole repayment to the first part's target — more
  // than it is owed. Unlinking merges the parts AND drops the links.
  if (await isRepaymentSplit(c.env.DB, row.split_group)) {
    return c.json({ error: 'this is one repayment split across several rows — unlink it (↺) instead' }, 400);
  }

  const { results } = await c.env.DB.prepare(
    'SELECT id, amount, category_id FROM transactions WHERE split_group = ? ORDER BY id'
  )
    .bind(row.split_group)
    .all<{ id: number; amount: number; category_id: number | null }>();

  const keep = results[0]!;
  const total = results.reduce((sum, r) => sum + r.amount, 0);
  // The merged row only keeps a category if every part agreed on one; otherwise
  // it goes back to the Inbox rather than inheriting an arbitrary part's category.
  const categories = new Set(results.map((r) => r.category_id));
  const categoryId = categories.size === 1 ? keep.category_id : null;

  await c.env.DB.batch([
    // A refund of any part is a refund of the merged whole. Repoint it BEFORE the
    // parts go: offsets_id is a foreign key, so deleting a referenced part fails.
    c.env.DB.prepare(
      'UPDATE transactions SET offsets_id = ? WHERE offsets_id IN (SELECT id FROM transactions WHERE split_group = ? AND id != ?)'
    ).bind(keep.id, row.split_group, keep.id),
    c.env.DB.prepare(
      'UPDATE transactions SET amount = ?, category_id = ?, split_group = NULL WHERE id = ?'
    ).bind(total, categoryId, keep.id),
    c.env.DB.prepare('DELETE FROM transactions WHERE split_group = ? AND id != ?').bind(
      row.split_group,
      keep.id
    ),
  ]);

  const merged = await c.env.DB.prepare(`${LIST_SELECT} WHERE t.id = ?`).bind(keep.id).first();
  return c.json({ ok: true, transaction: merged });
});


// POST /api/transactions/:id/offset — { target_id }. Marks this row as the undo
// of another: a friend paying you back, or a merchant refund. The row keeps its
// account and date (real money moved on that day) but loses its category — its
// identity is now the link, and it counts as neither income nor spending.
transactions.post('/:id/offset', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  if (!Number.isInteger(id) || !body) return c.json({ error: 'bad request' }, 400);
  // `target_ids` (ordered: the money fills them in this order) or a lone `target_id`.
  const targetIds: unknown = Array.isArray(body.target_ids) ? body.target_ids : [body.target_id];
  if (!Array.isArray(targetIds) || targetIds.length === 0 || !targetIds.every(Number.isInteger)) {
    return c.json({ error: 'target_id or target_ids is required' }, 400);
  }

  const row = await c.env.DB.prepare(`SELECT ${OFFSET_COLS} FROM transactions WHERE id = ?`).bind(id).first<OffsetRow>();
  if (!row) return c.json({ error: 'transaction not found' }, 404);

  // Repayments are rounded in real life: a 44,99 € tab comes back as 45,00 €.
  // Opt-in (`allow_excess`), because the same arithmetic silently turns a
  // mis-clicked salary into a huge "credito restituito". See lib/offsets.ts.
  const plan = await planOffsets(c.env.DB, row, targetIds as number[], body.allow_excess === true);
  if ('error' in plan) return c.json(plan, plan.error.includes('not found') ? 404 : 400);
  await applyToRow(c.env.DB, row, plan);

  const updated = await c.env.DB.prepare(`${LIST_SELECT} WHERE t.id = ?`).bind(id).first();
  return c.json({ ok: true, transaction: updated, excess: plan.excess, parts: plan.parts.length });
});

// DELETE /api/transactions/:id/offset — unlink. The row returns to the Inbox
// uncategorized, because whatever category it had was cleared when it was linked.
transactions.delete('/:id/offset', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ error: 'bad request' }, 400);
  const row = await c.env.DB.prepare('SELECT offsets_id, split_group FROM transactions WHERE id = ?')
    .bind(id)
    .first<{ offsets_id: number | null; split_group: string | null }>();
  if (!row) return c.json({ error: 'transaction not found' }, 404);
  if (row.offsets_id === null) return c.json({ error: 'transaction is not an offset' }, 400);
  // A part of a multi-target repayment unlinks the whole repayment (lib/offsets.ts),
  // so the merged row — not necessarily this id — is the one that survives.
  const { results: keep } = row.split_group
    ? await c.env.DB.prepare('SELECT MIN(id) AS id FROM transactions WHERE split_group = ?').bind(row.split_group).all<{ id: number }>()
    : { results: [{ id }] };
  await unlinkOffset(c.env.DB, id, row.split_group);
  const updated = await c.env.DB.prepare(`${LIST_SELECT} WHERE t.id = ?`).bind(keep[0]!.id).first();
  return c.json({ ok: true, transaction: updated });
});

// POST /api/transactions/bulk-categorize — { ids: number[], category_id: number | null }.
// Transfers and offset rows are skipped: neither may carry a spending category.
transactions.post('/bulk-categorize', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || !Array.isArray(body.ids) || body.ids.length === 0 || !body.ids.every(Number.isInteger)) {
    return c.json({ error: 'ids must be a non-empty array of integers' }, 400);
  }
  const categoryId = body.category_id ?? null;
  if (categoryId !== null) {
    if (!Number.isInteger(categoryId)) return c.json({ error: 'category_id must be an integer or null' }, 400);
    const cat = await c.env.DB.prepare('SELECT id FROM categories WHERE id = ?').bind(categoryId).first();
    if (!cat) return c.json({ error: 'category not found' }, 404);
  }

  // The ids travel as ONE JSON parameter: D1 caps a query at 100 bound
  // parameters, and "select all" on a 200-row page would blow straight past it.
  const result = await c.env.DB.prepare(
    `UPDATE transactions SET category_id = ?1 WHERE id IN (SELECT value FROM json_each(?2)) AND transfer_group IS NULL AND offsets_id IS NULL
       AND (?1 IS NULL OR (amount < 0) = ((SELECT kind FROM categories WHERE id = ?1) = 'expense'))`
  )
    .bind(categoryId, JSON.stringify(body.ids))
    .run();
  return c.json({ updated: result.meta.changes ?? 0 });
});

transactions.patch('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  if (!Number.isInteger(id) || !body) return c.json({ error: 'bad request' }, 400);

  // PATCH used to be the back door past every sibling-row invariant: the other
  // endpoints guard transfers, splits and offsets, and this one let any field
  // through. Load the row's markers first and refuse what would break them.
  const cur = await c.env.DB.prepare(
    `SELECT account_id, date, amount, category_id, source, transfer_group, split_group, offsets_id,
            (SELECT COALESCE(SUM(amount), 0) FROM transactions o WHERE o.offsets_id = transactions.id) AS offset_sum
     FROM transactions WHERE id = ?`
  )
    .bind(id)
    .first<{
      account_id: number;
      date: string;
      amount: number;
      category_id: number | null;
      source: string;
      transfer_group: string | null;
      split_group: string | null;
      offsets_id: number | null;
      offset_sum: number;
    }>();
  if (!cur) return c.json({ error: 'transaction not found' }, 404);

  if (body.category_id != null && cur.transfer_group) {
    return c.json({ error: 'a transfer cannot carry a category' }, 400);
  }
  if (body.category_id != null && cur.offsets_id !== null) {
    return c.json({ error: 'this row undoes another one and cannot carry a category — unlink it first' }, 400);
  }
  if (body.amount !== undefined && body.amount !== cur.amount) {
    if (cur.transfer_group) return c.json({ error: 'a transfer has two legs — delete it and enter it again' }, 400);
    if (cur.split_group) return c.json({ error: 'this is one part of a split — undo the split to change the amount' }, 400);
    if (cur.offsets_id !== null) return c.json({ error: 'this row undoes another one — unlink it to change the amount' }, 400);
    if (
      cur.offset_sum !== 0 &&
      Number.isInteger(body.amount) &&
      (Math.sign(body.amount) !== Math.sign(cur.amount) || Math.abs(body.amount) < Math.abs(cur.offset_sum))
    ) {
      return c.json({ error: `${formatCents(Math.abs(cur.offset_sum))} has already come back on this row` }, 400);
    }
  }
  const dateMoves = body.date !== undefined && body.date !== cur.date;
  const accountMoves = body.account_id !== undefined && body.account_id !== cur.account_id;
  // The recurring engine looks back 7 days and is idempotent on recurring_id +
  // date (interest: account + date), so a posted row moved within that week
  // would be posted AGAIN on its old date. The schedule is what is wrong.
  if (dateMoves && cur.source === 'recurring') {
    return c.json({ error: 'posted by a recurring item — change its schedule in Recurring instead' }, 400);
  }
  // Archiving settled an account to zero and froze it ("archiving never rewrites
  // history"): nothing moves onto it, and nothing moves off it.
  if (accountMoves) {
    const { results: accs } = await c.env.DB.prepare('SELECT id, archived FROM accounts WHERE id IN (?, ?)')
      .bind(cur.account_id, body.account_id)
      .all<{ id: number; archived: number }>();
    if (accs.some((a) => a.archived)) return c.json({ error: 'archived accounts are closed — rows cannot move onto or off them' }, 400);
  }
  // A transfer leg may change its own account (the money really left from C,
  // not A), but both legs on one account would be no transfer at all.
  if (accountMoves && cur.transfer_group) {
    const other = await c.env.DB.prepare('SELECT 1 FROM transactions WHERE transfer_group = ? AND id != ? AND account_id = ?')
      .bind(cur.transfer_group, id, body.account_id)
      .first();
    if (other) return c.json({ error: 'the other leg of this transfer is already on that account' }, 400);
  }

  const sets: string[] = [];
  const binds: unknown[] = [];
  try {
    if (body.account_id !== undefined) {
      if (!Number.isInteger(body.account_id)) throw new Error('account_id must be an integer');
      const account = await c.env.DB.prepare('SELECT id FROM accounts WHERE id = ?').bind(body.account_id).first();
      if (!account) return c.json({ error: 'account not found' }, 404);
      sets.push('account_id = ?');
      binds.push(body.account_id);
    }
    if (body.date !== undefined) {
      if (typeof body.date !== 'string' || !isIsoDate(body.date)) throw new Error('date must be YYYY-MM-DD');
      sets.push('date = ?');
      binds.push(body.date);
    }
    if (body.amount !== undefined) {
      const amount = assertCents(body.amount, 'amount');
      if (amount === 0) throw new Error('amount must not be zero');
      sets.push('amount = ?');
      binds.push(amount);
    }
    if (body.payee !== undefined) {
      sets.push('payee = ?');
      binds.push(body.payee === '' ? null : body.payee);
    }
    if (body.notes !== undefined) {
      sets.push('notes = ?');
      binds.push(body.notes === '' ? null : body.notes);
    }
    if (body.category_id !== undefined) {
      if (body.category_id !== null) {
        if (!Number.isInteger(body.category_id)) throw new Error('category_id must be an integer or null');
        const cat = await c.env.DB.prepare('SELECT id FROM categories WHERE id = ?').bind(body.category_id).first();
        if (!cat) return c.json({ error: 'category not found' }, 404);
      }
      sets.push('category_id = ?');
      binds.push(body.category_id);
    }
    if (body.excluded !== undefined) {
      if (body.excluded !== 0 && body.excluded !== 1 && typeof body.excluded !== 'boolean') {
        throw new Error('excluded must be 0 or 1');
      }
      sets.push('excluded = ?');
      binds.push(body.excluded ? 1 : 0);
    }
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  if (sets.length === 0) return c.json({ error: 'nothing to update' }, 400);

  // Category kind must match the sign the row ends up with. Only checked when
  // this request touches one of the two, so an old mismatched row can still
  // have its payee or notes edited.
  if (body.category_id !== undefined || body.amount !== undefined) {
    const finalCategory = body.category_id !== undefined ? body.category_id : cur.category_id;
    const finalAmount = body.amount !== undefined ? body.amount : cur.amount;
    const problem = await kindProblem(c.env.DB, [finalCategory], finalAmount);
    if (problem) return c.json({ error: problem }, 400);
  }

  // Siblings come along. Both legs of a transfer happened on the same day; the
  // parts of a split are one purchase, so they share its day and its account.
  if (cur.transfer_group && dateMoves) {
    await c.env.DB.prepare('UPDATE transactions SET date = ? WHERE transfer_group = ?')
      .bind(body.date, cur.transfer_group)
      .run();
  }
  if (cur.split_group && (dateMoves || accountMoves)) {
    await c.env.DB.prepare(
      'UPDATE transactions SET date = COALESCE(?, date), account_id = COALESCE(?, account_id) WHERE split_group = ?'
    )
      .bind(dateMoves ? body.date : null, accountMoves ? body.account_id : null, cur.split_group)
      .run();
  }

  const row = await c.env.DB.prepare(`UPDATE transactions SET ${sets.join(', ')} WHERE id = ? RETURNING *`)
    .bind(...binds, id)
    .first();
  if (!row) return c.json({ error: 'transaction not found' }, 404);
  return c.json(row);
});

transactions.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ error: 'bad request' }, 400);

  const row = await c.env.DB.prepare('SELECT id, transfer_group, split_group FROM transactions WHERE id = ?')
    .bind(id)
    .first<{ id: number; transfer_group: string | null; split_group: string | null }>();
  if (!row) return c.json({ error: 'transaction not found' }, 404);

  // Deleting one leg of a transfer deletes both — a dangling leg would corrupt balances vs. spending math.
  // Anything that offset a deleted row is now undoing nothing: release it back to
  // the Inbox. This must run BEFORE the delete — offsets_id is a foreign key and
  // D1 enforces it — and in the same batch, so a failure leaves nothing half-done.
  if (row.transfer_group) {
    await c.env.DB.batch([
      c.env.DB.prepare(
        'UPDATE transactions SET offsets_id = NULL WHERE offsets_id IN (SELECT id FROM transactions WHERE transfer_group = ?)'
      ).bind(row.transfer_group),
      c.env.DB.prepare('DELETE FROM transactions WHERE transfer_group = ?').bind(row.transfer_group),
    ]);
    return c.json({ ok: true });
  }

  // A part of an IMPORTED split is not money you can wish away: the bank charged
  // the whole. Its amount folds back into the keyed part (the one carrying
  // import_hash), so the parts still sum to the bank row. Manual/cash/telegram
  // split parts are independent rows: deleting one removes that money only.
  // Folding a deleted part of a repayment into the keyed part would make that
  // part undo more than its target is owed. Unlink first; delete the merged row.
  if (row.split_group && (await isRepaymentSplit(c.env.DB, row.split_group))) {
    return c.json({ error: 'this is one repayment split across several rows — unlink it (↺) first, then delete' }, 400);
  }
  const stmts: D1PreparedStatement[] = [];
  if (row.split_group) {
    const { results: parts } = await c.env.DB.prepare(
      `SELECT id, amount, payee, notes, category_id, excluded, import_hash IS NOT NULL AS keyed
       FROM transactions WHERE split_group = ? ORDER BY id`
    )
      .bind(row.split_group)
      .all<{ id: number; amount: number; payee: string | null; notes: string | null; category_id: number | null; excluded: number; keyed: number }>();
    const keyed = parts.find((p) => p.keyed);
    const gone = parts.find((p) => p.id === id)!;
    if (keyed && parts.length > 1) {
      if (keyed.id !== id) {
        stmts.push(
          c.env.DB.prepare('UPDATE transactions SET offsets_id = NULL WHERE offsets_id = ?').bind(id),
          c.env.DB.prepare('DELETE FROM transactions WHERE id = ?').bind(id),
          c.env.DB.prepare('UPDATE transactions SET amount = amount + ? WHERE id = ?').bind(gone.amount, keyed.id)
        );
      } else {
        // Deleting the keyed part itself: the hash must survive, so the keyed row
        // takes over the next part's identity and absorbs it — same ledger as
        // "delete this part, fold it into that one".
        const heir = parts.find((p) => p.id !== id)!;
        stmts.push(
          c.env.DB.prepare('UPDATE transactions SET offsets_id = NULL WHERE offsets_id = ?').bind(id),
          c.env.DB.prepare('UPDATE transactions SET offsets_id = ? WHERE offsets_id = ?').bind(id, heir.id),
          c.env.DB.prepare(
            'UPDATE transactions SET amount = ?, payee = ?, notes = ?, category_id = ?, excluded = ? WHERE id = ?'
          ).bind(gone.amount + heir.amount, heir.payee, heir.notes, heir.category_id, heir.excluded, id),
          c.env.DB.prepare('DELETE FROM transactions WHERE id = ?').bind(heir.id)
        );
      }
    }
  }
  if (stmts.length === 0) {
    stmts.push(
      c.env.DB.prepare('UPDATE transactions SET offsets_id = NULL WHERE offsets_id = ?').bind(id),
      c.env.DB.prepare('DELETE FROM transactions WHERE id = ?').bind(id)
    );
  }
  // A lone survivor isn't a split any more, so drop the marker.
  if (row.split_group) {
    stmts.push(
      c.env.DB.prepare(
        `UPDATE transactions SET split_group = NULL WHERE split_group = ?
         AND (SELECT COUNT(*) FROM transactions WHERE split_group = ?) < 2`
      ).bind(row.split_group, row.split_group)
    );
  }
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

export default transactions;
