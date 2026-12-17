// Import dedupe. transactions.import_hash is UNIQUE, so re-uploading an
// overlapping CSV silently skips rows already present (the DB enforces it).
//
// Base key = `account_id|<the verbatim CSV line>`.
//
// WHY THE VERBATIM LINE, and not the parsed fields (migration 0014):
//   The hash is a row's identity for re-import. Keyed on parsed fields
//   (`account|date|amount|raw_description`) it is not really "this CSV line" —
//   it is "this CSV line, as interpreted by the adapter I happened to have on
//   the day I imported it". So ANY change to how a file is parsed silently
//   invalidates every stored hash, and the next import of the same file
//   duplicates the whole ledger.
//
//   That is not hypothetical: phase 14 moved the ledger date from the booking
//   column to the value column and orphaned all 537 stored hashes at a stroke.
//   It was survivable only because the original CSV still existed and a bespoke
//   two-pass repair script could bridge the old hashes to the new ones.
//
//   The verbatim line cannot be reinterpreted. Remapping columns, fixing a date
//   parser or changing how amounts are read leaves every hash untouched, which
//   is what makes a user-editable column mapping safe to build at all — the
//   person who remaps a column has no repair script, no original CSV, and no
//   way to know their ledger just doubled. See docs/DECISIONS.md § phase 15.
//
//   `transactions.source_line` stores that line, so a future re-parse can be
//   repaired entirely inside the database, without the original export.
//
// Occurrence index — the one deliberate refinement:
//   A bank statement can legitimately contain two byte-identical rows in the
//   same file (e.g. two €3,57 coffees at the same shop on the same day). A
//   plain hash would collide and the second real transaction would be dropped,
//   silently losing money from the ledger. So within a single parsed batch we
//   append `#1`, `#2`, … to the 2nd+ occurrences of an identical base key.
//   Re-importing the same file reproduces the same suffixes, so genuine
//   re-imports still dedupe correctly — nothing is double-counted.
import type { ParsedTransaction } from './types';

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Base key for a single transaction (before occurrence indexing). */
export function baseKey(accountId: number, t: ParsedTransaction): string {
  return `${accountId}|${t.source_line}`;
}

/** Hash for a single transaction — the plain, unindexed form. */
export function importHash(accountId: number, t: ParsedTransaction): Promise<string> {
  return sha256Hex(baseKey(accountId, t));
}

/**
 * Occurrence index of each key within its batch, in input order: 0 for the
 * first time a key appears, 1 for the second, …
 */
export function occurrences(keys: string[]): number[] {
  const seen = new Map<string, number>();
  return keys.map((key) => {
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return n;
  });
}

/** Apply the occurrence index to a list of base keys, in input order. */
function withOccurrences(keys: string[]): string[] {
  const idx = occurrences(keys);
  return keys.map((key, i) => (idx[i] === 0 ? key : `${key}#${idx[i]}`));
}

/**
 * Hash of one row whose occurrence index was already fixed by its batch.
 *
 * The index belongs to the WHOLE parsed file, so it must be computed once, at
 * preview, and carried to commit. Re-numbering at commit over only the rows
 * that survived preview shifts it: a file with one €3,57 coffee, then an export
 * with that line twice — preview says #0 duplicate, #1 new; commit receives
 * only the new one, re-numbers it #0, and INSERT OR IGNORE silently drops it.
 */
export function importHashAt(accountId: number, t: ParsedTransaction, occurrence: number): Promise<string> {
  const key = baseKey(accountId, t);
  return sha256Hex(occurrence === 0 ? key : `${key}#${occurrence}`);
}

/**
 * Occurrence-aware hashes for a whole parsed batch, in input order.
 * Identical rows within the batch get distinct hashes (see file header).
 */
export async function hashImportBatch(
  accountId: number,
  rows: ParsedTransaction[]
): Promise<string[]> {
  const keys = withOccurrences(rows.map((t) => baseKey(accountId, t)));
  return Promise.all(keys.map(sha256Hex));
}

// ── Pre-0014 scheme ────────────────────────────────────────────────────────
// Kept ONLY so scripts/rehash-import-lines.ts can recompute the hash a row is
// currently stored under and bridge it to the line-based one. Nothing in the
// running app may use these: an import path that still hashes parsed fields is
// the bug this migration exists to remove.

/** Pre-0014 base key: the parsed fields. */
export function legacyBaseKey(accountId: number, t: ParsedTransaction): string {
  return `${accountId}|${t.date}|${t.amount}|${t.raw_description}`;
}

/** Pre-0014 occurrence-aware hashes, exactly as the old importer produced them. */
export async function legacyHashImportBatch(
  accountId: number,
  rows: ParsedTransaction[]
): Promise<string[]> {
  const keys = withOccurrences(rows.map((t) => legacyBaseKey(accountId, t)));
  return Promise.all(keys.map(sha256Hex));
}
