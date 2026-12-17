/**
 * End-to-end check of the generic column-mapping import against a running
 * `wrangler dev`. Walks the whole story a stranger's bank export goes through:
 *
 *   unknown file -> preview answers "needs_mapping" with a draft, not an error
 *                -> save the corrected mapping as a profile
 *                -> preview under it -> commit
 *                -> the SAME file re-imported is 100% duplicates
 *                -> the mapping can still be edited (that is what 0014 bought)
 *                -> the DIALECT cannot, now that rows are keyed on it (409)
 *
 * It creates its own account and profile, and deletes both — plus every row it
 * imported — when it finishes, so it can be run against the real local ledger.
 *
 * Run:  npm run dev   (in another shell)
 *       npm run verify:profiles
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.env.SOLDI_URL ?? 'http://127.0.0.1:8787';
const ACCOUNT_NAME = 'ZZ import-profile test';
const PROFILE_NAME = 'ZZ test format';

let failures = 0;
function eq(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? '  ok ' : '  FAIL'} ${label}${ok ? '' : ` — got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`}`);
}
function ok(label: string, cond: boolean, detail = ''): void {
  if (!cond) failures++;
  console.log(`${cond ? '  ok ' : '  FAIL'} ${label}${cond || !detail ? '' : ` — ${detail}`}`);
}

async function api<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const res = await fetch(`${BASE}/api/${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  return { status: res.status, body: (await res.json()) as T };
}

// A format nothing in the repo has an adapter for: ';', dd/MM/yyyy, comma
// decimals, an out/in pair, a preamble line and a footer total. Dates in 2027
// so it cannot collide with the real ledger even if cleanup fails.
const CSV = [
  'Estratto conto;dal 01/03/2027;al 31/03/2027',
  'Data;Data valuta;Descrizione;Uscite;Entrate',
  '02/03/2027;01/03/2027;ZZTEST PANIFICIO;3,40;',
  '05/03/2027;05/03/2027;ZZTEST STIPENDIO;;1.900,00',
  '09/03/2027;09/03/2027;ZZTEST PRELIEVO BANCOMAT;150,00;',
  '11/03/2027;10/03/2027;ZZTEST LIBRERIA;24,90;',
  'Saldo finale;;;;1.721,70',
].join('\r\n');

const file_b64 = Buffer.from(CSV, 'utf8').toString('base64');

// Cleanup goes through a file, not --command: on Windows the shell needed to
// find `npx` also re-splits the argument list, and a SQL statement with spaces
// arrives as a dozen unknown arguments.
function sql(statements: string): void {
  const path = join(tmpdir(), `soldi-cleanup-${process.pid}.sql`);
  writeFileSync(path, statements, 'utf8');
  try {
    execFileSync('npx', ['wrangler', 'd1', 'execute', 'soldi', '--local', '--file', path], {
      stdio: 'pipe',
      shell: process.platform === 'win32',
    });
  } finally {
    unlinkSync(path);
  }
}

console.log('Generic import profiles — end to end\n');

// ── setup: a throwaway account ─────────────────────────────────────────────
const created = await api<{ id: number }>('accounts', {
  method: 'POST',
  body: JSON.stringify({ name: ACCOUNT_NAME, type: 'checking', opening_balance: 0 }),
});
if (created.status !== 201 && created.status !== 200) {
  console.error(`could not create the test account (${created.status}) — is \`npm run dev\` running?`);
  process.exit(1);
}
const accountId = created.body.id;
let profileId: number | null = null;

try {
  // ── 1. an unknown file is not an error ───────────────────────────────────
  console.log('An unrecognized bank export');
  const first = await api<any>('import/preview', {
    method: 'POST',
    body: JSON.stringify({ account_id: accountId, file_b64 }),
  });
  eq('preview returns 200, not a failure', first.status, 200);
  eq('…and asks for a mapping', first.body.needs_mapping, true);
  eq('delimiter sniffed', first.body.delimiter, ';');
  eq('header found under the preamble', first.body.header_row, 2);
  eq('date format sniffed', first.body.draft.date_format, 'dmy');
  eq('value date preferred as the ledger date', first.body.draft.col_date, 1);
  eq('booking date kept', first.body.draft.col_booking_date, 0);
  eq('out/in pair recognized', first.body.draft.amount_mode, 'debit_credit');
  eq('out column', first.body.draft.col_debit, 3);
  eq('in column', first.body.draft.col_credit, 4);

  // ── 2. save it, with one correction the sniffer cannot make ──────────────
  console.log('\nSaving the corrected mapping');
  const saved = await api<any>('import/profiles', {
    method: 'POST',
    body: JSON.stringify({
      ...first.body.draft,
      name: PROFILE_NAME,
      // The sniffer's German ATM keywords do not know the Italian word.
      withdrawal_patterns: 'bancomat,prelievo',
      account_id: accountId,
    }),
  });
  eq('profile created', saved.status, 201);
  profileId = saved.body.id as number;

  // ── 3. preview under it, then commit ─────────────────────────────────────
  console.log('\nPreview and commit');
  const prev = await api<any>('import/preview', {
    method: 'POST',
    body: JSON.stringify({ account_id: accountId, file_b64 }),
  });
  eq('the saved format is matched automatically', prev.body.source?.kind, 'profile');
  eq('by id', prev.body.import_profile_id, profileId);
  eq('4 transactions', prev.body.rows.length, 4);
  eq('the "Saldo finale" footer is reported, not fatal', prev.body.issues.length, 1);
  eq('amount out is negative', prev.body.rows[0].amount, -340);
  eq('amount in is positive', prev.body.rows[1].amount, 190000);
  eq('value date used for the ledger date', prev.body.rows[0].date, '2027-03-01');
  eq('booking date kept for audit', prev.body.rows[0].booking_date, '2027-03-02');
  eq('the profile\'s own withdrawal words fired', prev.body.rows[2].type, 'transfer');

  const commit = await api<any>('import/commit', {
    method: 'POST',
    body: JSON.stringify({
      account_id: accountId,
      import_profile_id: profileId,
      rows: prev.body.rows.filter((r: any) => !r.duplicate),
    }),
  });
  eq('4 rows imported', commit.body.imported, 4);
  eq('the withdrawal became a transfer to Cash', commit.body.withdrawals_as_transfers, 1);

  // ── 4. the point of the whole design ─────────────────────────────────────
  console.log('\nRe-importing the same file');
  const again = await api<any>('import/preview', {
    method: 'POST',
    body: JSON.stringify({ account_id: accountId, file_b64 }),
  });
  eq('every row is recognized as already imported', again.body.summary.duplicates, 4);
  eq('nothing new', again.body.summary.new, 0);

  console.log('\nEditing the format after it has history');
  const remap = await api<any>(`import/profiles/${profileId}`, {
    method: 'PATCH',
    body: JSON.stringify({ col_payee: 2, cols_description: '2', date_format: 'dmy', decimal_separator: 'comma' }),
  });
  eq('the column mapping is still editable', remap.status, 200);

  const afterRemap = await api<any>('import/preview', {
    method: 'POST',
    body: JSON.stringify({ account_id: accountId, file_b64 }),
  });
  eq('and re-importing still finds every row — no duplicates', afterRemap.body.summary.duplicates, 4);

  const freeze = await api<any>(`import/profiles/${profileId}`, {
    method: 'PATCH',
    body: JSON.stringify({ encoding: 'windows-1252' }),
  });
  eq('changing the encoding is refused once rows exist', freeze.status, 409);
  ok('…and the refusal names the frozen field', (freeze.body.frozen_fields ?? []).includes('encoding'),
    JSON.stringify(freeze.body.frozen_fields));

  // ── 5. identical lines across overlapping exports ─────────────────────────
  // One coffee in an early export; the later export holds that line twice (two
  // real coffees). Preview numbers copies over the whole file (#0 dup, #1 new);
  // commit must keep that number, not re-count the one row it is sent.
  console.log('\nOverlapping exports with a repeated line');
  const COFFEE = '20/03/2027;20/03/2027;ZZTEST CAFFE;3,57;';
  const head = CSV.split('\r\n').slice(0, 2);
  const b64 = (lines: string[]) => Buffer.from([...head, ...lines].join('\r\n'), 'utf8').toString('base64');
  const commitFile = async (lines: string[]) => {
    const p = await api<any>('import/preview', {
      method: 'POST',
      body: JSON.stringify({ account_id: accountId, file_b64: b64(lines) }),
    });
    const c = await api<any>('import/commit', {
      method: 'POST',
      body: JSON.stringify({
        account_id: accountId,
        import_profile_id: p.body.import_profile_id,
        // exactly what Import.svelte sends: the fresh rows only
        rows: p.body.rows.filter((r: any) => !r.duplicate),
      }),
    });
    return { preview: p.body, commit: c.body };
  };
  const early = await commitFile([COFFEE]);
  eq('the first coffee imports', early.commit.imported, 1);
  const later = await commitFile([COFFEE, COFFEE]);
  eq('the later export shows one new coffee', later.preview.summary.new, 1);
  eq('…and commit actually imports it', later.commit.imported, 1);
  const third = await commitFile([COFFEE, COFFEE]);
  eq('the same later export again imports nothing', third.commit.imported, 0);

  const del = await api<any>(`import/profiles/${profileId}`, { method: 'DELETE' });
  eq('deleting a format with history archives it instead', del.body.archived, true);
} finally {
  // ── cleanup: leave the local ledger exactly as we found it ───────────────
  const acc = accountId;
  sql(
    `DELETE FROM transactions WHERE transfer_group IN (SELECT transfer_group FROM transactions WHERE account_id = ${acc} AND transfer_group IS NOT NULL);` +
      `DELETE FROM transactions WHERE account_id = ${acc};` +
      // the profile references the account, so it goes first
      (profileId ? `DELETE FROM import_profiles WHERE id = ${profileId};` : '') +
      `DELETE FROM accounts WHERE id = ${acc};`
  );
  console.log('\ncleaned up the test account, its rows and the test format');
}

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
