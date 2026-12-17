// The app's calendar follows the time zone saved on the server, so the browser
// and the Worker agree on which day it is (src/lib/dates.ts). The first visit
// saves this device's zone; after that, ⚙ → This device changes it.
import { api } from './api';
import { setTimeZone } from '../../../src/lib/dates';

/** This device's IANA zone, e.g. "Europe/Rome". */
export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Loads (or, on the very first visit, saves) the zone. Never throws: on a
 *  failure (signed out, offline) the calendar keeps its default. */
export async function initTimeZone(): Promise<void> {
  try {
    let { time_zone } = await api.settings.get();
    if (!time_zone) time_zone = (await api.settings.setTimeZone(deviceTimeZone())).time_zone;
    setTimeZone(time_zone);
  } catch {
    // keep the default; the sign-in screen or the page's own error explains why
  }
}
