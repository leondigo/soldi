// Display-edge formatting only. Money logic lives in the shared Worker lib.
export { formatCents, formatEuros, parseAmountToCents } from '../../../src/lib/money';
export { todayIso, currentMonth } from '../../../src/lib/dates';

/** YYYY-MM-DD → "06.07." style short date for table rows. */
export function shortDate(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
}

/** YYYY-MM → "July 2026" */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

/** Shift YYYY-MM by n months. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y!, m! - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
