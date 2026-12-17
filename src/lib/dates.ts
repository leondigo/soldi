// Dates are ISO strings: YYYY-MM-DD. Months are YYYY-MM. Nothing else enters the DB.

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const GERMAN_DATE_RE = /^(\d{2})\.(\d{2})\.(\d{4})$/;

export function isIsoDate(s: string): boolean {
  if (!ISO_DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function isIsoMonth(s: string): boolean {
  return ISO_MONTH_RE.test(s);
}

/** The user's calendar. "Today" is the date on the user's wall, not in UTC: a cash entry
 *  at 00:30 local time belongs to the day just started, not the one that ended —
 *  on the 1st, UTC would even file it under the previous month. Shared with the SPA,
 *  so the browser and the Worker always agree on which day it is.
 *
 *  The zone is a setting (`settings.time_zone`), saved from the browser on first
 *  visit (TODO 11.6). The Worker loads it per request and before the cron
 *  (src/lib/timezone.ts); until one is saved, Europe/Berlin. One module-level
 *  value is fine: a Soldi install has one user, so every request sets the same zone. */
export const DEFAULT_TIME_ZONE = 'Europe/Berlin';

let zone = DEFAULT_TIME_ZONE;
let todayFmt = makeFmt(zone);

function makeFmt(tz: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
}

/** True for an IANA zone this runtime knows, e.g. "America/New_York". */
export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length === 0 || tz.length > 64) return false;
  try {
    makeFmt(tz);
    return true;
  } catch {
    return false;
  }
}

/** Switch the calendar todayIso()/currentMonth() use. Unknown zones are ignored. */
export function setTimeZone(tz: string | null | undefined): void {
  const next = tz && isTimeZone(tz) ? tz : DEFAULT_TIME_ZONE;
  if (next === zone) return;
  zone = next;
  todayFmt = makeFmt(zone);
}

export function getTimeZone(): string {
  return zone;
}

/** Today's date as YYYY-MM-DD in the user's time zone. */
export function todayIso(): string {
  const parts = Object.fromEntries(todayFmt.formatToParts(new Date()).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** YYYY-MM-DD → YYYY-MM */
export function monthOf(isoDate: string): string {
  return isoDate.slice(0, 7);
}

/** Current month as YYYY-MM in the user's time zone. */
export function currentMonth(): string {
  return todayIso().slice(0, 7);
}

/** Shift a YYYY-MM month by n (can be negative). */
export function addMonthsIso(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const total = y! * 12 + (m! - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

/** German bank format dd.MM.yyyy → YYYY-MM-DD. Throws on invalid input. */
export function germanToIso(s: string): string {
  const m = GERMAN_DATE_RE.exec(s.trim());
  if (!m) throw new Error(`not a dd.MM.yyyy date: ${s}`);
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  if (!isIsoDate(iso)) throw new Error(`invalid date: ${s}`);
  return iso;
}

// ── Profile-driven date parsing (generic CSV import) ───────────────────────
// A bank adapter written by hand knows its own date format. A user-mapped
// column does not, so the profile names one and this parses under it. Explicit
// beats clever: "03/04/2026" is a real date under both dmy and mdy, and only
// the person who exported the file knows which. Never guess per row.

export const DATE_FORMATS = ['iso', 'dmy', 'mdy', 'ymd'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

export function isDateFormat(s: unknown): s is DateFormat {
  return typeof s === 'string' && (DATE_FORMATS as readonly string[]).includes(s);
}

// Three numeric groups separated by - . / or space, plus an optional trailing
// time ("2026-06-01 00:00:00", "01.06.2026T12:34") which banks add and we drop.
const PARTS_RE = /^(\d{1,4})[-.\/ ](\d{1,2})[-.\/ ](\d{1,4})(?:[T ][\d:.]+)?(?:Z|[+-]\d{2}:?\d{2})?$/;

/**
 * Parse a date cell under an explicit format → ISO YYYY-MM-DD, or null if the
 * cell is not a date in that format. Two-digit years are read as 20xx: no bank
 * exports a statement from 1926, and the alternative is rejecting real files.
 */
export function parseDateWith(raw: string, format: DateFormat): string | null {
  const s = raw.trim();
  if (s === '') return null;
  const m = PARTS_RE.exec(s);
  if (!m) return null;
  const a = m[1]!, b = m[2]!, c = m[3]!;

  let y: string, mo: string, d: string;
  if (format === 'iso' || format === 'ymd') { y = a; mo = b; d = c; }
  else if (format === 'dmy') { d = a; mo = b; y = c; }
  else { mo = a; d = b; y = c; }

  if (y.length === 2) y = `20${y}`;
  if (y.length !== 4 || mo.length > 2 || d.length > 2) return null;

  const iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return isIsoDate(iso) ? iso : null;
}
