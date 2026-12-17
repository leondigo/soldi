# Security & Secrets

## Secrets — never in code
- The secrets are **Wrangler secrets**, set via `npm run wrangler -- secret put <NAME>` (the Deploy button asks for `SETUP_CODE` at install):
  - `TELEGRAM_BOT_TOKEN`
  - `TELEGRAM_WEBHOOK_SECRET`
  - `TELEGRAM_ALLOWED_USER_ID`
  - `SETUP_CODE` (only with `AUTH_MODE=code`; the cookie key is generated into `settings`, not a secret)
- **Never** put a real secret value in source, in `wrangler.toml`, in comments, or in a committed `.dev.vars`.
- `.dev.vars` (local dev secrets) is git-ignored. Commit only `.dev.vars.example` listing the **names** with empty/placeholder values.
- Access secrets at runtime via the Worker `env` binding (`env.TELEGRAM_BOT_TOKEN`), never a hardcoded literal.
- A PostToolUse hook (`.claude/settings.json` → `.claude/scripts/check-no-secrets.mjs`) blocks writes that hardcode these values. If it blocks you, move the value to a Wrangler secret — do not work around the hook.

## Auth boundaries (recap — see `api-and-auth.md`, `telegram-bot.md`)
- All `/api/*` behind the login check: setup code + signed cookie (`AUTH_MODE=code`, secret `SETUP_CODE`) or Cloudflare Access + Worker-side `Cf-Access-Jwt-Assertion` validation (`AUTH_MODE=access`).
- Telegram webhook: unguessable path + secret-token header + allowed-user check. Outside the login check.
- No open/unauthenticated endpoints, including exports.

## Data
- Single user, single owner. No sharing, no multi-tenancy, no analytics/telemetry to third parties.
- Deliberately **no bank API / PSD2** connections — data enters only via CSV and Telegram. Do not add integrations that phone home.
