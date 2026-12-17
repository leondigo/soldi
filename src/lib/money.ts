// Money is integer cents everywhere. Negative = expense, positive = income.
// Parsing happens only at input boundaries; formatting only at display edges.

/**
 * Parse user/CSV input into integer cents.
 * Accepts: "-12,50" (decimal comma), "1.234,56" (German thousands),
 * "-12.50" (decimal dot), "+80", "4", with optional € and whitespace.
 * Throws on anything else.
 */
export function parseAmountToCents(raw: string): number {
  let s = raw.trim().replace(/[\s€]/g, '').replace(/−/g, '-');
  if (s === '') throw new Error('empty amount');

  let sign = 1;
  if (s.startsWith('+')) {
    s = s.slice(1);
  } else if (s.startsWith('-')) {
    sign = -1;
    s = s.slice(1);
  }

  let intPart: string;
  let fracPart = '';
  if (s.includes(',')) {
    // Decimal comma; dots (if any) are thousands separators
    const pieces = s.split(',');
    if (pieces.length !== 2) throw new Error(`invalid amount: ${raw}`);
    intPart = pieces[0]!.replace(/\./g, '');
    fracPart = pieces[1]!;
  } else {
    const pieces = s.split('.');
    if (pieces.length === 2 && pieces[1]!.length <= 2) {
      // Decimal dot
      intPart = pieces[0]!;
      fracPart = pieces[1]!;
    } else {
      // No decimals; dots (if any) are thousands separators
      intPart = pieces.join('');
    }
  }

  if (intPart === '') intPart = '0';
  if (!/^\d+$/.test(intPart) || !/^\d{0,2}$/.test(fracPart)) {
    throw new Error(`invalid amount: ${raw}`);
  }
  const cents = parseInt(intPart, 10) * 100 + parseInt(fracPart.padEnd(2, '0') || '0', 10);
  return sign * cents;
}

/**
 * Format integer cents for display: -1234567 → "-12.345,67 €". The space before
 * € is a no-break space (U+00A0), so a narrow cell never puts € on its own line.
 */
export function formatCents(cents: number): string {
  if (!Number.isInteger(cents)) throw new Error(`not integer cents: ${cents}`);
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const euros = Math.floor(abs / 100).toString();
  const withThousands = euros.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const rem = (abs % 100).toString().padStart(2, '0');
  return `${sign}${withThousands},${rem}\u00a0€`;
}

/**
 * Whole euros for tight spots (bar labels, phone rows): -123467 → "-1.235 €".
 * Anything under one euro keeps its cents, so 0,40 € never reads as nothing.
 */
export function formatEuros(cents: number): string {
  if (cents !== 0 && Math.abs(cents) < 100) return formatCents(cents);
  return formatCents(Math.sign(cents) * Math.round(Math.abs(cents) / 100) * 100).replace(',00', '');
}

/** Runtime guard for API input: must be a safe integer (cents). */
export function assertCents(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new Error(`${field} must be integer cents`);
  }
  return value;
}

// ── Profile-driven amount parsing (generic CSV import) ─────────────────────
// parseAmountToCents above infers the decimal separator per value, which is
// right for a hand-written adapter reading a format we have already seen. A
// user-mapped column needs the separator PINNED, because "1.234" is 1234,00 in
// a comma-decimal file and 1,23 in a dot-decimal one, and only the person who
// exported the file knows which. 'auto' keeps the inferring behaviour.

export const DECIMAL_SEPARATORS = ['auto', 'comma', 'dot'] as const;
export type DecimalSeparator = (typeof DECIMAL_SEPARATORS)[number];

export function isDecimalSeparator(s: unknown): s is DecimalSeparator {
  return typeof s === 'string' && (DECIMAL_SEPARATORS as readonly string[]).includes(s);
}

/**
 * Parse an amount cell under an explicit decimal separator → integer cents.
 * Handles a trailing minus ("12,50-", which German exports really do write),
 * thousands separators (`.` `,` `'` and non-breaking spaces), and a currency
 * symbol or ISO code stuck to the number. Throws on anything else.
 */
export function parseAmountToCentsWith(raw: string, decimal: DecimalSeparator): number {
  if (decimal === 'auto') return parseAmountToCents(raw);

  let s = raw
    .replace(/[\u00a0\u202f]/g, '')          // non-breaking spaces used as thousands marks
    .replace(/[−–—]/g, '-')                   // unicode minus / dashes banks paste in
    .trim()
    .replace(/^(?:EUR|€)\s*/i, '')
    .replace(/\s*(?:EUR|€)$/i, '')
    .replace(/[\s']/g, '');
  if (s === '') throw new Error('empty amount');

  let sign = 1;
  if (s.endsWith('-')) { sign = -1; s = s.slice(0, -1); }   // trailing-minus convention
  else if (s.endsWith('+')) { s = s.slice(0, -1); }
  if (s.startsWith('-')) { sign = -1; s = s.slice(1); }
  else if (s.startsWith('+')) { s = s.slice(1); }

  const sep = decimal === 'comma' ? ',' : '.';
  const thousands = decimal === 'comma' ? '.' : ',';
  s = s.split(thousands).join('');

  const pieces = s.split(sep);
  if (pieces.length > 2) throw new Error(`invalid amount: ${raw}`);
  const intPart = pieces[0] === '' ? '0' : pieces[0]!;
  const fracPart = pieces[1] ?? '';
  // A pinned separator makes extra fractional digits unambiguous (exports like
  // "1455.290000"): round half-up to cents instead of rejecting the row.
  if (!/^\d+$/.test(intPart) || !/^\d*$/.test(fracPart)) {
    throw new Error(`invalid amount: ${raw}`);
  }
  let cents = parseInt(intPart, 10) * 100 + parseInt(fracPart.slice(0, 2).padEnd(2, '0'), 10);
  if (fracPart.length > 2 && fracPart.charCodeAt(2) >= 53) cents += 1;   // third digit >= '5'
  return sign * cents;
}
