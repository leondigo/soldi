// The period Analysis looks at, and the one it is compared with.
//
// "Previous period of identical length" needs care because months aren't the same
// length. A period that starts on the 1st is counted in MONTHS, so:
//   1–14 Dec          → 1–14 Nov          (same days, not "the 14 days before")
//   all of February   → all of January    (whole month against whole month)
//   1 Sep – 14 Dec    → 1 May – 14 Aug
// Anything else is counted in days: 10–19 Mar → 28 Feb – 9 Mar.
// Dates picked by hand are always "the stretch right before" (`adjacent`): 1–3 Dec
// is compared with 28–30 Nov. Whole months still go against whole months.
// A year is compared with the same dates a year earlier (`stepMonths: 12`), because
// January–March against October–December says more about Christmas than about you.

import { addMonthsIso, monthOf } from './dates';

export type Period = { from: string; to: string };

const DAY = 86_400_000;
const ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Last day of a YYYY-MM month, as YYYY-MM-DD. */
export function monthEnd(month: string): string {
  return iso(ms(`${addMonthsIso(month, 1)}-01`) - DAY);
}

/** Every YYYY-MM the period touches, oldest first. */
export function monthsIn(p: Period): string[] {
  const out: string[] = [];
  for (let m = monthOf(p.from); m <= monthOf(p.to); m = addMonthsIso(m, 1)) out.push(m);
  return out;
}

/** The months lying wholly inside the period and already finished. */
export function fullMonthsIn(p: Period, currentMonth: string): string[] {
  return monthsIn(p).filter((m) => `${m}-01` >= p.from && monthEnd(m) <= p.to && m < currentMonth);
}

export function previousPeriod(p: Period, stepMonths?: number | 'adjacent'): Period {
  const whole = p.to === monthEnd(monthOf(p.to));
  if (p.from.endsWith('-01') && (whole || stepMonths !== 'adjacent')) {
    const step = typeof stepMonths === 'number' ? stepMonths : monthsIn(p).length;
    const endMonth = addMonthsIso(monthOf(p.to), -step);
    const sameDay = `${endMonth}-${p.to.slice(8, 10)}`;
    const last = monthEnd(endMonth);
    return {
      from: `${addMonthsIso(monthOf(p.from), -step)}-01`,
      // 30 March has no counterpart in February: stop at the month's last day.
      to: whole || sameDay > last ? last : sameDay,
    };
  }
  const days = Math.round((ms(p.to) - ms(p.from)) / DAY) + 1;
  return { from: iso(ms(p.from) - days * DAY), to: iso(ms(p.from) - DAY) };
}
