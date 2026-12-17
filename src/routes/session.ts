// Sign in / sign out (DECISIONS § 26). Mounted at /api:
//   POST /api/login, POST /api/logout — AUTH_MODE=code only (404 under Access,
//     which does its own signing in); the only /api paths the login check lets
//     through without a session (OPEN_PATHS in src/auth.ts).
//   GET /api/session — which mode this install uses; behind the check like any
//     other /api path.
import { Hono } from 'hono';
import type { Env } from '../types';
import { authMode, clearSessionCookie, sessionSecret, setSessionCookie, setupProblemResponse } from '../auth';
import { FAILURE_WINDOW_S, MAX_FAILURES, codeMatches, configProblem, makeToken } from '../lib/session';

const app = new Hono<{ Bindings: Env }>();

function isoSecondsAgo(nowMs: number, seconds: number): string {
  return new Date(nowMs - seconds * 1000).toISOString();
}

app.post('/login', async (c) => {
  if (authMode(c.env) !== 'code') return c.json({ error: 'not found' }, 404);
  const problem = configProblem(c.env.SETUP_CODE);
  if (problem) return setupProblemResponse(c, problem);

  // Throttle BEFORE looking at the code: during a lockout even the right code is
  // refused, otherwise the lockout would still answer "yes" to a lucky guess.
  //
  // Every attempt is written down FIRST and counted in the same batch (one D1
  // transaction; D1 runs them one at a time). So attempts sent all at once each
  // see the ones before them, and no more than MAX_FAILURES wrong codes are ever
  // judged per window. Counting first and writing after let a burst slip past
  // the cap (TODO 11.3 review). The row stays only if the code turns out wrong;
  // a right code, or an attempt refused by the lockout, removes its own row.
  const nowMs = Date.now();
  const db = c.env.DB;
  const [inserted, counted] = await db.batch([
    db.prepare('INSERT INTO login_failures (at) VALUES (?) RETURNING rowid AS id').bind(new Date(nowMs).toISOString()),
    db.prepare('SELECT COUNT(*) AS n FROM login_failures WHERE at > ?').bind(isoSecondsAgo(nowMs, FAILURE_WINDOW_S)),
    db.prepare('DELETE FROM login_failures WHERE at < ?').bind(isoSecondsAgo(nowMs, 24 * 60 * 60)),
  ]);
  const attemptId = (inserted!.results[0] as { id: number }).id;
  const forgetAttempt = () => db.prepare('DELETE FROM login_failures WHERE rowid = ?').bind(attemptId).run();

  // The count includes this attempt, hence ">".
  if ((counted!.results[0] as { n: number }).n > MAX_FAILURES) {
    await forgetAttempt();
    return c.json({ error: 'Too many wrong codes. Wait 15 minutes, then try again.' }, 429);
  }

  const body = await c.req.json<{ code?: unknown }>().catch(() => ({}) as { code?: unknown });
  const typed = typeof body.code === 'string' ? body.code : '';

  if (!(await codeMatches(typed, c.env.SETUP_CODE!))) {
    return c.json({ error: 'That code is not right.' }, 401); // its row stays: a counted failure
  }

  await forgetAttempt();
  setSessionCookie(c, await makeToken(await sessionSecret(db), c.env.SETUP_CODE!, Math.floor(nowMs / 1000)));
  return c.json({ ok: true });
});

// Behind the login check like any other /api path: answers only when signed in.
// The This device screen uses it to pick the right sign-out.
app.get('/session', (c) => c.json({ mode: authMode(c.env) }));

app.post('/logout', (c) => {
  if (authMode(c.env) !== 'code') return c.json({ error: 'not found' }, 404);
  clearSessionCookie(c);
  return c.json({ ok: true });
});

export default app;
