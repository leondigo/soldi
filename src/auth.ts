// The login check, applied to every /api/* route (DECISIONS § 26). Two modes,
// chosen by the AUTH_MODE var:
//   code   (default) — a setup code typed once per device, then a signed cookie
//                      (src/lib/session.ts). The only secret to set is SETUP_CODE;
//                      the cookie-signing key is generated here into `settings`. POST /api/login and /api/logout are
//                      the only /api paths it lets through.
//   access           — Cloudflare Access in front; the Worker validates the
//                      Cf-Access-Jwt-Assertion header itself.
// Outside this check, in either mode: the Telegram webhook (/tg, its own
// secret-token + allowed-user check) and the Cron scheduled() handler.
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Env } from './types';
import {
  RENEW_AFTER_S,
  SESSION_COOKIE,
  SESSION_MAX_AGE_S,
  configProblem,
  makeToken,
  newSessionSecret,
  readToken,
} from './lib/session';

type AccessJwk = { kid: string; kty: string; alg: string; n: string; e: string };
type AccessPayload = { aud: string | string[]; exp: number; iat: number; iss: string; email?: string };

let keyCache: { keys: AccessJwk[]; fetchedAt: number } | null = null;
const KEY_TTL_MS = 60 * 60 * 1000;

function b64urlToBytes(s: string): Uint8Array {
  const normalized = s.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function b64urlToJson<T>(s: string): T {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s))) as T;
}

function teamHost(teamDomain: string): string {
  return teamDomain.includes('.') ? teamDomain : `${teamDomain}.cloudflareaccess.com`;
}

async function fetchSigningKeys(host: string, forceRefresh: boolean): Promise<AccessJwk[]> {
  const now = Date.now();
  if (!forceRefresh && keyCache && now - keyCache.fetchedAt < KEY_TTL_MS) return keyCache.keys;
  const res = await fetch(`https://${host}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Access certs fetch failed: ${res.status}`);
  const body = (await res.json()) as { keys: AccessJwk[] };
  keyCache = { keys: body.keys, fetchedAt: now };
  return body.keys;
}

async function verifyAccessJwt(token: string, host: string, expectedAud: string): Promise<AccessPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];

  const header = b64urlToJson<{ alg: string; kid: string }>(headerB64);
  if (header.alg !== 'RS256') return null;

  let keys = await fetchSigningKeys(host, false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    // Key rotation: refetch once before giving up
    keys = await fetchSigningKeys(host, true);
    jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) return null;
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    b64urlToBytes(sigB64),
    new TextEncoder().encode(`${headerB64}.${payloadB64}`)
  );
  if (!valid) return null;

  const payload = b64urlToJson<AccessPayload>(payloadB64);
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.exp <= nowSec) return null;
  if (payload.iss !== `https://${host}`) return null;
  const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audList.includes(expectedAud)) return null;
  return payload;
}

async function checkAccess(c: Context<{ Bindings: Env }>): Promise<Response | null> {
  if (!c.env.ACCESS_TEAM_DOMAIN || !c.env.ACCESS_AUD) {
    return c.json({ error: 'Cloudflare Access is not configured (ACCESS_TEAM_DOMAIN / ACCESS_AUD)' }, 401);
  }
  const token = c.req.header('Cf-Access-Jwt-Assertion');
  if (!token) {
    return c.json({ error: 'missing Cf-Access-Jwt-Assertion header' }, 401);
  }
  try {
    const payload = await verifyAccessJwt(token, teamHost(c.env.ACCESS_TEAM_DOMAIN), c.env.ACCESS_AUD);
    if (!payload) return c.json({ error: 'invalid Access token' }, 401);
  } catch {
    return c.json({ error: 'Access token validation failed' }, 401);
  }
  return null;
}

// ── code mode ──────────────────────────────────────────────────────────────

export type AuthMode = 'code' | 'access' | 'invalid';

export function authMode(env: Env): AuthMode {
  const v = (env.AUTH_MODE ?? '').trim();
  if (v === '' || v === 'code') return 'code';
  if (v === 'access') return 'access';
  return 'invalid'; // a typo must not quietly pick a mode
}

/** The only /api paths reachable without a session in code mode. */
const OPEN_PATHS = new Set(['/api/login', '/api/logout']);

const nowS = () => Math.floor(Date.now() / 1000);

// The key that signs the cookie. Nobody types it, so nobody should have to set
// it: the first request generates one and stores it in `settings`. INSERT OR
// IGNORE + re-read means two simultaneous first requests still agree on one.
// It never leaves the Worker: no route returns `settings` rows wholesale, and
// one must never be added.
let cachedSecret: string | null = null;
export async function sessionSecret(db: D1Database): Promise<string> {
  if (cachedSecret) return cachedSecret;
  await db
    .prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('session_secret', ?)")
    .bind(newSessionSecret())
    .run();
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'session_secret'").first<{ value: string }>();
  if (!row?.value) throw new Error('session secret missing');
  cachedSecret = row.value;
  return cachedSecret;
}

/** `setup: true` tells the app to show the "not set up yet" instructions. */
export function setupProblemResponse(c: Context<{ Bindings: Env }>, problem: string): Response {
  return c.json({ error: problem, setup: true }, 500);
}

// HttpOnly: page scripts can't read it. Secure: HTTPS only (browsers treat
// localhost as secure, so wrangler dev works). SameSite=Strict: other sites
// can't make the browser send it. Path=/api: only the API ever needs it.
export function setSessionCookie(c: Context<{ Bindings: Env }>, token: string): void {
  setCookie(c, SESSION_COOKIE, token, {
    path: '/api',
    httpOnly: true,
    secure: true,
    sameSite: 'Strict',
    maxAge: SESSION_MAX_AGE_S,
  });
}

export function clearSessionCookie(c: Context<{ Bindings: Env }>): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/api', httpOnly: true, secure: true, sameSite: 'Strict' });
}

async function checkCode(c: Context<{ Bindings: Env }>): Promise<Response | null> {
  if (OPEN_PATHS.has(c.req.path)) return null;
  const problem = configProblem(c.env.SETUP_CODE);
  if (problem) return setupProblemResponse(c, problem);
  const token = getCookie(c, SESSION_COOKIE);
  const now = nowS();
  const secret = await sessionSecret(c.env.DB);
  const check = token ? await readToken(token, secret, c.env.SETUP_CODE!, now) : { ok: false as const };
  // `signin: true` tells the app to show the sign-in screen instead of an error.
  if (!check.ok) return c.json({ error: 'Sign in to continue.', signin: true }, 401);
  // Renewed on use: a device used at least once a year never has to sign in again.
  if (now - check.issuedAt >= RENEW_AFTER_S) {
    setSessionCookie(c, await makeToken(secret, c.env.SETUP_CODE!, now));
  }
  return null;
}

/** Local dev only: honoured on localhost and nowhere else, so a stray
 *  DEV_AUTH_BYPASS in production can't open the app. */
function devBypass(c: Context<{ Bindings: Env }>): boolean {
  if (c.env.DEV_AUTH_BYPASS !== '1') return false;
  const host = new URL(c.req.url).hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

export const authGate: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  if (devBypass(c)) return next();
  const mode = authMode(c.env);
  if (mode === 'invalid') {
    return c.json({ error: 'AUTH_MODE must be "code" or "access".' }, 500);
  }
  const refused = mode === 'access' ? await checkAccess(c) : await checkCode(c);
  if (refused) return refused;
  return next();
};
