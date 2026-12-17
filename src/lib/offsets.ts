// Linking a repayment to what it repays — one target or several (TODO 7.3).
//
// The model is migrations/0010: `offsets_id` points a row at ONE target. A 40 €
// transfer that pays back a 22 + 10 + 8 € night out therefore cannot be one row:
// it becomes a split (migration 0009), one part per target, each part carrying
// its own `offsets_id`. The original row is REUSED as the first part, exactly as
// POST /split does, so `import_hash` and `source_line` survive and a re-import
// still skips it.
//
// The owner decides what a partial repayment pays: targets fill FULLY IN THE
// ORDER GIVEN, the last one partially (30 € on 22 + 10 = 22 paid, 8 of 10). A
// target the money never reaches is refused rather than linked for 0 €.
// Whatever is left after every target is full is the rounded-up case (44,99 €
// owed, 45,00 € handed back): it needs `allow_excess` and is booked as income in
// `credito restituito` (lib/credit.ts).
//
// The single-target shape is unchanged from phase 9 — no split, and an excess
// row that stands alone. A multi-target repayment puts the excess row in the
// split too, so the parts always sum to the money that actually arrived and
// unlinking (any part) merges every one of them back into the original row.
import { formatCents } from './money';
import { creditReturnCategoryId } from './credit';

export type OffsetRow = {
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
  offsets_id: number | null;
};

export const OFFSET_COLS = `id, account_id, date, amount, payee, raw_description, notes, source, excluded,
  transfer_group, split_group, offsets_id`;

/** Returns an error string, or null when `row` may undo `target`. */
export async function validateOffset(db: D1Database, row: OffsetRow, target: OffsetRow): Promise<string | null> {
  if (row.id === target.id) return 'a transaction cannot offset itself';
  if (row.transfer_group) return 'a transfer leg cannot be an offset';
  // The parts of a multi-target repayment ARE split parts, but they are made
  // here, from a whole row. Linking a part of some other split would leave
  // sibling parts that are not repayments, and unlinking could not tell which.
  if (row.split_group) return 'a split part cannot be an offset';
  if (target.transfer_group) return 'a transfer cannot be offset';
  if (target.offsets_id !== null) return 'cannot offset an offset';
  // An offset undoes money, so it must point the other way.
  if (Math.sign(row.amount) !== -Math.sign(target.amount)) return 'an offset must have the opposite sign to what it offsets';
  // An offset row must not itself already be offset.
  const inbound = await db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE offsets_id = ?')
    .bind(row.id)
    .first<{ n: number }>();
  if ((inbound?.n ?? 0) > 0) return 'this transaction has already been offset by others';
  return null;
}

/**
 * How much of `target` is still un-offset, in positive cents, ignoring `rowId`
 * itself. You cannot get back more than you put in, so this is the ceiling on
 * what a repayment may undo; anything beyond it is not an undo at all.
 */
async function offsetCapacity(db: D1Database, rowId: number, target: OffsetRow): Promise<number> {
  const applied = await db
    .prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM transactions WHERE offsets_id = ? AND id != ?')
    .bind(target.id, rowId)
    .first<{ s: number }>();
  return Math.max(0, Math.abs(target.amount) - Math.abs(applied?.s ?? 0));
}

export type OffsetPlan = {
  /** One entry per target, in the order given; `cents` is positive. */
  parts: { target: OffsetRow; cents: number }[];
  /** Positive cents left over once every target is full. */
  excess: number;
};

export type PlanError = { error: string; capacity?: number; excess?: number };

/**
 * Work out what `row` pays on each of `targetIds`, without writing anything.
 * `row` may be a row that does not exist yet (id 0): the cash a friend hands
 * you on the "Owed to me" screen.
 */
export async function planOffsets(
  db: D1Database,
  row: OffsetRow,
  targetIds: number[],
  allowExcess: boolean
): Promise<OffsetPlan | PlanError> {
  if (targetIds.length === 0) return { error: 'pick at least one transaction to undo' };
  if (new Set(targetIds).size !== targetIds.length) return { error: 'the same transaction is picked twice' };
  if (row.offsets_id !== null) return { error: 'this row already undoes another one — unlink it first' };

  const targets: OffsetRow[] = [];
  for (const id of targetIds) {
    const t = await db.prepare(`SELECT ${OFFSET_COLS} FROM transactions WHERE id = ?`).bind(id).first<OffsetRow>();
    if (!t) return { error: 'target transaction not found' };
    const problem = await validateOffset(db, row, t);
    if (problem) return { error: problem };
    targets.push(t);
  }

  let left = Math.abs(row.amount);
  let capacity = 0;
  const parts: OffsetPlan['parts'] = [];
  for (const t of targets) {
    const cap = await offsetCapacity(db, row.id, t);
    if (cap === 0) {
      return { error: `${t.payee ?? 'that transaction'} (${t.date}) is already fully offset` };
    }
    capacity += cap;
    const cents = Math.min(cap, left);
    if (cents === 0) {
      return { error: `the repayment is used up before ${t.payee ?? 'one of the picked rows'} (${t.date}) — untick it` };
    }
    parts.push({ target: t, cents });
    left -= cents;
  }

  // CLAMPED AT ZERO by construction (`left` never goes negative), and that is
  // the whole point: an offset SMALLER than what is owed is the ordinary partial
  // case. See the phase-9 bug note on POST /transactions/:id/offset.
  if (left > 0 && !allowExcess) {
    return {
      error: `only ${capacity} cents are still owed there; ${left} cents would be left over`,
      capacity,
      excess: left,
    };
  }
  return { parts, excess: left };
}

/** Insert column list shared by every row this file creates. */
const INSERT = `INSERT INTO transactions
  (account_id, date, amount, payee, raw_description, notes, category_id, source, excluded, split_group, offsets_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function excessNote(excess: number): string {
  return `${formatCents(excess)} more than was owed`;
}

/**
 * Apply a plan to an EXISTING row (money already in the ledger). Single target:
 * the phase-9 shape. Several: the row becomes the first part of a split.
 */
export async function applyToRow(db: D1Database, row: OffsetRow, plan: OffsetPlan): Promise<void> {
  const sign = Math.sign(row.amount);
  const credit = plan.excess > 0 ? await creditReturnCategoryId(db) : null;
  const [first, ...rest] = plan.parts as [OffsetPlan['parts'][number], ...OffsetPlan['parts']];

  if (rest.length === 0) {
    if (plan.excess === 0) {
      await db.prepare('UPDATE transactions SET offsets_id = ?, category_id = NULL WHERE id = ?')
        .bind(first.target.id, row.id)
        .run();
      return;
    }
    // Shrinking the row leaves its stored `import_hash` alone — deliberately,
    // exactly as splitting an imported row does, so re-import dedupe keeps working.
    await db.batch([
      db.prepare('UPDATE transactions SET amount = ?, offsets_id = ?, category_id = NULL WHERE id = ?')
        .bind(first.cents * sign, first.target.id, row.id),
      db.prepare(INSERT).bind(
        row.account_id, row.date, plan.excess * sign, row.payee, null, excessNote(plan.excess),
        credit, 'manual', 0, null, null
      ),
    ]);
    return;
  }

  const group = crypto.randomUUID();
  const insert = db.prepare(INSERT);
  await db.batch([
    db.prepare('UPDATE transactions SET amount = ?, offsets_id = ?, category_id = NULL, split_group = ? WHERE id = ?')
      .bind(first.cents * sign, first.target.id, group, row.id),
    ...rest.map((p) =>
      insert.bind(
        row.account_id, row.date, p.cents * sign, row.payee, row.raw_description, row.notes,
        null, row.source, row.excluded, group, p.target.id
      )
    ),
    ...(plan.excess > 0
      ? [insert.bind(
          row.account_id, row.date, plan.excess * sign, row.payee, row.raw_description, excessNote(plan.excess),
          credit, row.source, row.excluded, group, null
        )]
      : []),
  ]);
}

/**
 * Apply a plan to money that is NOT in the ledger yet (cash handed to you):
 * insert the repayment already linked. Same shapes as `applyToRow`.
 */
export async function applyNew(
  db: D1Database,
  spec: { account_id: number; date: string; payee: string | null; notes: string | null },
  plan: OffsetPlan
): Promise<void> {
  const credit = plan.excess > 0 ? await creditReturnCategoryId(db) : null;
  const group = plan.parts.length > 1 ? crypto.randomUUID() : null;
  const insert = db.prepare(INSERT);
  await db.batch([
    ...plan.parts.map((p) =>
      insert.bind(spec.account_id, spec.date, p.cents, spec.payee, null, spec.notes, null, 'manual', 0, group, p.target.id)
    ),
    ...(plan.excess > 0
      ? [insert.bind(spec.account_id, spec.date, plan.excess, spec.payee, null, excessNote(plan.excess), credit, 'manual', 0, group, null)]
      : []),
  ]);
}

/**
 * Unlink `id`. A part of a multi-target repayment takes the whole repayment
 * with it: every part (excess row included) merges back into the oldest row —
 * the reused original, which still carries `import_hash` — and that row returns
 * to the Inbox uncategorized, the same as a single unlink.
 */
export async function unlinkOffset(db: D1Database, id: number, splitGroup: string | null): Promise<void> {
  if (!splitGroup) {
    await db.prepare('UPDATE transactions SET offsets_id = NULL WHERE id = ?').bind(id).run();
    return;
  }
  const { results } = await db.prepare('SELECT id, amount FROM transactions WHERE split_group = ? ORDER BY id')
    .bind(splitGroup)
    .all<{ id: number; amount: number }>();
  const keep = results[0]!;
  const total = results.reduce((s, r) => s + r.amount, 0);
  await db.batch([
    // offsets_id is a foreign key: release anything pointing at a part first.
    db.prepare('UPDATE transactions SET offsets_id = NULL WHERE offsets_id IN (SELECT id FROM transactions WHERE split_group = ? AND id != ?)')
      .bind(splitGroup, keep.id),
    db.prepare('UPDATE transactions SET amount = ?, offsets_id = NULL, category_id = NULL, split_group = NULL WHERE id = ?')
      .bind(total, keep.id),
    db.prepare('DELETE FROM transactions WHERE split_group = ? AND id != ?').bind(splitGroup, keep.id),
  ]);
}

/** True when the split group is a multi-target repayment (some part is an offset). */
export async function isRepaymentSplit(db: D1Database, splitGroup: string): Promise<boolean> {
  const r = await db.prepare('SELECT 1 AS x FROM transactions WHERE split_group = ? AND offsets_id IS NOT NULL LIMIT 1')
    .bind(splitGroup)
    .first();
  return r !== null;
}
