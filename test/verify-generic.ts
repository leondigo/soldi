// Verifies the generic column-mapping import: the sniffer, the profile parser,
// and — the one that matters — that a row's dedupe identity survives a change
// of MAPPING and only moves with a change of DIALECT.
//
// Run:  npm run test:generic
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sniffCsv } from '../src/import/sniff';
import { parseWithProfile, type ImportProfile } from '../src/import/profile';
import { parseN26 } from '../src/import/adapters/n26';
import { hashImportBatch } from '../src/import/dedupe';
import { defaultType } from '../src/import/classify';
import { formatCents } from '../src/lib/money';
import { isIsoDate } from '../src/lib/dates';

const fixture = (name: string) =>
  new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));

let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  if (!cond) failures++;
  console.log(`  [${cond ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}
function section(title: string) {
  console.log(`\n${title}`);
}

const ACCOUNT = 1;

// Sections 1–2 use a real N26 statement, which is not published (it is personal
// data). Without it they are skipped; the other sections use made-up files.
const HAS_N26 = existsSync(fileURLToPath(new URL('./fixtures/n26-june-2026.csv', import.meta.url)));
const skipped = (what: string) => console.log(`  [SKIP] ${what} (no N26 sample file)`);

// ── 1. The real N26 export, read by the generic path ───────────────────────
// The strongest available test of the sniffer: a file whose correct parse is
// already known, because a hand-written adapter parses it in production. The
// generic path has to agree with it field for field — including the hashes, or
// re-importing after switching to a profile would duplicate the whole ledger.
section('N26 export through the generic path');
if (!HAS_N26) skipped('N26 export through the generic path');
else {
  const bytes = fixture('n26-june-2026.csv');
  const s = sniffCsv(bytes);
  check('delimiter sniffed as ","', s.delimiter === ',', s.delimiter);
  check('encoding sniffed as utf-8', s.encoding === 'utf-8', s.encoding);
  check('header found at record 1', s.header_row === 1, String(s.header_row));
  check('date format iso', s.draft.date_format === 'iso', s.draft.date_format);
  check('ledger date = Value Date (col 1)', s.draft.col_date === 1, `got ${s.draft.col_date}`);
  check('booking date = Booking Date (col 0)', s.draft.col_booking_date === 0, `got ${s.draft.col_booking_date}`);
  check('amount mode single', s.draft.amount_mode === 'single', s.draft.amount_mode);
  check('amount column = Amount (EUR) (col 7)', s.draft.col_amount === 7, `got ${s.draft.col_amount}`);
  check('decimal separator dot', s.draft.decimal_separator === 'dot', s.draft.decimal_separator);
  check('payee = Partner Name (col 2)', s.draft.col_payee === 2, `got ${s.draft.col_payee}`);
  check('description = partner + reference', s.draft.cols_description === '2,5', s.draft.cols_description);

  const profile: ImportProfile = { ...s.draft, name: 'N26 (sniffed)' };
  const { rows, issues } = parseWithProfile(bytes, profile);
  const expected = parseN26(bytes);
  check('parses all 88 rows', rows.length === expected.length, `${rows.length} vs ${expected.length}`);
  check('no unreadable records', issues.length === 0, issues.map((i) => `#${i.record}: ${i.reason}`).join('; '));

  const same = (k: keyof (typeof rows)[number]) => rows.every((r, i) => r[k] === expected[i]![k]);
  check('dates identical to the hand-written adapter', same('date'));
  check('booking dates identical', same('booking_date'));
  check('amounts identical', same('amount'));
  check('payees identical', same('payee'));
  check('raw_descriptions identical', same('raw_description'));
  check('source_lines identical', same('source_line'));

  const a = await hashImportBatch(ACCOUNT, rows);
  const b = await hashImportBatch(ACCOUNT, expected);
  check('import hashes identical — switching to a profile re-imports nothing', a.every((h, i) => h === b[i]));
}

// ── 2. THE INVARIANT: mapping is interpretation, dialect is identity ───────
section('Mapping edits never move a hash; dialect edits always do');
if (!HAS_N26) skipped('mapping vs dialect checks');
else {
  const bytes = fixture('n26-june-2026.csv');
  const base: ImportProfile = { ...sniffCsv(bytes).draft, name: 'base' };
  const baseHashes = await hashImportBatch(ACCOUNT, parseWithProfile(bytes, base).rows);

  // Every mapping field, changed to something different and still valid.
  const remapped: ImportProfile = {
    ...base,
    col_date: 0,                 // swap value and booking date
    col_booking_date: 1,
    col_payee: 6,                // "Account Name" instead of "Partner Name"
    cols_description: '5,2,4',   // different columns, different order
    decimal_separator: 'auto',
    invert_sign: 1,              // even flipping every sign
    withdrawal_patterns: 'sparkasse,euronet',
  };
  const remappedRows = parseWithProfile(bytes, remapped).rows;
  const remappedHashes = await hashImportBatch(ACCOUNT, remappedRows);
  check('re-parse under a different mapping produces the same rows', remappedRows.length === baseHashes.length);
  check(
    'EVERY hash survives a full remap — this is what 0014 bought',
    remappedHashes.every((h, i) => h === baseHashes[i])
  );
  check('…and the rows really did change', remappedRows[0]!.amount === -parseWithProfile(bytes, base).rows[0]!.amount);

  // The dialect half, by contrast, re-keys the file — which is why the API
  // freezes it once a profile has imported rows. It has to be shown on a file
  // with non-ASCII bytes: the N26 export is pure ASCII, where every candidate
  // encoding decodes identically and re-reading it under another is harmless.
  const asciiRekeyed = await hashImportBatch(
    ACCOUNT,
    parseWithProfile(bytes, { ...base, encoding: 'windows-1252' }).rows
  );
  check(
    'an ASCII-only file is encoding-proof',
    asciiRekeyed.every((h, i) => h === baseHashes[i])
  );

  const deBytes = fixture('generic-de-sparkasse.csv');
  const deProfile: ImportProfile = { ...sniffCsv(deBytes).draft, name: 'de' };
  const deHashes = await hashImportBatch(ACCOUNT, parseWithProfile(deBytes, deProfile).rows);
  const deRekeyed = await hashImportBatch(
    ACCOUNT,
    parseWithProfile(deBytes, { ...deProfile, encoding: 'utf-8' }).rows
  );
  const moved = deRekeyed.filter((h, i) => h !== deHashes[i]).length;
  check(
    'changing the encoding of a file with umlauts re-keys it (hence the freeze)',
    moved > 0,
    `${moved} of ${deHashes.length} rows re-keyed`
  );

}

// ── 3. German export: cp1252, ';', preamble, dd.MM.yyyy, comma decimals ────
section('German bank export (windows-1252, ";", preamble, dd.MM.yyyy)');
{
  const bytes = fixture('generic-de-sparkasse.csv');
  const s = sniffCsv(bytes);
  check('encoding sniffed as windows-1252', s.encoding === 'windows-1252', s.encoding);
  check('delimiter sniffed as ";"', s.delimiter === ';', JSON.stringify(s.delimiter));
  check('header found at record 2, after the preamble line', s.header_row === 2, String(s.header_row));
  check('date format dmy', s.draft.date_format === 'dmy', s.draft.date_format);
  check('ledger date = Wertstellung (col 1)', s.draft.col_date === 1, `got ${s.draft.col_date}`);
  check('booking date = Buchungstag (col 0)', s.draft.col_booking_date === 0, `got ${s.draft.col_booking_date}`);
  check('decimal separator comma', s.draft.decimal_separator === 'comma', s.draft.decimal_separator);

  const profile: ImportProfile = { ...s.draft, name: 'Sparkasse' };
  const { rows, issues } = parseWithProfile(bytes, profile);
  check('5 transactions parsed', rows.length === 5, `got ${rows.length}`);
  check(
    'the "Saldo" footer is reported, not thrown',
    issues.length === 1 && issues[0]!.reason.includes('date'),
    issues.map((i) => i.reason).join('; ')
  );
  check('umlauts decoded (Bäckerei Müller)', rows[0]!.payee === 'Bäckerei Müller', rows[0]!.payee ?? '');
  check('dd.MM.yyyy → ISO, value date used', rows[0]!.date === '2026-06-02', rows[0]!.date);
  check('booking date kept separately', rows[0]!.booking_date === '2026-06-03', rows[0]!.booking_date ?? '');
  check('comma decimals → cents', rows[0]!.amount === -480, formatCents(rows[0]!.amount));
  check('German thousands separator', rows[3]!.amount === 245000, formatCents(rows[3]!.amount));
  check('negative thousands', rows[4]!.amount === -108950, formatCents(rows[4]!.amount));
  check('every date is valid ISO', rows.every((r) => isIsoDate(r.date)));

  // The default German withdrawal keywords still work through a profile.
  check('ATM row defaults to a transfer', defaultType(rows[2]!) === 'transfer', rows[2]!.payee ?? '');
  check('salary row defaults to income', defaultType(rows[3]!) === 'income');
  // …and a profile can replace them wholesale for a bank in another country.
  check(
    'a profile with its own patterns overrides the German defaults',
    defaultType(rows[2]!, ['bancomat']) === 'expense'
  );
}

// ── 4. Debit/credit pair, with a running balance column to be ignored ──────
section('Debit/credit pair (dd/MM/yyyy, dot decimals, plus a Balance column)');
{
  const bytes = fixture('generic-uk-paidout-paidin.csv');
  const s = sniffCsv(bytes);
  check('amount mode debit_credit', s.draft.amount_mode === 'debit_credit', s.draft.amount_mode);
  check('debit = Paid Out (col 2)', s.draft.col_debit === 2, `got ${s.draft.col_debit}`);
  check('credit = Paid In (col 3)', s.draft.col_credit === 3, `got ${s.draft.col_credit}`);
  check('Balance was not mistaken for the amount', s.draft.col_amount === null, String(s.draft.col_amount));
  check('date format dmy', s.draft.date_format === 'dmy', s.draft.date_format);
  check('only one date column, so no booking date', s.draft.col_booking_date === null);

  const { rows, issues } = parseWithProfile(bytes, { ...s.draft, name: 'UK' });
  check('4 transactions parsed', rows.length === 4, `got ${rows.length}`);
  check('no issues', issues.length === 0, issues.map((i) => i.reason).join('; '));
  check('debit becomes negative', rows[0]!.amount === -2340, formatCents(rows[0]!.amount));
  check('credit becomes positive', rows[1]!.amount === 210000, formatCents(rows[1]!.amount));
  check('dd/MM/yyyy → ISO', rows[0]!.date === '2026-06-01', rows[0]!.date);
}

// ── 5. Magnitude + sign column ────────────────────────────────────────────
section('Amount + sign column (Dare/Avere)');
{
  const bytes = fixture('generic-it-segno.csv');
  const s = sniffCsv(bytes);
  check('amount mode sign_column', s.draft.amount_mode === 'sign_column', s.draft.amount_mode);
  check('amount = Importo (col 4)', s.draft.col_amount === 4, `got ${s.draft.col_amount}`);
  check('sign = Segno (col 5)', s.draft.col_sign === 5, `got ${s.draft.col_sign}`);
  check('ledger date = Data valuta (col 1)', s.draft.col_date === 1, `got ${s.draft.col_date}`);

  const { rows, issues } = parseWithProfile(bytes, { ...s.draft, name: 'IT' });
  check('3 transactions parsed', rows.length === 3, `got ${rows.length}`);
  check('no issues', issues.length === 0, issues.map((i) => i.reason).join('; '));
  check('"D" is money out', rows[0]!.amount === -4120, formatCents(rows[0]!.amount));
  check('"A" is money in', rows[1]!.amount === 185000, formatCents(rows[1]!.amount));
  check('value date preferred over operation date', rows[1]!.date === '2026-06-02', rows[1]!.date);
}

// ── 6. Two identical lines in one file still both import ──────────────────
section('Occurrence index survives the generic path');
{
  const csv = [
    'Date,Description,Amount',
    '2026-06-01,CAFE TEMPO,-3.57',
    '2026-06-01,CAFE TEMPO,-3.57',
    '2026-06-02,CAFE TEMPO,-3.57',
  ].join('\n');
  const bytes = new TextEncoder().encode(csv);
  const s = sniffCsv(bytes);
  const { rows } = parseWithProfile(bytes, { ...s.draft, name: 'dupes' });
  check('3 rows parsed', rows.length === 3, `got ${rows.length}`);
  const hashes = await hashImportBatch(ACCOUNT, rows);
  check('the two byte-identical rows get distinct hashes', hashes[0] !== hashes[1]);
  check('all three hashes distinct', new Set(hashes).size === 3);
  const again = await hashImportBatch(ACCOUNT, parseWithProfile(bytes, { ...s.draft, name: 'dupes' }).rows);
  check('re-importing the same file reproduces them exactly', again.every((h, i) => h === hashes[i]));
}

// ── Six-decimal amounts ("1455.290000") ─────────────────────────────────────
section('amounts exported with 6 decimals');
{
  const csv = [
    'date,description,amount',
    '2026-06-01,SALARY,1455.290000',
    '2026-06-02,CAFE TEMPO,-3.574999',
    '2026-06-03,SHOP,-10.005000',
    '2026-06-04,PLAIN,-7.5',
  ].join('\n');
  const bytes = new TextEncoder().encode(csv);
  const s = sniffCsv(bytes);
  check('decimal separator sniffed as dot', s.draft.decimal_separator === 'dot', s.draft.decimal_separator);
  const { rows, issues } = parseWithProfile(bytes, { ...s.draft, name: 'six' });
  check('no row rejected', issues.length === 0, JSON.stringify(issues));
  const got = rows.map((r) => r.amount);
  check('1455.290000 → 145529 cents', got[0] === 145529, String(got[0]));
  check('-3.574999 → -357 cents', got[1] === -357, String(got[1]));
  check('-10.005000 → -1001 cents (half-up on magnitude)', got[2] === -1001, String(got[2]));
  check('-7.5 → -750 cents', got[3] === -750, String(got[3]));
}

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
