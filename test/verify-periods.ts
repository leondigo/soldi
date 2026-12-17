/** Period arithmetic behind Analysis ("compared with the previous period"). Run: npm test */
import { fullMonthsIn, monthsIn, previousPeriod } from '../src/lib/periods';

let failures = 0;
function eq(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${ok ? '' : ` — got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`}`);
}
const prev = (from: string, to: string, step?: number | 'adjacent') => {
  const p = previousPeriod({ from, to }, step);
  return `${p.from}..${p.to}`;
};

console.log('previous period');
eq('month so far → same days of last month', prev('2026-12-01', '2026-12-14'), '2026-11-01..2026-11-14');
eq('whole month → whole month', prev('2026-02-01', '2026-02-28'), '2026-01-01..2026-01-31');
eq('31-day month → 30-day month', prev('2026-12-01', '2026-12-31'), '2026-11-01..2026-11-30');
eq('30 March → clamped to end of February', prev('2026-03-01', '2026-03-30'), '2026-02-01..2026-02-28');
eq('January crosses the year', prev('2026-01-01', '2026-01-10'), '2025-12-01..2025-12-10');
eq('months and a bit', prev('2026-09-01', '2026-12-14'), '2026-05-01..2026-08-14');
eq('this year so far → same dates last year', prev('2026-01-01', '2026-03-14', 12), '2025-01-01..2025-03-14');
eq('leap day → 28 February', prev('2028-01-01', '2028-02-29', 12), '2027-01-01..2027-02-28');
eq('whole year → whole year', prev('2026-01-01', '2026-12-31', 12), '2025-01-01..2025-12-31');
eq('odd range → the same number of days before', prev('2026-03-10', '2026-03-19'), '2026-02-28..2026-03-09');
eq('picked by hand: three days → the three days before', prev('2026-12-01', '2026-12-03', 'adjacent'), '2026-11-28..2026-11-30');
eq('picked by hand: whole months → whole months', prev('2026-10-01', '2026-11-30', 'adjacent'), '2026-08-01..2026-09-30');
eq('a single day', prev('2026-03-10', '2026-03-10'), '2026-03-09..2026-03-09');

console.log('months in a period');
eq('touches', monthsIn({ from: '2026-11-20', to: '2027-01-02' }), ['2026-11', '2026-12', '2027-01']);
eq('full and finished only', fullMonthsIn({ from: '2026-09-02', to: '2026-12-31' }, '2026-12'), ['2026-10', '2026-11']);

if (failures) { console.error(`${failures} failed`); process.exit(1); }
console.log('All period checks passed.');
