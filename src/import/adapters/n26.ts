// N26 CSV export adapter.
//
// Format (verified against a real June-2026 export):
//   - UTF-8, comma-delimited, quoted where needed
//   - dates already ISO YYYY-MM-DD (no dd.MM.yyyy conversion needed here)
//   - TWO dates per row. "Value Date" is the day the money actually moved for
//     you (a card purchase's real day); "Booking Date" is the day N26 cleared
//     it, which for card presentments is 1-3 days later. The ledger date is the
//     day you SPENT the money, so we use Value Date, and keep Booking Date as
//     `booking_date` for audit + reconciling against the bank app's balance.
//     In the owner's real exports 73 of 546 rows differ, one across a month
//     boundary. See docs/DECISIONS.md § phase 14.
//   - amounts use a decimal POINT with the sign already correct
//     (negative = money out, positive = money in) — exactly our convention
//   - the bank's "Type" column (Presentment / Direct Debit / …) is a payment
//     mechanism, not a category; we ignore it for classification per
//     .claude/rules/categorization.md
//
// Columns:
//   0 Booking Date  1 Value Date  2 Partner Name  3 Partner Iban  4 Type
//   5 Payment Reference  6 Account Name  7 Amount (EUR)
//   8 Original Amount  9 Original Currency  10 Exchange Rate
import { parseCsvRecords } from '../csv';
import { parseAmountToCents } from '../../lib/money';
import { isIsoDate } from '../../lib/dates';
import type { BankAdapter, ParsedTransaction } from '../types';

const HEADER = [
  'Booking Date', 'Value Date', 'Partner Name', 'Partner Iban', 'Type',
  'Payment Reference', 'Account Name', 'Amount (EUR)', 'Original Amount',
  'Original Currency', 'Exchange Rate',
];

const COL = {
  bookingDate: 0,
  valueDate: 1,
  partnerName: 2,
  paymentReference: 5,
  amount: 7,
} as const;

function decode(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

function headerMatches(cells: string[] | undefined): boolean {
  if (!cells) return false;
  return HEADER.every((h, i) => (cells[i] ?? '').trim() === h);
}

export function detectN26(bytes: Uint8Array): boolean {
  return headerMatches(parseCsvRecords(decode(bytes))[0]?.cells);
}

export function parseN26(bytes: Uint8Array): ParsedTransaction[] {
  const rows = parseCsvRecords(decode(bytes));
  if (!headerMatches(rows[0]?.cells)) {
    throw new Error('not an N26 export: unexpected header');
  }

  const out: ParsedTransaction[] = [];
  for (let i = 1; i < rows.length; i++) {
    const { cells, raw } = rows[i]!;
    // Skip fully blank lines (e.g. a trailing newline row).
    if (cells.every((c) => c.trim() === '')) continue;

    const bookingDate = (cells[COL.bookingDate] ?? '').trim();
    if (!isIsoDate(bookingDate)) {
      throw new Error(`row ${i + 1}: bad booking date "${bookingDate}"`);
    }
    // Value date is the ledger date. Some rows (older exports, some transfer
    // types) leave it blank — fall back to the booking date rather than fail.
    const valueDate = (cells[COL.valueDate] ?? '').trim();
    if (valueDate !== '' && !isIsoDate(valueDate)) {
      throw new Error(`row ${i + 1}: bad value date "${valueDate}"`);
    }
    const date = valueDate || bookingDate;

    const amount = parseAmountToCents(cells[COL.amount] ?? '');
    if (amount === 0) {
      throw new Error(`row ${i + 1}: zero amount`);
    }

    const partner = (cells[COL.partnerName] ?? '').trim();
    const reference = (cells[COL.paymentReference] ?? '').trim();
    // raw_description is the verbatim text the rules engine matches on and the
    // dedupe hash is built from. Partner name is the merchant/counterparty;
    // append the payment reference when present (rent, salary "Lohn 05/2026",
    // tips date-ranges, etc.) so transfers are distinguishable.
    const raw_description = [partner, reference].filter(Boolean).join(' | ');

    out.push({
      date,
      amount,
      payee: partner || null,
      raw_description,
      booking_date: bookingDate,
      source_line: raw,
    });
  }
  return out;
}

export const n26Adapter: BankAdapter = {
  id: 'n26',
  label: 'N26',
  detect: detectN26,
  parse: parseN26,
};
