// Pure parsing for the Telegram entry syntax. No DB, no fetch — testable in isolation.
// Syntax: `<amount> <shortcode> [free-text description] [@date]`
// `12,50 alc drinks with friends` / `4 cafe` / `+80 gift birthday` /
// `... @4.7` / `... @yesterday` / `... @sat` / `... @-3` / `... @2026-07-04`.

import { parseAmountToCents } from '../lib/money';
import { isIsoDate } from '../lib/dates';

export type ParsedEntry = {
  kind: 'entry';
  amountCents: number; // signed: negative = expense, positive = income
  shortcode: string;
  description: string | null;
  date: string; // ISO YYYY-MM-DD
};

export type ParsedCommand = {
  kind: 'command';
  name: string; // lowercase, without leading slash
  args: string[];
};

export type ParseError = { kind: 'error'; message: string };

export type ParseResult = ParsedEntry | ParsedCommand | ParseError;

const DATE_SUFFIX_RE = /^@(.+)$/;
// day/month separated by . / or - ; 1-2 digit day and month, optional 2- or 4-digit year
const DMY_RE = /^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2}|\d{4}))?$/;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_ONLY_RE = /^(\d{1,2})\.?$/;
const DAYS_AGO_RE = /^-(\d{1,3})d?$|^(\d{1,3})d$/;

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

function shiftDays(todayIso: string, n: number): string {
  const d = new Date(`${todayIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Build an ISO date from day/month with no year given. Picks the year that puts the
 * date in the *past*: logging `@31.12` on 2 January means last December, not next one.
 */
function inferYear(day: number, month: number, todayIso: string): string | null {
  const year = Number(todayIso.slice(0, 4));
  for (const y of [year, year - 1]) {
    const iso = `${y}-${pad(month)}-${pad(day)}`;
    if (isIsoDate(iso) && iso <= todayIso) return iso;
  }
  const iso = `${year}-${pad(month)}-${pad(day)}`;
  return isIsoDate(iso) ? iso : null;
}

/** Resolve a `@...` date suffix token (without the leading `@`) against "today". */
export function resolveDateSuffix(token: string, todayIso: string): string | null {
  const t = token.trim().toLowerCase();
  if (t === '') return null;
  if (t === 'today' || t === 'tdy' || t === 'oggi') return todayIso;
  if (t === 'yesterday' || t === 'yd' || t === 'yest' || t === 'ieri') return shiftDays(todayIso, -1);

  const ago = DAYS_AGO_RE.exec(t);
  if (ago) return shiftDays(todayIso, -Number(ago[1] ?? ago[2]));

  const weekday = WEEKDAYS[t];
  if (weekday !== undefined) {
    // most recent occurrence at or before today
    const todayDow = new Date(`${todayIso}T00:00:00Z`).getUTCDay();
    const back = (todayDow - weekday + 7) % 7;
    return shiftDays(todayIso, -back);
  }

  const iso = ISO_RE.exec(t);
  if (iso) return isIsoDate(t) ? t : null;

  const dmy = DMY_RE.exec(t);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const yearToken = dmy[3];
    if (yearToken === undefined) return inferYear(day, month, todayIso);
    const year = yearToken.length === 2 ? 2000 + Number(yearToken) : Number(yearToken);
    const candidate = `${year}-${pad(month)}-${pad(day)}`;
    return isIsoDate(candidate) ? candidate : null;
  }

  const dayOnly = DAY_ONLY_RE.exec(t);
  if (dayOnly) {
    // `@15` = the 15th of this month, or of last month if that is still ahead of us
    const day = Number(dayOnly[1]);
    if (day < 1 || day > 31) return null;
    const [y, m] = todayIso.split('-').map(Number);
    const thisMonth = `${y}-${pad(m!)}-${pad(day)}`;
    if (isIsoDate(thisMonth) && thisMonth <= todayIso) return thisMonth;
    const prevY = m === 1 ? y! - 1 : y!;
    const prevM = m === 1 ? 12 : m! - 1;
    const lastMonth = `${prevY}-${pad(prevM)}-${pad(day)}`;
    return isIsoDate(lastMonth) ? lastMonth : null;
  }

  return null;
}

export function parseTelegramMessage(text: string, todayIso: string): ParseResult {
  const trimmed = text.trim();
  if (trimmed === '') return { kind: 'error', message: 'empty message' };

  if (trimmed.startsWith('/')) {
    const [head, ...args] = trimmed.slice(1).split(/\s+/);
    // Telegram appends @botname to commands sent in groups
    return { kind: 'command', name: (head ?? '').toLowerCase().split('@')[0]!, args };
  }

  const tokens = trimmed.split(/\s+/);

  let date = todayIso;
  const last = tokens[tokens.length - 1]!;
  const dateMatch = DATE_SUFFIX_RE.exec(last);
  if (dateMatch) {
    const resolved = resolveDateSuffix(dateMatch[1]!, todayIso);
    if (resolved === null) return { kind: 'error', message: `bad date: ${last}` };
    date = resolved;
    tokens.pop();
  }

  if (tokens.length < 2) {
    return { kind: 'error', message: 'usage: <amount> <shortcode> [text]' };
  }

  const amountToken = tokens[0]!;
  const shortcode = tokens[1]!.toLowerCase();
  const description = tokens.slice(2).join(' ') || null;

  const isIncome = amountToken.startsWith('+');
  let amountCents: number;
  try {
    amountCents = Math.abs(parseAmountToCents(amountToken));
  } catch {
    return { kind: 'error', message: `bad amount: ${amountToken}` };
  }
  if (amountCents === 0) return { kind: 'error', message: 'amount must not be zero' };

  return {
    kind: 'entry',
    amountCents: isIncome ? amountCents : -amountCents,
    shortcode,
    description,
    date,
  };
}
