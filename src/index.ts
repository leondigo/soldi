import { Hono } from 'hono';
import type { Env } from './types';
import { authGate } from './auth';
import accounts from './routes/accounts';
import categories from './routes/categories';
import transactions from './routes/transactions';
import reports from './routes/reports';
import budgets from './routes/budgets';
import recurring from './routes/recurring';
import networth from './routes/networth';
import advances from './routes/advances';
import { runRecurringEngine } from './recurring/engine';
import { todayIso } from './lib/dates';
import { loadTimeZone } from './lib/timezone';
import importRoutes from './routes/import';
import rules from './routes/rules';
import telegram from './routes/telegram';
import session from './routes/session';
import settings from './routes/settings';

const app = new Hono<{ Bindings: Env }>();

// Every /api/* route is behind the login check (src/auth.ts: a setup code, or
// Cloudflare Access when AUTH_MODE=access). The only exceptions in the whole
// app: POST /api/login + /api/logout (code mode), the Telegram webhook (own
// secret-token + path auth, mounted below at /tg/*, outside /api/*) and the
// Cron scheduled() handler below.
app.use('/api/*', authGate);
// After the check: "today" follows the user's saved time zone (src/lib/timezone.ts).
app.use('/api/*', async (c, next) => {
  await loadTimeZone(c.env.DB);
  await next();
});

app.route('/api', session);
app.route('/api/accounts', accounts);
app.route('/api/categories', categories);
app.route('/api/transactions', transactions);
app.route('/api/reports', reports);
app.route('/api/budgets', budgets);
app.route('/api/recurring', recurring);
app.route('/api/networth', networth);
app.route('/api/advances', advances);
app.route('/api/import', importRoutes);
app.route('/api/rules', rules);
app.route('/api/settings', settings);

// Unguessable path segment (the actual secret is TELEGRAM_WEBHOOK_SECRET,
// checked per-request inside the route — see src/routes/telegram.ts).
app.route('/tg', telegram);

app.notFound((c) => c.json({ error: 'not found' }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'internal error' }, 500);
});

// Requests outside /api/* and /tg/* never reach this Worker: wrangler.toml
// routes them to static assets with SPA fallback (run_worker_first).

export default {
  fetch: app.fetch,

  // Daily cron: materialize due recurring items (idempotent — safe to re-run).
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      loadTimeZone(env.DB)
        .then(() => runRecurringEngine(env.DB, todayIso()))
        .then((r) =>
        console.log(`recurring engine: posted ${r.posted}, skipped ${r.skipped}`)
      )
    );
  },
};
