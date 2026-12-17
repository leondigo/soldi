// Unit checks for the Telegram entry parser, with the emphasis on backdating:
// every accepted `@date` form, and the rule that a year-less day/month always
// resolves to the most recent PAST occurrence (logging on 2 Jan for 31 Dec).
import { parseTelegramMessage, resolveDateSuffix } from '../src/telegram/parse';

let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.error(`  FAIL ${name}${detail ? `  — ${detail}` : ''}`);
  }
}

// 2026-07-08 is a Wednesday.
const TODAY = '2026-07-08';

function date(input: string, today = TODAY): string | null {
  const r = parseTelegramMessage(input, today);
  return r.kind === 'entry' ? r.date : null;
}

console.log('date suffix — relative');
check('no suffix = today', date('12,50 cafe coffee') === TODAY);
check('@today', date('4 cafe @today') === TODAY);
check('@yesterday', date('4 cafe @yesterday') === '2026-07-07');
check('@yd alias', date('4 cafe @yd') === '2026-07-07');
check('@-3 = three days ago', date('4 cafe @-3') === '2026-07-05');
check('@3d = three days ago', date('4 cafe @3d') === '2026-07-05');
check('@-30 crosses a month', date('4 cafe @-30') === '2026-06-08');

console.log('date suffix — weekdays (most recent at or before today)');
check('@mon', date('4 cafe @mon') === '2026-07-06');
check('@sat', date('4 cafe @sat') === '2026-07-04');
check('@wednesday = today', date('4 cafe @wednesday') === TODAY);
check('@Fri is case-insensitive', date('4 cafe @Fri') === '2026-07-03');

console.log('date suffix — explicit');
check('@04.07 padded', date('4 cafe @04.07') === '2026-07-04');
check('@4.7 unpadded', date('4 cafe @4.7') === '2026-07-04');
check('@4/7 slashes', date('4 cafe @4/7') === '2026-07-04');
check('@04.07.2026 full', date('4 cafe @04.07.2026') === '2026-07-04');
check('@4.7.26 two-digit year', date('4 cafe @4.7.26') === '2026-07-04');
check('@2026-07-04 ISO', date('4 cafe @2026-07-04') === '2026-07-04');
check('@15 = the 15th of last month when ahead', date('4 cafe @15') === '2026-06-15');
check('@5 = the 5th of this month', date('4 cafe @5') === '2026-07-05');

console.log('year inference rolls back, never forward');
check('31.12 logged on 2 Jan means last December', date('4 cafe @31.12', '2027-01-02') === '2026-12-31');
check('1.7 logged on 8 Jul means this July', date('4 cafe @1.7') === '2026-07-01');
check('a future month rolls back a year', date('4 cafe @20.12') === '2025-12-20');
check('an explicit future year is honoured', date('4 cafe @20.12.2026') === '2026-12-20');
check('29.02 in a non-leap year is rejected', date('4 cafe @29.02', '2026-03-01') === null);

console.log('bad dates are errors, not silent todays');
for (const bad of ['@nope', '@32.01', '@13.13', '@2026-13-01']) {
  const r = parseTelegramMessage(`4 cafe ${bad}`, TODAY);
  check(`${bad} rejected`, r.kind === 'error', JSON.stringify(r));
}
// A lone `@` is not a date token — "coffee @ tempo" is just a description.
const atSign = parseTelegramMessage('4 cafe coffee @ tempo', TODAY);
check('bare @ stays description', atSign.kind === 'entry' && atSign.description === 'coffee @ tempo' && atSign.date === TODAY);

console.log('the rest of the entry survives backdating');
const entry = parseTelegramMessage('12,50 alc drinks at barbie @yesterday', TODAY);
check('amount', entry.kind === 'entry' && entry.amountCents === -1250);
check('shortcode', entry.kind === 'entry' && entry.shortcode === 'alc');
check('description drops the date token', entry.kind === 'entry' && entry.description === 'drinks at barbie');
const income = parseTelegramMessage('+80 tips friday shift @sat', TODAY);
check('income stays positive', income.kind === 'entry' && income.amountCents === 8000);
check('income date', income.kind === 'entry' && income.date === '2026-07-04');

console.log('commands');
const cmd = parseTelegramMessage('/month@soldibot 2026-05', TODAY);
check('group @botname is stripped', cmd.kind === 'command' && cmd.name === 'month');
check('command args', cmd.kind === 'command' && cmd.args[0] === '2026-05');

console.log('resolveDateSuffix is pure');
check('unknown token → null', resolveDateSuffix('banana', TODAY) === null);

console.log(failures === 0 ? '\nall telegram parse checks passed' : `\n${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
