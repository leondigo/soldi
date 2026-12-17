/** The signed sign-in cookie for AUTH_MODE=code (src/lib/session.ts). Run: npm test */
import {
  MIN_CODE_LENGTH,
  SESSION_MAX_AGE_S,
  codeMatches,
  configProblem,
  makeToken,
  newSessionSecret,
  readToken,
} from '../src/lib/session';

let failures = 0;
function eq(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${ok ? '' : ` — got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`}`);
}

// Made-up test values, not real secrets.
const CODE = 'correct horse battery staple';
const SECRET = 'test-session-secret-0123456789abcdef';
const NOW = 1_800_000_000;
const ok = async (token: string, now = NOW, code = CODE, secret = SECRET) => (await readToken(token, secret, code, now)).ok;

console.log('setup code');
eq('right code', await codeMatches(CODE, CODE), true);
eq('stray spaces around it are fine', await codeMatches(`  ${CODE}\n`, CODE), true);
eq('wrong code', await codeMatches('correct horse battery stapler', CODE), false);
eq('empty', await codeMatches('', CODE), false);
eq('case matters', await codeMatches(CODE.toUpperCase(), CODE), false);

console.log('configuration');
eq('good code', configProblem(CODE), null);
eq('missing code refused', configProblem(undefined) !== null, true);
eq('blank code refused', configProblem('   ') !== null, true);
eq('short code refused', configProblem('x'.repeat(MIN_CODE_LENGTH - 1)) !== null, true);
eq('spaces do not count toward length', configProblem(` ${'x'.repeat(MIN_CODE_LENGTH - 1)} `) !== null, true);
const s1 = newSessionSecret(), s2 = newSessionSecret();
eq('generated session secret is 64 hex characters', /^[0-9a-f]{64}$/.test(s1), true);
eq('two generated secrets differ', s1 !== s2, true);

console.log('cookie');
const token = await makeToken(SECRET, CODE, NOW);
eq('fresh token is valid', await ok(token), true);
eq('carries when it was issued', await readToken(token, SECRET, CODE, NOW + 10), { ok: true, issuedAt: NOW });
eq('valid a day before the year is up', await ok(token, NOW + SESSION_MAX_AGE_S - 86400), true);
eq('expired after a year', await ok(token, NOW + SESSION_MAX_AGE_S), false);
eq('changing the code signs the device out', await ok(token, NOW, 'a completely different code'), false);
eq('changing the session secret signs it out', await ok(token, NOW, CODE, 'another-session-secret-0123456789ab'), false);
const [v, issued, sig] = token.split('.');
eq('moved issue date (to extend it) is refused', await ok(`${v}.${Number(issued) + 1000}.${sig}`), false);
const flipped = sig!.slice(0, -1) + (sig!.endsWith('0') ? '1' : '0');
eq('one changed signature character is refused', await ok(`${v}.${issued}.${flipped}`), false);
eq('token from the future is refused', await ok(await makeToken(SECRET, CODE, NOW + 3600)), false);
eq('garbage is refused', await ok('not-a-token'), false);
eq('empty is refused', await ok(''), false);
eq('unknown version is refused', await ok(`v2.${issued}.${sig}`), false);

if (failures) { console.error(`${failures} failed`); process.exit(1); }
console.log('All session checks passed.');
