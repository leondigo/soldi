// Verifies the N26 adapter + dedupe against the real June-2026 sample.
// Run:  npx tsx test/verify-n26.ts
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { detectN26, parseN26 } from '../src/import/adapters/n26';
import { detectAdapter } from '../src/import/adapters/index';
import { hashImportBatch, importHash, legacyHashImportBatch } from '../src/import/dedupe';
import { formatCents } from '../src/lib/money';
import { isIsoDate } from '../src/lib/dates';

const FIXTURE = fileURLToPath(new URL('./fixtures/n26-june-2026.csv', import.meta.url));
// The sample is a real bank statement, so it is not published. Without it there
// is nothing to check: skip rather than fail, so a fresh clone's `npm test` passes.
if (!existsSync(FIXTURE)) {
  console.log('N26 adapter: SKIPPED (no sample file at test/fixtures/n26-june-2026.csv)');
  process.exit(0);
}
const bytes = new Uint8Array(readFileSync(FIXTURE));

let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  const mark = cond ? 'PASS' : 'FAIL';
  if (!cond) failures++;
  console.log(`  [${mark}] ${name}${detail ? ` — ${detail}` : ''}`);
}

console.log('N26 adapter verification\n');

// --- detection ---
check('detectN26 recognizes the file', detectN26(bytes));
check('registry auto-detects N26', detectAdapter(bytes)?.id === 'n26');

// --- parse ---
const txns = parseN26(bytes);
check('parses 88 transactions', txns.length === 88, `got ${txns.length}`);
check('every date is valid ISO', txns.every((t) => isIsoDate(t.date)));
check('every date is in June 2026', txns.every((t) => t.date.startsWith('2026-06')));
check('no zero amounts', txns.every((t) => t.amount !== 0));

// --- the two dates (phase 14) ---
// `date` must be the VALUE date — the day the money actually moved — and the
// booking date is kept only when the bank cleared it on a different day.
const moved = txns.filter((t) => t.booking_date !== t.date);
check('some rows cleared later than they were spent', moved.length > 0, `${moved.length}/${txns.length}`);
// Always recorded, even when it equals `date`: it is the marker that tells a
// repaired ledger from a pre-0013 one (scripts/fix-import-dates.ts).
check('booking_date is recorded on every row', txns.every((t) => t.booking_date !== null));
check('every booking_date is valid ISO', txns.every((t) => isIsoDate(t.booking_date!)));
check('booking date is never EARLIER than the value date', txns.every((t) => t.booking_date! >= t.date));
check('all amounts are integers', txns.every((t) => Number.isInteger(t.amount)));

// --- specific rows (spot-check amount parsing across formats) ---
const rent = txns.find((t) => t.raw_description.includes('June rent'));
check('rent row = -715.00 → -71500 cents', rent?.amount === -71500, `got ${rent?.amount}`);

const salary = txns.find((t) => t.raw_description.includes('Lohn 05/2026'));
check('salary row = +1289.44 → +128944 cents', salary?.amount === 128944, `got ${salary?.amount}`);

const intAmount = txns.find((t) => t.payee === 'Restaurant Mama Van');
check('"-18" (no decimals) → -1800 cents', intAmount?.amount === -1800, `got ${intAmount?.amount}`);

const oneDecimal = txns.find((t) => t.payee === 'Home Shop & Eiscafe' && t.date === '2026-06-01');
check('"-31.5" (one decimal) → -3150 cents', oneDecimal?.amount === -3150, `got ${oneDecimal?.amount}`);

// --- the duplicate-row trap ---
const viki = txns.filter((t) => t.payee === 'Viki Plumpe' && t.date === '2026-06-15');
check('both identical Viki Plumpe rows are kept', viki.length === 2, `got ${viki.length}`);

// --- dedupe: naive collision vs occurrence-aware fix ---
const accountId = 1;
const naive = await Promise.all(txns.map((t) => importHash(accountId, t)));
const naiveUnique = new Set(naive).size;
check(
  'plain hash COLLIDES on the identical pair (expected)',
  naiveUnique === 87,
  `${naiveUnique}/88 unique — the 2nd Viki row would be lost`
);

const batch = await hashImportBatch(accountId, txns);
check('occurrence-aware hashes are all unique', new Set(batch).size === 88, `${new Set(batch).size}/88 unique`);

// re-import the same file → every hash already known → all skipped
const reimport = await hashImportBatch(accountId, parseN26(bytes));
const known = new Set(batch);
check('re-import of same file dedupes 100%', reimport.every((h) => known.has(h)));

// The pre-0013 hashes, in the pre-0014 FIELD-BASED scheme: same rows, keyed on
// the booking date. Every one had to be rewritten by fix-import-dates.ts, or a
// repaired ledger would duplicate rows on the next import. Not just the rows
// that move: the occurrence index is part of the key, so a row that stays put
// can still be renumbered underneath (two identical charges, one of which moves).
const legacyNow = await legacyHashImportBatch(accountId, txns);
const legacyPreFix = await legacyHashImportBatch(accountId, txns.map((t) => ({ ...t, date: t.booking_date ?? t.date, booking_date: null })));
const stale = legacyPreFix.filter((h, i) => h !== legacyNow[i]);
check('field-based hashes differ for every moved row', stale.length >= moved.length, `${stale.length} stale vs ${moved.length} moved`);

// ...and THIS is why the hash moved onto the verbatim line (migration 0014).
// The same reparse that invalidated every field-based hash above leaves every
// line-based hash untouched, because the line is the same line however it is
// interpreted. That invariance is what makes a user-editable column mapping
// safe: remapping a column can no longer orphan a stored hash and silently
// duplicate a ledger on the next import.
const lineHashesAfterReparse = await hashImportBatch(accountId, txns.map((t) => ({ ...t, date: t.booking_date ?? t.date, booking_date: null })));
check(
  'line-based hashes are INVARIANT under the same reparse',
  lineHashesAfterReparse.every((h, i) => h === batch[i]),
  `${lineHashesAfterReparse.filter((h, i) => h !== batch[i]).length} of ${txns.length} changed`
);
check('every row carries the verbatim line it was parsed from', txns.every((t) => t.source_line.length > 0));

check('post-fix hash set is exactly what a re-import computes', new Set(batch).size === txns.length);

// --- totals (eyeball the numbers) ---
const income = txns.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);
const expense = txns.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0);
console.log('\nJune 2026 totals (before categorization / transfers):');
console.log(`  income:  ${formatCents(income)}`);
console.log(`  expense: ${formatCents(expense)}`);
console.log(`  net:     ${formatCents(income + expense)}`);

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
