/**
 * End-to-end check of the setup-code login (AUTH_MODE=code, TODO 11.3) against a
 * running `wrangler dev` in code mode:
 *
 *   - no cookie → refused with `signin: true`; a wrong code → refused;
 *   - the right code → a cookie with every protection flag, and the cookie works;
 *   - a cookie with one character changed is refused;
 *   - only wrong codes are remembered (a right code leaves no row behind);
 *   - 30 wrong codes sent AT ONCE: exactly 10 are judged, the rest refused by
 *     the lockout (the cap held under a burst; it used to let some through);
 *   - during the lockout even the right code is refused, and refused attempts
 *     don't extend the lockout.
 *
 * The owner's own .dev.vars runs Access mode with the dev bypass, so this needs
 * its own server. Run, in another shell:
 *   npx wrangler -c wrangler.owner.toml dev --port 8790 --var AUTH_MODE:code --var DEV_AUTH_BYPASS:0 --var SETUP_CODE:local-test-code-not-real-1234
 * then:
 *   npm run verify:login
 *
 * Uses the LOCAL database only: it empties `login_failures` before and after.
 */
import { execFileSync } from 'node:child_process';

const BASE = process.env.SOLDI_URL ?? 'http://127.0.0.1:8790';
const CODE = process.env.SOLDI_TEST_CODE ?? 'local-test-code-not-real-1234';

let failures = 0;
function eq(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? '  ok ' : '  FAIL'} ${label}${ok ? '' : ` — got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`}`);
}

function sql(command: string): any[] {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--json', '--command', `"${command}"`], {
    stdio: 'pipe',
    shell: process.platform === 'win32',
  }).toString();
  return JSON.parse(out)[0]?.results ?? [];
}
const failureRows = () => Number(sql('SELECT COUNT(*) AS n FROM login_failures')[0]?.n);
const clearFailures = () => sql('DELETE FROM login_failures');

const send = (code: string) =>
  fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  });
// A connection reset means the request never reached the Worker: Node reuses an
// idle connection the dev server has already closed while the test waited on
// wrangler. Sending it again is safe and does not skew any count.
const login = (code: string) => send(code).catch(() => send(code));

async function main(): Promise<void> {
  const probe = await login('').catch(() => null);
  if (!probe || probe.status === 404 || probe.status === 500) {
    console.error(`No code-mode server at ${BASE}. Start one (see the top of this file).`);
    process.exit(1);
  }
  clearFailures();

  console.log('signing in');
  let r = await fetch(`${BASE}/api/accounts`);
  eq('no cookie is refused', [r.status, ((await r.json()) as any).signin], [401, true]);
  r = await login('not-the-code-at-all-123');
  eq('wrong code is refused', r.status, 401);
  r = await login(CODE);
  eq('right code signs in', r.status, 200);
  const setCookie = r.headers.get('set-cookie') ?? '';
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/api', 'Max-Age=31536000']) {
    eq(`cookie has ${flag}`, setCookie.includes(flag), true);
  }
  const cookie = setCookie.split(';')[0]!;
  r = await fetch(`${BASE}/api/accounts`, { headers: { cookie } });
  eq('the cookie opens the data', r.status, 200);
  const tampered = cookie.slice(0, -1) + (cookie.endsWith('0') ? '1' : '0');
  r = await fetch(`${BASE}/api/accounts`, { headers: { cookie: tampered } });
  eq('a changed cookie is refused', r.status, 401);
  eq('only the wrong code was remembered', failureRows(), 1);

  console.log('guesses sent all at once');
  clearFailures();
  // 0 = no answer even after the retry; counted so the test says so instead of crashing.
  const statuses = await Promise.all(
    Array.from({ length: 30 }, (_, i) => login(`wrong-guess-${i}`).then((x) => x.status, () => 0))
  );
  eq('no connection dropped', statuses.filter((s) => s === 0).length, 0);
  eq('exactly 10 judged', statuses.filter((s) => s === 401).length, 10);
  eq('the other 20 refused by the lockout', statuses.filter((s) => s === 429).length, 20);
  eq('10 failures remembered', failureRows(), 10);
  r = await login(CODE);
  eq('right code refused during the lockout', r.status, 429);
  eq('refused attempts are not remembered', failureRows(), 10);

  clearFailures();
  console.log(failures ? `${failures} login check(s) FAILED.` : 'All login checks passed.');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
