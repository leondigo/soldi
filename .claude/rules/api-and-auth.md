---
paths:
  - src/**
---

# API & Auth (Hono on Workers)

## Structure
- One Hono sub-app per resource in `src/routes/` (transactions, accounts, categories, import, budgets, networth, reports, export, telegram). Mount them all in `src/index.ts`.
- Return JSON. Use proper status codes (400 bad input, 401 unauth, 404 missing, 409 conflict/dupe).
- The Worker also serves the built Svelte SPA as static assets (Workers Static Assets, configured in `wrangler.toml`). API routes live under `/api/*`; everything else falls through to the SPA.

## Auth — the rule that must not be broken
- **Every `/api/*` route is behind the login check** — `authGate` in `src/auth.ts`, one middleware on all API routes. `AUTH_MODE` picks how:
  - `code` (default, for self-hosters): the `SETUP_CODE` secret typed once per device → signed cookie (`src/lib/session.ts`, HMAC with a key the Worker generates into `settings.session_secret` on first use — never expose `settings` wholesale; a year, renewed on use; changing the code signs out every device). Wrong codes are throttled globally via `login_failures`. A missing or short code refuses every request with `setup: true`, and the app shows setup instructions.
  - `access` (the owner's): Cloudflare Access in front; the Worker independently validates `Cf-Access-Jwt-Assertion` (signature against the Access keys, `aud`, `iss`, expiry).
  - Any other value refuses every request — a typo must never pick a mode.
- **Three deliberate exceptions, and only three:**
  1. `POST /api/login` and `POST /api/logout` (code mode only; 404 under Access).
  2. The **Telegram webhook** route — see `telegram-bot.md`. Protected by an unguessable path segment + `X-Telegram-Bot-Api-Secret-Token` validation + allowed user id.
  3. The **Cron `scheduled()` handler** — invoked by Cloudflare, not over HTTP.
- `DEV_AUTH_BYPASS=1` (local `.dev.vars` only) is honoured on localhost and nowhere else. Never list it in `.dev.vars.example`.
- The `/api/export` and `/api/export.csv` endpoints are auth-protected like everything else. No "convenience" open endpoints.

## Handlers
- Validate and parse input at the route boundary; convert money to cents and dates to ISO there.
- Keep handlers thin: parse → call a query/engine → shape response. Business logic (rules engine, recurring engine, dedupe) lives in its own module.
