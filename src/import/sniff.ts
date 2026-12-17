// Sniffing an unknown bank CSV into a DRAFT profile.
//
// The point of this file is not to be right. It is to make the mapping editor
// open pre-filled instead of blank, because a blank 12-field form in front of
// someone who just wants their statement imported is where they give up. The
// user confirms or corrects every guess before a single row is written, and
// nothing here runs again once a profile is saved.
//
// Two rules it sticks to:
//   1. Guess from CONTENT first, headers second. A column called "Betrag" that
//      holds dates is a date column; a bank's own header text is a hint, not
//      evidence. Header keywords only break ties and name roles that content
//      cannot distinguish (which of two dates is the value date, which of two
//      amount columns is the debit).
//   2. Never guess something unknowable. "03/04/2026" is a valid date under
//      both dmy and mdy; only the exporter knows which. We pick the one that
//      parses more rows and, when they tie, say so in `warnings`.
import { parseCsvRecords } from './csv';
import { decodeBytes, sniffEncoding } from './encoding';
import { parseDateWith, DATE_FORMATS, type DateFormat } from '../lib/dates';
import { parseAmountToCentsWith } from '../lib/money';
import { headerSignature, type ImportProfile } from './profile';

const DELIMITERS = [',', ';', '\t', '|'] as const;

// How much of a column has to parse for it to count as a date column. Not 1.0:
// a real export leaves a value date blank on the odd transfer, and a column
// that is 95% dates is a date column with a gap, not a text column.
const DATE_COL_THRESHOLD = 0.9;

// Header keyword hints, English / German / Italian — the three languages the
// owner's banks and a European forker's banks actually export in. Matching is
// substring, lowercased.
const KW = {
  valueDate: ['value date', 'value', 'valuta', 'wertstellung', 'wert', 'data valuta', 'data operazione'],
  bookingDate: ['booking', 'buchung', 'buchungstag', 'posting', 'data contabile', 'contabile'],
  debit: ['debit', 'soll', 'belastung', 'ausgang', 'uscite', 'uscita', 'addebito', 'withdrawal', 'paid out'],
  credit: ['credit', 'haben', 'gutschrift', 'eingang', 'entrate', 'entrata', 'accredito', 'deposit', 'paid in'],
  amount: ['amount', 'betrag', 'importo', 'umsatz'],
  payee: [
    'partner name', 'partner', 'payee', 'beneficiary', 'counterparty', 'name',
    'empfänger', 'empfaenger', 'begünstigter', 'beguenstigter', 'auftraggeber',
    'beneficiario', 'controparte', 'ordinante',
  ],
  description: [
    'description', 'reference', 'payment reference', 'purpose', 'subject', 'memo', 'note',
    'verwendungszweck', 'beschreibung', 'buchungstext', 'zweck',
    'descrizione', 'causale', 'note',
  ],
} as const;

/** Tokens that can appear in a sign column and mean "money out". */
export const DEFAULT_SIGN_OUT_TOKENS = 's,soll,d,debit,dare,uscita,addebito,-,out,dr';
const SIGN_IN_TOKENS = ['h', 'haben', 'c', 'credit', 'a', 'avere', 'entrata', 'accredito', '+', 'in', 'cr'];

export type ColumnReport = {
  index: number;
  header: string;
  /** up to 5 distinct non-empty values, for the mapping editor to show */
  samples: string[];
  non_empty: number;
  /** fraction of non-empty values parseable as a date, per format */
  date_rate: Record<DateFormat, number>;
  /** fraction of non-empty values parseable as money */
  money_rate: number;
};

export type SniffResult = {
  encoding: string;
  delimiter: string;
  quote_char: string;
  header_row: number;
  header_signature: string | null;
  record_count: number;
  data_rows: number;
  columns: ColumnReport[];
  /** a ready-to-preview profile the user can correct; `name` is left blank */
  draft: ImportProfile;
  /** guesses that are genuinely uncertain — shown next to the mapping editor */
  warnings: string[];
};

function matches(header: string, keywords: readonly string[]): boolean {
  const h = header.trim().toLowerCase();
  if (h === '') return false;
  return keywords.some((k) => h.includes(k));
}

function looksLikeMoney(s: string): boolean {
  if (!/\d/.test(s)) return false;
  try {
    parseAmountToCentsWith(s, 'auto');
    return true;
  } catch {
    return false;
  }
}

/** Best delimiter: the one giving the most consistent, widest records. */
function sniffDelimiter(text: string, quote: string): string {
  const head = text.slice(0, 64 * 1024);
  let best = ',';
  let bestScore = -1;
  for (const d of DELIMITERS) {
    const records = parseCsvRecords(head, d, quote).slice(0, 30).filter((r) => r.cells.some((c) => c.trim() !== ''));
    if (records.length < 2) continue;
    // Modal field count, and how many records agree with it.
    const counts = new Map<number, number>();
    for (const r of records) counts.set(r.cells.length, (counts.get(r.cells.length) ?? 0) + 1);
    let modal = 1;
    let agree = 0;
    for (const [n, c] of counts) if (c > agree || (c === agree && n > modal)) { modal = n; agree = c; }
    if (modal < 2) continue;
    // Consistency dominates width: a file split on the wrong character usually
    // still yields SOME columns, but they wobble row to row.
    const score = (agree / records.length) * 100 + Math.min(modal, 20);
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

export function sniffCsv(bytes: Uint8Array): SniffResult {
  const warnings: string[] = [];
  const encoding = sniffEncoding(bytes);
  const quote_char = '"';
  const text = decodeBytes(bytes, encoding);
  const delimiter = sniffDelimiter(text, quote_char);
  // Indices here must mean the same thing they mean in parseWithProfile, which
  // reads the file straight from parseCsvRecords: `header_row` is a count of
  // leading records to skip. So blank lines are skipped by test, never filtered
  // out of the list — filtering would shift every index by however many blank
  // lines a bank happened to leave at the top.
  const records = parseCsvRecords(text, delimiter, quote_char);
  const blank = (r: { cells: string[] }) => r.cells.every((c) => c.trim() === '');
  if (records.every(blank)) {
    throw new Error('the file has no CSV records');
  }

  // Modal field count — preamble lines ("Konto;DE12…") have a different width
  // and must not drag the column profile around.
  const counts = new Map<number, number>();
  for (const r of records) counts.set(r.cells.length, (counts.get(r.cells.length) ?? 0) + 1);
  let width = 1;
  let agree = 0;
  for (const [n, c] of counts) if (c > agree || (c === agree && n > width)) { width = n; agree = c; }

  const rowHasDate = (cells: string[]) =>
    cells.some((c) => DATE_FORMATS.some((f) => parseDateWith(c.trim(), f) !== null));

  // First record that looks like data: modal width, and carries a date.
  let firstData = records.findIndex((r) => !blank(r) && r.cells.length === width && rowHasDate(r.cells));
  if (firstData === -1) {
    // No date anywhere is fatal for a ledger; still return something mappable.
    firstData = records.findIndex((r) => !blank(r) && r.cells.length === width);
    if (firstData === -1) firstData = 0;
    warnings.push('No column in this file parses as a date — check the delimiter, or map the date column by hand.');
  }
  // The header is the last non-blank record before the data, unless the file
  // starts with data (a headerless export) or that record is data itself.
  let headerAt = -1;
  for (let i = firstData - 1; i >= 0; i--) {
    if (blank(records[i]!)) continue;
    if (!rowHasDate(records[i]!.cells)) headerAt = i;
    break;
  }
  // header_row is 1-based AND is the number of leading records to skip, so the
  // header being at index h means skipping h + 1 records. With no header we
  // still have to skip any preamble, so `firstData` is the count.
  const header_row = headerAt >= 0 ? headerAt + 1 : firstData;
  const headerCells = headerAt >= 0 ? records[headerAt]!.cells : [];
  if (firstData > 0 && headerAt < 0) {
    warnings.push(`Records 1–${firstData} were skipped as preamble; no header row was found above the data.`);
  }
  if (headerAt >= 0 && headerAt + 1 !== firstData) {
    warnings.push(`The header is at record ${headerAt + 1} but data starts at record ${firstData + 1}; the rows between are skipped.`);
  }

  const data = records.slice(firstData).filter((r) => !blank(r) && r.cells.length === width);

  // ── per-column content profile ───────────────────────────────────────────
  const profileColumns = (sample: typeof data): ColumnReport[] => {
    const out: ColumnReport[] = [];
    for (let i = 0; i < width; i++) {
      const values = sample.map((r) => (r.cells[i] ?? '').trim()).filter((v) => v !== '');
      const date_rate = {} as Record<DateFormat, number>;
      for (const f of DATE_FORMATS) {
        date_rate[f] = values.length === 0 ? 0 : values.filter((v) => parseDateWith(v, f) !== null).length / values.length;
      }
      const money_rate = values.length === 0 ? 0 : values.filter(looksLikeMoney).length / values.length;
      const distinct: string[] = [];
      for (const v of values) if (!distinct.includes(v)) { distinct.push(v); if (distinct.length === 5) break; }
      out.push({ index: i, header: (headerCells[i] ?? '').trim(), samples: distinct, non_empty: values.length, date_rate, money_rate });
    }
    return out;
  };

  const bestFormatFor = (cols: ColumnReport[]): DateFormat => {
    let best: DateFormat = 'iso';
    let bestTotal = -1;
    for (const f of DATE_FORMATS) {
      const total = cols.reduce((acc, c) => acc + (c.date_rate[f] >= DATE_COL_THRESHOLD ? c.date_rate[f] : 0), 0);
      if (total > bestTotal) { bestTotal = total; best = f; }
    }
    return best;
  };

  // Two passes. A bank's own footer ("Saldo zum 30.06.2026;;;;1.203,51;EUR")
  // has the same field count as the data and would otherwise drag every rate
  // down — on a short statement one such line is enough to hide a whole date
  // column. So: find the strongest date column, keep only the records that
  // actually carry a date there, and re-read the file's shape from those.
  let sample = data.slice(0, 200);
  let columns = profileColumns(sample);
  {
    const f = bestFormatFor(columns);
    const primary = [...columns].sort((a, b) => b.date_rate[f] - a.date_rate[f])[0];
    if (primary && primary.date_rate[f] >= DATE_COL_THRESHOLD) {
      const refined = sample.filter((r) => parseDateWith((r.cells[primary.index] ?? '').trim(), f) !== null);
      if (refined.length > 0 && refined.length < sample.length) {
        sample = refined;
        columns = profileColumns(sample);
      }
    }
  }

  // ── dates ────────────────────────────────────────────────────────────────
  // One format for the whole file: banks do not mix formats between columns.
  const date_format: DateFormat = bestFormatFor(columns);
  const bestTotal = columns.reduce((acc, c) => acc + (c.date_rate[date_format] >= DATE_COL_THRESHOLD ? c.date_rate[date_format] : 0), 0);
  if (date_format === 'dmy' || date_format === 'mdy') {
    const other: DateFormat = date_format === 'dmy' ? 'mdy' : 'dmy';
    const otherTotal = columns.reduce((acc, c) => acc + (c.date_rate[other] >= DATE_COL_THRESHOLD ? c.date_rate[other] : 0), 0);
    if (Math.abs(otherTotal - bestTotal) < 0.01) {
      warnings.push(
        `Dates parse equally well as ${date_format} and ${other} — every day in this file is 12 or lower. ` +
          'Confirm the order against your bank, or the whole ledger lands on the wrong days.'
      );
    }
  }

  const dateCols = columns.filter((c) => c.date_rate[date_format] >= DATE_COL_THRESHOLD).map((c) => c.index);
  let col_date = dateCols[0] ?? 0;
  let col_booking_date: number | null = null;

  if (dateCols.length >= 2) {
    // Two dates = value date + booking date. The ledger date is the day you
    // SPENT the money (0013), i.e. the value date. Headers name it when they
    // can; otherwise the value date is the earlier of the two, because a card
    // presentment clears 1-3 days AFTER you paid, never before.
    const byValueKw = dateCols.find((i) => matches(columns[i]!.header, KW.valueDate));
    const byBookingKw = dateCols.find((i) => matches(columns[i]!.header, KW.bookingDate));
    if (byValueKw !== undefined) {
      col_date = byValueKw;
      col_booking_date = dateCols.find((i) => i !== byValueKw) ?? null;
    } else if (byBookingKw !== undefined) {
      col_booking_date = byBookingKw;
      col_date = dateCols.find((i) => i !== byBookingKw) ?? col_date;
    } else {
      const [a, b] = [dateCols[0]!, dateCols[1]!];
      let aEarlier = 0;
      let bEarlier = 0;
      for (const r of sample) {
        const da = parseDateWith((r.cells[a] ?? '').trim(), date_format);
        const db = parseDateWith((r.cells[b] ?? '').trim(), date_format);
        if (!da || !db || da === db) continue;
        if (da < db) aEarlier++; else bEarlier++;
      }
      col_date = aEarlier >= bEarlier ? a : b;
      col_booking_date = col_date === a ? b : a;
      warnings.push(
        `Two date columns and no header naming them: column ${col_date} was taken as the value date ` +
          '(the day you spent the money) because its dates run earlier. Swap them if that is wrong.'
      );
    }
    if (dateCols.length > 2) warnings.push(`${dateCols.length} date-like columns found; only two were mapped.`);
  }

  // ── amounts ──────────────────────────────────────────────────────────────
  const moneyCols = columns
    .filter((c) => c.money_rate >= 0.9 && c.index !== col_date && c.index !== col_booking_date && c.non_empty > 0)
    .map((c) => c.index);
  // A debit/credit pair is COMPLEMENTARY: on essentially every row exactly one
  // of the two is filled, and never both. Half-emptiness alone is not enough —
  // N26 has an "Original Amount" and an "Exchange Rate" that are both blank on
  // domestic rows and both filled on foreign ones, and reading those as a
  // debit/credit pair would sign every foreign transaction at random.
  const partial = moneyCols.filter((i) => columns[i]!.non_empty < sample.length * 0.95);
  let pair: [number, number] | null = null;
  for (let a = 0; a < partial.length && !pair; a++) {
    for (let b = a + 1; b < partial.length && !pair; b++) {
      const [x, y] = [partial[a]!, partial[b]!];
      let exactlyOne = 0;
      let both = 0;
      for (const r of sample) {
        const hx = (r.cells[x] ?? '').trim() !== '';
        const hy = (r.cells[y] ?? '').trim() !== '';
        if (hx && hy) both++;
        else if (hx || hy) exactlyOne++;
      }
      if (both === 0 && exactlyOne >= sample.length * 0.95) pair = [x, y];
    }
  }

  let amount_mode: ImportProfile['amount_mode'] = 'single';
  let col_amount: number | null = null;
  let col_debit: number | null = null;
  let col_credit: number | null = null;
  let col_sign: number | null = null;
  let sign_out_tokens: string | null = null;

  const signCol = columns.find(
    (c) =>
      c.index !== col_date &&
      c.index !== col_booking_date &&
      c.non_empty > 0 &&
      c.samples.length > 0 &&
      c.samples.length <= 3 &&
      c.samples.every((v) => {
        const t = v.toLowerCase();
        return DEFAULT_SIGN_OUT_TOKENS.split(',').includes(t) || SIGN_IN_TOKENS.includes(t);
      })
  );

  if (pair) {
    amount_mode = 'debit_credit';
    const d = pair.find((i) => matches(columns[i]!.header, KW.debit));
    const cr = pair.find((i) => matches(columns[i]!.header, KW.credit));
    col_debit = d ?? pair.find((i) => i !== cr) ?? pair[0]!;
    col_credit = cr ?? pair.find((i) => i !== col_debit) ?? pair[1]!;
    if (d === undefined && cr === undefined) {
      warnings.push(
        `Two half-filled amount columns look like a debit/credit pair; ${col_debit} was taken as money out. ` +
          'Swap them if the signs come out backwards.'
      );
    }
  } else if (signCol && moneyCols.length >= 1) {
    amount_mode = 'sign_column';
    col_amount = moneyCols.find((i) => matches(columns[i]!.header, KW.amount)) ?? moneyCols[0]!;
    col_sign = signCol.index;
    sign_out_tokens = DEFAULT_SIGN_OUT_TOKENS;
  } else if (moneyCols.length > 0) {
    amount_mode = 'single';
    // Prefer a column the header calls an amount; among the rest prefer one
    // that actually carries negatives — a running balance rarely does.
    const hasNegative = (i: number) => columns[i]!.samples.some((v) => v.trim().startsWith('-') || v.trim().endsWith('-'));
    col_amount =
      moneyCols.find((i) => matches(columns[i]!.header, KW.amount)) ??
      moneyCols.find(hasNegative) ??
      moneyCols[0]!;
    if (moneyCols.length > 1 && !matches(columns[col_amount]!.header, KW.amount)) {
      warnings.push(`${moneyCols.length} numeric columns found; column ${col_amount} was taken as the amount. One of the others may be a running balance.`);
    }
    if (!hasNegative(col_amount)) {
      warnings.push(
        `Column ${col_amount} has no negative values in the sample. If this export writes expenses as positive numbers, turn on "flip the sign".`
      );
    }
  } else {
    warnings.push('No column parses as money — check the delimiter and the decimal separator, then map the amount by hand.');
  }

  // Decimal separator, read off the chosen amount column's actual values.
  const amountSamples = [col_amount, col_debit, col_credit]
    .filter((i): i is number => i !== null)
    .flatMap((i) => columns[i]!.samples);
  const decimal_separator: ImportProfile['decimal_separator'] = amountSamples.some((v) => /,\d{1,2}\s*$/.test(v))
    ? 'comma'
    : amountSamples.some((v) => /\.\d{1,2}\s*$/.test(v) || /\.\d{4,}\s*$/.test(v))   // 4+ digits can't be thousands
      ? 'dot'
      : 'auto';

  // ── text ─────────────────────────────────────────────────────────────────
  const textCols = columns.filter(
    (c) =>
      c.index !== col_date && c.index !== col_booking_date &&
      c.index !== col_amount && c.index !== col_debit && c.index !== col_credit && c.index !== col_sign &&
      c.money_rate < 0.5 && c.non_empty > 0
  );
  const avgLen = (c: ColumnReport) => (c.samples.reduce((s, v) => s + v.length, 0) / Math.max(c.samples.length, 1));
  const payeeCol =
    textCols.find((c) => matches(c.header, KW.payee)) ??
    // No header hint: the payee is the wordiest column that is still mostly
    // distinct — an IBAN column is long but a "Type" column repeats itself.
    [...textCols].sort((a, b) => avgLen(b) - avgLen(a))[0];
  const col_payee = payeeCol ? payeeCol.index : null;

  const descCols: number[] = [];
  if (col_payee !== null) descCols.push(col_payee);
  for (const c of textCols) {
    if (c.index !== col_payee && matches(c.header, KW.description)) descCols.push(c.index);
  }
  if (descCols.length === 0 && textCols.length > 0) descCols.push(textCols[0]!.index);

  const draft: ImportProfile = {
    name: '',
    encoding,
    delimiter,
    quote_char,
    header_row,
    header_signature: headerAt >= 0 ? headerSignature(headerCells) : null,
    col_date,
    col_booking_date,
    date_format,
    amount_mode,
    col_amount,
    col_debit,
    col_credit,
    col_sign,
    sign_out_tokens,
    decimal_separator,
    invert_sign: 0,
    col_payee,
    cols_description: descCols.join(','),
    withdrawal_patterns: null,
    account_id: null,
  };

  return {
    encoding,
    delimiter,
    quote_char,
    header_row,
    header_signature: draft.header_signature,
    record_count: records.filter((r) => !blank(r)).length,
    data_rows: data.length,
    columns,
    draft,
    warnings,
  };
}
