// User settings the SPA reads and writes. Mounted at /api/settings, behind the
// login check. Named keys only: `settings` also holds session_secret, which
// must never be returned (src/auth.ts).
//   GET /api/settings            → { time_zone: string | null }  (null: never saved)
//   PUT /api/settings/time-zone  { time_zone }  an IANA zone, e.g. "Europe/Rome"
import { Hono } from 'hono';
import type { Env } from '../types';
import { isTimeZone, setTimeZone } from '../lib/dates';

const app = new Hono<{ Bindings: Env }>();

app.get('/', async (c) => {
  const row = await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'time_zone'").first<{ value: string }>();
  return c.json({ time_zone: row?.value ?? null });
});

app.put('/time-zone', async (c) => {
  const body = await c.req.json<{ time_zone?: unknown }>().catch(() => ({}) as { time_zone?: unknown });
  if (!isTimeZone(body.time_zone)) return c.json({ error: 'Not a time zone this server knows.' }, 400);
  await c.env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES ('time_zone', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  )
    .bind(body.time_zone)
    .run();
  setTimeZone(body.time_zone);
  return c.json({ time_zone: body.time_zone });
});

export default app;
