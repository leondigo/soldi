import { Hono } from 'hono';
import type { Env } from '../types';
import { adapterById, detectAdapter } from '../import/adapters/index';
import { baseKey, importHashAt, occurrences } from '../import/dedupe';
import { defaultType, DEFAULT_WITHDRAWAL_PATTERNS, type RowType } from '../import/classify';
import type { ParsedTransaction } from '../import/types';
import {
  DIALECT_FIELDS,
  headerSignature,
  parsePatternList,
  parseWithProfile,
  recordsOf,
  validateProfile,
  type ImportProfile,
  type ParseIssue,
} from '../import/profile';
import { sniffCsv } from '../import/sniff';
import { isIsoDate } from '../lib/dates';
import { classify, loadRules } from '../rules/engine';

// id -> display name, for showing a rule's suggested category in the preview.
async function categoryNames(db: D1Database): Promise<Map<number, string>> {
  const { results } = await db.prepare('SELECT id, name FROM categories WHERE archived = 0').all<{ id: number; name: string }>();
  return new Map(results.map((r) => [r.id, r.name]));
}

const importRoutes = new Hono<{ Bindings: Env }>();

const ROW_TYPES: RowType[] = ['expense', 'income', 'transfer'];

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// Which of these hashes already exist in the DB? (chunked IN clause)
async function existingHashes(db: D1Database, hashes: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < hashes.length; i += 100) {
    const chunk = hashes.slice(i, i + 100);
    const placeholders = chunk.map(() => '?').join(',');
    const { results } = await db
      .prepare(`SELECT import_hash FROM transactions WHERE import_hash IN (${placeholders})`)
      .bind(...chunk)
      .all<{ import_hash: string }>();
    for (const r of results) found.add(r.import_hash);
  }
  return found;
}

// ── import profiles ────────────────────────────────────────────────────────
// A profile is a bank's CSV format stored as data: see src/import/profile.ts
// and migration 0015 for the dialect-vs-mapping split these routes enforce.

const PROFILE_COLUMNS = `id, name, encoding, delimiter, quote_char, header_row, header_signature,
  col_date, col_booking_date, date_format, amount_mode, col_amount, col_debit, col_credit,
  col_sign, sign_out_tokens, decimal_separator, invert_sign, col_payee, cols_description,
  withdrawal_patterns, account_id, archived`;

type ProfileRow = ImportProfile & { id: number; archived: number };

async function loadProfile(db: D1Database, id: number): Promise<ProfileRow | null> {
  const row = await db.prepare(`SELECT ${PROFILE_COLUMNS} FROM import_profiles WHERE id = ?`).bind(id).first<ProfileRow>();
  return row ?? null;
}

/** Has anything been imported under this profile? Decides the dialect freeze. */
async function profileHasRows(db: D1Database, id: number): Promise<boolean> {
  const row = await db.prepare('SELECT 1 AS x FROM transactions WHERE import_profile_id = ? LIMIT 1').bind(id).first();
  return row !== null;
}

/** The header fingerprint this file would have when read under `p`'s dialect. */
function signatureUnder(bytes: Uint8Array, p: Pick<ImportProfile, 'encoding' | 'delimiter' | 'quote_char' | 'header_row'>): string | null {
  if (p.header_row <= 0) return null;
  try {
    // The header is near the top; 64 KB is plenty and keeps this cheap when
    // several profiles are tried against one file.
    const head = bytes.subarray(0, Math.min(bytes.length, 64 * 1024));
    const records = recordsOf(head, p);
    const cells = records[p.header_row - 1]?.cells;
    return cells ? headerSignature(cells) : null;
  } catch {
    return null;
  }
}

/** First saved profile whose stored header signature matches this file. */
async function matchProfile(db: D1Database, bytes: Uint8Array): Promise<ProfileRow | null> {
  const { results } = await db
    .prepare(`SELECT ${PROFILE_COLUMNS} FROM import_profiles WHERE archived = 0 AND header_signature IS NOT NULL ORDER BY id`)
    .all<ProfileRow>();
  for (const p of results) {
    if (signatureUnder(bytes, p) === p.header_signature) return p;
  }
  return null;
}

// GET /api/import/profiles
importRoutes.get('/profiles', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT p.*, (SELECT COUNT(*) FROM transactions t WHERE t.import_profile_id = p.id) AS row_count
     FROM import_profiles p WHERE p.archived = 0 ORDER BY p.name`
  ).all();
  return c.json({ profiles: results });
});

// POST /api/import/profiles — create from a (usually sniffed, then corrected) mapping
importRoutes.post('/profiles', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: 'bad request' }, 400);
  const v = validateProfile(body as Record<string, unknown>);
  if ('error' in v) return c.json({ error: v.error }, 400);
  const p = v.profile;

  const row = await c.env.DB.prepare(
    `INSERT INTO import_profiles
       (name, encoding, delimiter, quote_char, header_row, header_signature, col_date, col_booking_date,
        date_format, amount_mode, col_amount, col_debit, col_credit, col_sign, sign_out_tokens,
        decimal_separator, invert_sign, col_payee, cols_description, withdrawal_patterns, account_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     RETURNING *`
  )
    .bind(
      p.name, p.encoding, p.delimiter, p.quote_char, p.header_row, p.header_signature,
      p.col_date, p.col_booking_date, p.date_format, p.amount_mode, p.col_amount, p.col_debit,
      p.col_credit, p.col_sign, p.sign_out_tokens, p.decimal_separator, p.invert_sign,
      p.col_payee, p.cols_description, p.withdrawal_patterns, p.account_id
    )
    .first();
  return c.json(row, 201);
});

// PATCH /api/import/profiles/:id — edit a mapping. Dialect is frozen once the
// profile has imported rows: see the block comment in migration 0015. The
// mapping half stays editable forever, which is the whole point of 0014.
importRoutes.patch('/profiles/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  if (!Number.isInteger(id) || !body) return c.json({ error: 'bad request' }, 400);

  const current = await loadProfile(c.env.DB, id);
  if (!current) return c.json({ error: 'profile not found' }, 404);

  // Validate the whole profile, not the patch: a mapping is only coherent as a
  // set (amount_mode decides which col_* are required).
  const merged = { ...current, ...(body as Record<string, unknown>) };
  const v = validateProfile(merged as Record<string, unknown>);
  if ('error' in v) return c.json({ error: v.error }, 400);
  const p = v.profile;

  const changedDialect = DIALECT_FIELDS.filter((f) => p[f] !== current[f]);
  if (changedDialect.length > 0 && (await profileHasRows(c.env.DB, id))) {
    return c.json(
      {
        error:
          `This profile has already imported transactions, so its ${changedDialect.join(', ')} cannot change. ` +
          'Those fields decide what a CSV record\'s text is, and every imported row is keyed on that text — ' +
          'changing one would make the next import of the same file duplicate the whole ledger instead of ' +
          'skipping it. Create a second profile for the new format. (The column mapping, date format, ' +
          'decimal separator and sign are all still editable.)',
        frozen_fields: changedDialect,
      },
      409
    );
  }

  await c.env.DB.prepare(
    `UPDATE import_profiles SET name = ?, encoding = ?, delimiter = ?, quote_char = ?, header_row = ?,
       header_signature = ?, col_date = ?, col_booking_date = ?, date_format = ?, amount_mode = ?,
       col_amount = ?, col_debit = ?, col_credit = ?, col_sign = ?, sign_out_tokens = ?,
       decimal_separator = ?, invert_sign = ?, col_payee = ?, cols_description = ?,
       withdrawal_patterns = ?, account_id = ?
     WHERE id = ?`
  )
    .bind(
      p.name, p.encoding, p.delimiter, p.quote_char, p.header_row, p.header_signature,
      p.col_date, p.col_booking_date, p.date_format, p.amount_mode, p.col_amount, p.col_debit,
      p.col_credit, p.col_sign, p.sign_out_tokens, p.decimal_separator, p.invert_sign,
      p.col_payee, p.cols_description, p.withdrawal_patterns, p.account_id, id
    )
    .run();

  return c.json(await loadProfile(c.env.DB, id));
});

// DELETE /api/import/profiles/:id — archived, not deleted, once it has rows:
// those rows cite it, and a re-parse repair would need the mapping they used.
importRoutes.delete('/profiles/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ error: 'bad request' }, 400);
  if (!(await loadProfile(c.env.DB, id))) return c.json({ error: 'profile not found' }, 404);

  if (await profileHasRows(c.env.DB, id)) {
    await c.env.DB.prepare('UPDATE import_profiles SET archived = 1 WHERE id = ?').bind(id).run();
    return c.json({ ok: true, archived: true });
  }
  await c.env.DB.prepare('DELETE FROM import_profiles WHERE id = ?').bind(id).run();
  return c.json({ ok: true, archived: false });
});

// POST /api/import/sniff  { file_b64 }
// Reads an unknown CSV and returns a draft mapping + a column-by-column report,
// so the mapping editor opens filled in. Writes nothing, decides nothing.
importRoutes.post('/sniff', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.file_b64 !== 'string') return c.json({ error: 'file_b64 is required' }, 400);
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64(body.file_b64);
  } catch {
    return c.json({ error: 'file_b64 is not valid base64' }, 400);
  }
  try {
    const sniff = sniffCsv(bytes);
    const match = await matchProfile(c.env.DB, bytes);
    return c.json({ ...sniff, matched_profile: match ? { id: match.id, name: match.name } : null });
  } catch (e) {
    return c.json({ error: `could not read this file as CSV: ${(e as Error).message}` }, 400);
  }
});

// POST /api/import/preview  { account_id, file_b64, adapter? | profile_id? | profile? }
// Parses + classifies + flags duplicates. Writes nothing.
//
// Resolution order: an explicitly named adapter or profile wins; then a
// built-in code adapter that recognizes the file; then a saved profile whose
// header signature matches; otherwise the file is unknown and the response is
// `needs_mapping` with a sniffed draft, NOT an error — an unrecognized bank is
// the normal case this whole feature exists for.
importRoutes.post('/preview', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.file_b64 !== 'string') return c.json({ error: 'file_b64 is required' }, 400);
  if (!Number.isInteger(body.account_id)) return c.json({ error: 'account_id is required' }, 400);

  const account = await c.env.DB.prepare('SELECT id, name FROM accounts WHERE id = ?')
    .bind(body.account_id)
    .first<{ id: number; name: string }>();
  if (!account) return c.json({ error: 'account not found' }, 404);

  let bytes: Uint8Array;
  try {
    bytes = decodeBase64(body.file_b64);
  } catch {
    return c.json({ error: 'file_b64 is not valid base64' }, 400);
  }

  let parsed: ParsedTransaction[];
  let issues: ParseIssue[] = [];
  let scanned = 0;
  let source: { kind: 'adapter'; id: string; label: string } | { kind: 'profile'; id: number | null; name: string };
  let withdrawalPatterns: readonly string[] = DEFAULT_WITHDRAWAL_PATTERNS;
  let profileId: number | null = null;

  // An inline mapping (the editor's "try this") or a saved one, by id.
  let profile: ImportProfile | null = null;
  let profileName = 'custom mapping';
  if (body.profile) {
    const v = validateProfile({ name: 'draft', ...(body.profile as Record<string, unknown>) });
    if ('error' in v) return c.json({ error: v.error }, 400);
    profile = v.profile;
    profileName = v.profile.name;
  } else if (Number.isInteger(body.profile_id)) {
    const saved = await loadProfile(c.env.DB, body.profile_id as number);
    if (!saved) return c.json({ error: 'profile not found' }, 404);
    profile = saved;
    profileName = saved.name;
    profileId = saved.id;
  }

  const adapter = body.adapter ? adapterById(body.adapter) : profile ? undefined : detectAdapter(bytes);
  if (body.adapter && !adapter) return c.json({ error: `unknown adapter "${body.adapter}"` }, 400);

  if (adapter) {
    try {
      parsed = adapter.parse(bytes);
    } catch (e) {
      return c.json({ error: `parse failed: ${(e as Error).message}` }, 400);
    }
    scanned = parsed.length;
    source = { kind: 'adapter', id: adapter.id, label: adapter.label };
  } else {
    if (!profile) {
      const auto = await matchProfile(c.env.DB, bytes);
      if (auto) {
        profile = auto;
        profileName = auto.name;
        profileId = auto.id;
      }
    }
    if (!profile) {
      // Unknown format. Hand back a draft mapping instead of an error.
      try {
        const sniff = sniffCsv(bytes);
        return c.json({ needs_mapping: true, account: { id: account.id, name: account.name }, ...sniff });
      } catch (e) {
        return c.json({ error: `could not read this file as CSV: ${(e as Error).message}` }, 400);
      }
    }
    const res = parseWithProfile(bytes, profile);
    parsed = res.rows;
    issues = res.issues;
    scanned = res.scanned;
    source = { kind: 'profile', id: profileId, name: profileName };
    withdrawalPatterns = profile.withdrawal_patterns
      ? parsePatternList(profile.withdrawal_patterns)
      : DEFAULT_WITHDRAWAL_PATTERNS;
  }

  const occ = occurrences(parsed.map((t) => baseKey(account.id, t)));
  const hashes = await Promise.all(parsed.map((t, i) => importHashAt(account.id, t, occ[i]!)));
  const [existing, rules, catNames] = await Promise.all([
    existingHashes(c.env.DB, hashes),
    loadRules(c.env.DB),
    categoryNames(c.env.DB),
  ]);

  const rows = parsed.map((t, i) => {
    const type = defaultType(t, withdrawalPatterns);
    // Transfers are never categorized. Expenses and income both go through the
    // engine — it matches by sign, so only rules of the right kind can fire.
    const m = type === 'transfer' ? null : classify(t.raw_description, t.amount, rules);
    return {
      date: t.date,
      booking_date: t.booking_date,
      amount: t.amount,
      payee: t.payee,
      raw_description: t.raw_description,
      // Round-tripped so commit hashes the same verbatim text preview did.
      // The client never edits it; only `type` is a user decision.
      source_line: t.source_line,
      // Numbered over the WHOLE file, so commit must reuse it, not re-count
      // the subset it receives (see importHashAt).
      occurrence: occ[i]!,
      type,
      duplicate: existing.has(hashes[i]!),
      suggested_category_id: m ? m.category_id : null,
      suggested_category: m ? catNames.get(m.category_id) ?? null : null,
    };
  });

  const fresh = rows.filter((r) => !r.duplicate);
  return c.json({
    adapter: source.kind === 'adapter' ? source.id : `profile:${profileName}`,
    source,
    // Echoed so commit can stamp the rows with the profile that read them.
    import_profile_id: profileId,
    account: { id: account.id, name: account.name },
    rows,
    // Records this mapping could not read. Not fatal — a footer total or a
    // "Saldo" line is a normal thing for a bank to put in a CSV — but they are
    // shown, in full, because the other possibility is a wrong mapping.
    issues,
    summary: {
      total: rows.length,
      scanned,
      unreadable: issues.length,
      duplicates: rows.length - fresh.length,
      new: fresh.length,
      withdrawals: fresh.filter((r) => r.type === 'transfer').length,
      expenses: fresh.filter((r) => r.type === 'expense').length,
      income: fresh.filter((r) => r.type === 'income').length,
      auto_categorized: fresh.filter((r) => r.suggested_category_id !== null).length,
    },
  });
});

// A Worker invocation gets 1,000 D1 queries (Workers Free included — measured:
// a 470-row commit went through in production on 2026-07-20). A commit costs
// ≈1 query per row plus 1 per rule that fired, so the client sends big files in
// chunks of 200 and the server refuses anything larger than this.
const MAX_COMMIT_ROWS = 250;

// POST /api/import/commit  { account_id, import_profile_id?, rows: [...] }
// Server recomputes hashes (dedupe is DB-enforced). Withdrawals become transfers
// into the Cash account. Everything else is inserted as source='import', uncategorized.
importRoutes.post('/commit', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || !Array.isArray(body.rows)) return c.json({ error: 'rows array is required' }, 400);
  if (body.rows.length > MAX_COMMIT_ROWS) {
    return c.json({ error: `at most ${MAX_COMMIT_ROWS} rows per commit — send the file in chunks` }, 400);
  }
  if (!Number.isInteger(body.account_id)) return c.json({ error: 'account_id is required' }, 400);

  const account = await c.env.DB.prepare('SELECT id FROM accounts WHERE id = ?').bind(body.account_id).first();
  if (!account) return c.json({ error: 'account not found' }, 404);

  // Which profile read these rows, if any. Stamped on every inserted row so a
  // future re-parse repair knows the mapping, and so the dialect freeze can
  // tell whether a profile has history behind it.
  let profileId: number | null = null;
  if (body.import_profile_id != null) {
    if (!Number.isInteger(body.import_profile_id)) return c.json({ error: 'bad import_profile_id' }, 400);
    if (!(await loadProfile(c.env.DB, body.import_profile_id as number))) {
      return c.json({ error: 'import_profile_id does not exist' }, 404);
    }
    profileId = body.import_profile_id as number;
  }

  const rows: ParsedTransaction[] = [];
  const types: RowType[] = [];
  const occ: number[] = [];
  for (const [i, r] of (body.rows as unknown[]).entries()) {
    const row = r as Record<string, unknown>;
    if (typeof row.date !== 'string' || !isIsoDate(row.date)) return c.json({ error: `row ${i}: bad date` }, 400);
    if (!Number.isInteger(row.amount) || row.amount === 0) return c.json({ error: `row ${i}: bad amount` }, 400);
    if (!ROW_TYPES.includes(row.type as RowType)) return c.json({ error: `row ${i}: bad type` }, 400);
    // booking_date is audit-only and optional; null whenever it equals `date`.
    if (row.booking_date != null && (typeof row.booking_date !== 'string' || !isIsoDate(row.booking_date))) {
      return c.json({ error: `row ${i}: bad booking_date` }, 400);
    }
    // source_line IS the dedupe identity (see import/dedupe.ts), so it is
    // required, not optional: a row without it would hash as `<account>|` and
    // collide with every other such row, dropping real money from the ledger.
    if (typeof row.source_line !== 'string' || row.source_line === '') {
      return c.json({ error: `row ${i}: source_line is required` }, 400);
    }
    if (!Number.isInteger(row.occurrence) || (row.occurrence as number) < 0) {
      return c.json({ error: `row ${i}: occurrence is required` }, 400);
    }
    rows.push({
      date: row.date,
      amount: row.amount as number,
      payee: typeof row.payee === 'string' ? row.payee : null,
      raw_description: typeof row.raw_description === 'string' ? row.raw_description : '',
      booking_date: (row.booking_date as string | undefined) ?? null,
      source_line: row.source_line,
    });
    types.push(row.type as RowType);
    occ.push(row.occurrence as number);
  }

  const needsCash = types.includes('transfer');
  let cashId: number | null = null;
  if (needsCash) {
    const cash = await c.env.DB.prepare("SELECT id FROM accounts WHERE type = 'cash' AND archived = 0 ORDER BY id LIMIT 1")
      .first<{ id: number }>();
    if (!cash) return c.json({ error: 'no Cash account exists for withdrawal transfers' }, 400);
    cashId = cash.id;
  }

  const hashes = await Promise.all(rows.map((t, i) => importHashAt(body.account_id, t, occ[i]!)));
  const rules = await loadRules(c.env.DB); // categorize deterministically, server-side

  // Only the keyed rows carry source_line: they are the CSV records. The cash
  // leg of a withdrawal transfer is synthesized by us, not parsed from a line.
  const insertNormal = c.env.DB.prepare(
    `INSERT OR IGNORE INTO transactions (account_id, date, booking_date, amount, payee, raw_description, source, import_hash, source_line, import_profile_id, category_id)
     VALUES (?, ?, ?, ?, ?, ?, 'import', ?, ?, ?, ?)`
  );
  const insertLeg = c.env.DB.prepare(
    `INSERT OR IGNORE INTO transactions (account_id, date, booking_date, amount, payee, raw_description, source, import_hash, source_line, import_profile_id, transfer_group)
     VALUES (?, ?, ?, ?, ?, ?, 'import', ?, ?, ?, ?)`
  );
  // Only lands if the bank leg did (it was not a duplicate): both run in one
  // batch — one transaction — so a leg can never exist without its mirror.
  const insertCashLeg = c.env.DB.prepare(
    `INSERT INTO transactions (account_id, date, amount, payee, source, transfer_group)
     SELECT ?, ?, ?, 'Cash withdrawal', 'import', ?
     WHERE EXISTS (SELECT 1 FROM transactions WHERE transfer_group = ?)`
  );

  let imported = 0;
  let skipped = 0;
  let transfers = 0;
  let categorized = 0;
  const ruleHits = new Map<number, number>(); // written once per rule, not once per row

  for (let i = 0; i < rows.length; i++) {
    const t = rows[i]!;
    const hash = hashes[i]!;
    if (types[i] === 'transfer') {
      // The bank leg carries the import_hash (it's the CSV row). Insert it first;
      // only if it was actually inserted (not a dup) do we add the Cash leg.
      const group = crypto.randomUUID();
      const [res] = await c.env.DB.batch([
        insertLeg.bind(body.account_id, t.date, t.booking_date, t.amount, t.payee, t.raw_description, hash, t.source_line, profileId, group),
        insertCashLeg.bind(cashId, t.date, -t.amount, group, group),
      ]);
      if (res!.meta.changes > 0) {
        transfers++;
        imported++;
      } else {
        skipped++;
      }
    } else {
      // Categorize deterministically; the engine gates rules by transaction sign.
      const m = classify(t.raw_description, t.amount, rules);
      const payee = m?.payee_rename ?? t.payee;
      const res = await insertNormal
        .bind(body.account_id, t.date, t.booking_date, t.amount, payee, t.raw_description, hash, t.source_line, profileId, m ? m.category_id : null)
        .run();
      if (res.meta.changes > 0) {
        imported++;
        if (m) {
          categorized++;
          ruleHits.set(m.rule_id, (ruleHits.get(m.rule_id) ?? 0) + 1);
        }
      } else skipped++;
    }
  }

  if (ruleHits.size > 0) {
    const bump = c.env.DB.prepare('UPDATE category_rules SET hit_count = hit_count + ? WHERE id = ?');
    await c.env.DB.batch([...ruleHits].map(([ruleId, n]) => bump.bind(n, ruleId)));
  }

  return c.json({
    imported,
    skipped_duplicates: skipped,
    withdrawals_as_transfers: transfers,
    auto_categorized: categorized,
    to_inbox: imported - transfers - categorized, // the uncategorized remainder
  });
});

export default importRoutes;
