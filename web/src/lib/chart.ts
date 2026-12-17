// Axis helpers shared by every chart. One place, so no chart can label a
// 1.250 € gridline "1,3k" again: ticks are chosen first, as round numbers, and
// the axis maximum is whatever the last tick is — never the other way round.

/** Round tick step (in cents) giving at most `maxTicks` gridlines above `lo`. */
function niceStep(span: number, maxTicks: number): number {
  const raw = Math.max(span, 1) / maxTicks;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (m * exp >= raw) return m * exp;
  }
  return 10 * exp;
}

export type Scale = { min: number; max: number; ticks: number[] };

/**
 * A zero-based scale for bars: `max` is the first round tick at or above `v`.
 * Ticks exclude 0 (the baseline is drawn separately).
 */
export function barScale(v: number, maxTicks = 4): Scale {
  const step = niceStep(v <= 0 ? 10000 : v, maxTicks);
  const max = Math.max(step, Math.ceil(v / step) * step);
  const ticks: number[] = [];
  for (let t = step; t <= max + 0.5; t += step) ticks.push(t);
  return { min: 0, max, ticks };
}

/**
 * A scale for lines, which need not start at zero: a net worth that moves
 * between 23k and 42k drawn on a 0-based axis is a flat line in the top third.
 * The domain is padded outward to round ticks.
 */
export function lineScale(lo: number, hi: number, maxTicks = 4): Scale {
  if (hi <= lo) hi = lo + 10000;
  const step = niceStep(hi - lo, maxTicks);
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let t = min; t <= max + 0.5; t += step) ticks.push(t);
  return { min, max, ticks };
}

/** €-compact axis label from cents: 150000 → "1,5k", 125000 → "1,25k". */
export function axisLabel(cents: number): string {
  const eur = cents / 100;
  if (Math.abs(eur) >= 1000) return `${(eur / 1000).toLocaleString('de-DE', { maximumFractionDigits: 2 })}k`;
  return eur.toLocaleString('de-DE', { maximumFractionDigits: 0 });
}

/** YYYY-MM → "Jun" */
export function shortMonth(m: string): string {
  return new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
}
