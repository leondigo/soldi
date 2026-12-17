// An import profile: a bank's CSV format expressed as data instead of code.
//
// This module owns the two halves of a profile and keeps them apart, because
// the difference is not cosmetic (see migrations/0015_import_profiles.sql):
//
//   DIALECT  encoding, delimiter, quote_char, header_row
//            -> decides what a record's verbatim text IS, and therefore what
//               its import_hash is. Frozen once the profile has imported rows.
//   MAPPING  every col_*, date_format, amount_mode, decimal_separator,
//            invert_sign, withdrawal_patterns
//            -> decides what a record MEANS. Editable forever; since 0014 the
//               hash does not depend on any of it.
//
// parseWithProfile never throws on a bad row. A hand-written adapter parses a
// format its author has seen, so a surprise there is a bug worth failing on. A
// user-mapped column meets files nobody has reviewed — footer totals, a blank
// value date, a "Saldo" line — and failing the whole import on record 3 of 400
// tells the user nothing about what to fix. Bad records come back as `issues`.
import { parseCsvRecords, type CsvRecord } from './csv';
import { decodeBytes, isEncoding, type Encoding } from './encoding';
import { parseDateWith, isDateFormat, type DateFormat } from '../lib/dates';
import { parseAmountToCentsWith, isDecimalSeparator, type DecimalSeparator } from '../lib/money';
import type { ParsedTransaction } from './types';

export const AMOUNT_MODES = ['single', 'debit_credit', 'sign_column'] as const;
export type AmountMode = (typeof AMOUNT_MODES)[number];

export type ImportProfile = {
  id?: number;
  name: string;
  // dialect
  encoding: Encoding;
  delimiter: string;
  quote_char: string;
  header_row: number;              // 1-based; 0 = no header
  header_signature: string | null;
  // mapping
  col_date: number;
  col_booking_date: number | null;
  date_format: DateFormat;
  amount_mode: AmountMode;
  col_amount: number | null;
  col_debit: number | null;
  col_credit: number | null;
  col_sign: number | null;
  sign_out_tokens: string | null;
  decimal_separator: DecimalSeparator;
  invert_sign: number;             // 0 | 1
  col_payee: number | null;
  cols_description: string;        // comma-separated 0-based indexes
  withdrawal_patterns: string | null;
  account_id: number | null;
};

/** The dialect fields, by name. Editing any of these re-keys existing rows. */
export const DIALECT_FIELDS = ['encoding', 'delimiter', 'quote_char', 'header_row'] as const;

/** Parse "0,2,5" into [0, 2, 5]. Non-numeric entries are dropped. */
export function parseIndexList(s: string): number[] {
  return s
    .split(',')
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isInteger(n) && n >= 0);
}

/** Split a comma/newline separated pattern list, lowercased, blanks dropped. */
export function parsePatternList(s: string | null): string[] {
  if (!s) return [];
  return s
    .split(/[,\n]/)
    .map((x) => x.trim().toLowerCase())
    .filter((x) => x !== '');
}

/**
 * A header's fingerprint, used to pick this profile automatically next time.
 * Normalized (trim + lowercase + collapsed whitespace) so a bank flipping the
 * capitalization of a column title does not orphan the profile — the mapping
 * is by index anyway, and a wrong auto-pick is one click to correct, while a
 * missed one means re-doing the mapping by hand.
 */
export function headerSignature(cells: string[]): string {
  return cells.map((c) => c.trim().toLowerCase().replace(/\s+/g, ' ')).join('|');
}

/** Records of a file under a profile's dialect, in file order. */
export function recordsOf(
  bytes: Uint8Array,
  p: Pick<ImportProfile, 'encoding' | 'delimiter' | 'quote_char'>
): CsvRecord[] {
  return parseCsvRecords(decodeBytes(bytes, p.encoding), p.delimiter, p.quote_char);
}

export type ParseIssue = {
  /** 1-based record number in the file, so it matches what a spreadsheet shows */
  record: number;
  line: string;
  reason: string;
};

export type ProfileParseResult = {
  rows: ParsedTransaction[];
  issues: ParseIssue[];
  /** data records considered (header and blank lines excluded) */
  scanned: number;
};

function cell(cells: string[], i: number | null): string {
  if (i === null || i < 0) return '';
  return (cells[i] ?? '').trim();
}

/** Signed cents for one record under the profile's amount mode. Throws on a bad cell. */
function amountOf(cells: string[], p: ImportProfile): number {
  const dec = p.decimal_separator;
  let amount: number;

  if (p.amount_mode === 'debit_credit') {
    const debit = cell(cells, p.col_debit);
    const credit = cell(cells, p.col_credit);
    if (debit !== '' && credit !== '') {
      // Both filled is not a formatting quirk — it means the two columns are
      // not a debit/credit pair, so every amount in the file may be wrong.
      throw new Error('both debit and credit columns are filled');
    }
    if (debit === '' && credit === '') throw new Error('no amount in either debit or credit column');
    amount =
      debit !== ''
        ? -Math.abs(parseAmountToCentsWith(debit, dec))
        : Math.abs(parseAmountToCentsWith(credit, dec));
  } else if (p.amount_mode === 'sign_column') {
    const magnitude = Math.abs(parseAmountToCentsWith(cell(cells, p.col_amount), dec));
    const token = cell(cells, p.col_sign).toLowerCase();
    const outTokens = parsePatternList(p.sign_out_tokens);
    if (outTokens.length === 0) throw new Error('profile has no sign_out_tokens');
    amount = outTokens.includes(token) ? -magnitude : magnitude;
  } else {
    amount = parseAmountToCentsWith(cell(cells, p.col_amount), dec);
  }

  if (p.invert_sign) amount = -amount;
  if (amount === 0) throw new Error('zero amount');
  return amount;
}

/**
 * Parse a whole file under a profile. Bad records are collected, not thrown:
 * see the module header.
 */
export function parseWithProfile(bytes: Uint8Array, p: ImportProfile): ProfileParseResult {
  const records = recordsOf(bytes, p);
  const descCols = parseIndexList(p.cols_description);
  // header_row is 1-based, so it is also exactly the number of leading records
  // (preamble + header) to skip. 0 = the file starts with data.
  const start = p.header_row > 0 ? p.header_row : 0;

  const rows: ParsedTransaction[] = [];
  const issues: ParseIssue[] = [];
  let scanned = 0;

  for (let i = start; i < records.length; i++) {
    const { cells, raw } = records[i]!;
    if (cells.every((c) => c.trim() === '')) continue; // blank line, incl. a trailing newline
    scanned++;
    const at = i + 1; // 1-based, as a spreadsheet numbers it

    try {
      const dateCell = cell(cells, p.col_date);
      const date = parseDateWith(dateCell, p.date_format);
      if (!date) throw new Error(`bad date "${dateCell}" for format ${p.date_format}`);

      // The bank's clearing date, when the file carries one. Audit-only; it
      // never feeds spending, budget, forecast or balance math (0013). A blank
      // one is fine — plenty of exports leave it empty on transfers.
      let booking: string | null = null;
      if (p.col_booking_date !== null) {
        const rawBooking = cell(cells, p.col_booking_date);
        if (rawBooking !== '') {
          booking = parseDateWith(rawBooking, p.date_format);
          if (!booking) throw new Error(`bad booking date "${rawBooking}" for format ${p.date_format}`);
        }
      }

      const amount = amountOf(cells, p);
      const payee = cell(cells, p.col_payee) || null;
      const raw_description = descCols.map((ci) => cell(cells, ci)).filter(Boolean).join(' | ');

      rows.push({
        date,
        amount,
        payee,
        raw_description,
        booking_date: booking,
        // The verbatim record — the row's identity. Never derived from the
        // parsed cells, so remapping any column above leaves the hash alone.
        source_line: raw,
      });
    } catch (e) {
      issues.push({
        record: at,
        line: raw.length > 300 ? `${raw.slice(0, 300)}…` : raw,
        reason: (e as Error).message,
      });
    }
  }

  return { rows, issues, scanned };
}

// ── Validation ─────────────────────────────────────────────────────────────

/** Coerce an untrusted API body into a profile, or explain what is wrong. */
export function validateProfile(
  body: Record<string, unknown>
): { profile: ImportProfile } | { error: string } {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name === '') return { error: 'name is required' };
  if (!isEncoding(body.encoding)) {
    return { error: 'encoding must be one of utf-8, windows-1252, iso-8859-1, utf-16le, utf-16be' };
  }
  if (typeof body.delimiter !== 'string' || body.delimiter.length !== 1) {
    return { error: 'delimiter must be a single character' };
  }
  const quote = body.quote_char === undefined ? '"' : body.quote_char;
  if (typeof quote !== 'string' || quote.length !== 1) return { error: 'quote_char must be a single character' };
  if (quote === body.delimiter) return { error: 'quote_char and delimiter must differ' };
  if (!Number.isInteger(body.header_row) || (body.header_row as number) < 0) {
    return { error: 'header_row must be 0 or a positive integer' };
  }
  if (!isDateFormat(body.date_format)) return { error: 'date_format must be one of iso, dmy, mdy, ymd' };
  if (!isDecimalSeparator(body.decimal_separator)) {
    return { error: 'decimal_separator must be one of auto, comma, dot' };
  }

  const idx = (v: unknown): number | null => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : null);
  const col_date = idx(body.col_date);
  if (col_date === null) return { error: 'col_date is required' };

  const mode = body.amount_mode;
  if (!(AMOUNT_MODES as readonly unknown[]).includes(mode)) {
    return { error: 'amount_mode must be one of single, debit_credit, sign_column' };
  }
  const col_amount = idx(body.col_amount);
  const col_debit = idx(body.col_debit);
  const col_credit = idx(body.col_credit);
  const col_sign = idx(body.col_sign);
  const sign_out_tokens =
    typeof body.sign_out_tokens === 'string' && body.sign_out_tokens.trim() !== ''
      ? body.sign_out_tokens.trim()
      : null;

  if (mode === 'single' && col_amount === null) return { error: 'col_amount is required for amount_mode "single"' };
  if (mode === 'debit_credit' && (col_debit === null || col_credit === null)) {
    return { error: 'col_debit and col_credit are required for amount_mode "debit_credit"' };
  }
  if (mode === 'sign_column' && (col_amount === null || col_sign === null || sign_out_tokens === null)) {
    return { error: 'col_amount, col_sign and sign_out_tokens are required for amount_mode "sign_column"' };
  }

  const cols_description = typeof body.cols_description === 'string' ? body.cols_description.trim() : '';
  if (parseIndexList(cols_description).length === 0) {
    // raw_description is what the rules engine matches on: an import with none
    // would put every row in the Inbox forever and no rule could ever fire.
    return { error: 'cols_description must list at least one column index' };
  }

  return {
    profile: {
      name,
      encoding: body.encoding,
      delimiter: body.delimiter,
      quote_char: quote,
      header_row: body.header_row as number,
      header_signature:
        typeof body.header_signature === 'string' && body.header_signature !== ''
          ? body.header_signature
          : null,
      col_date,
      col_booking_date: idx(body.col_booking_date),
      date_format: body.date_format,
      amount_mode: mode as AmountMode,
      col_amount,
      col_debit,
      col_credit,
      col_sign,
      sign_out_tokens,
      decimal_separator: body.decimal_separator,
      invert_sign: body.invert_sign === 1 || body.invert_sign === true ? 1 : 0,
      col_payee: idx(body.col_payee),
      cols_description,
      withdrawal_patterns:
        typeof body.withdrawal_patterns === 'string' && body.withdrawal_patterns.trim() !== ''
          ? body.withdrawal_patterns.trim()
          : null,
      account_id: idx(body.account_id),
    },
  };
}
