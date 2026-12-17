// Loads the user's time zone (settings.time_zone) into src/lib/dates.ts, so
// todayIso()/currentMonth() follow the user's calendar. Called by the /api
// middleware, the cron and the Telegram webhook — every entry point that asks
// "which day is it?". One small query; no row means the default zone.
import { setTimeZone } from './dates';

export async function loadTimeZone(db: D1Database): Promise<void> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'time_zone'").first<{ value: string }>();
  setTimeZone(row?.value);
}
