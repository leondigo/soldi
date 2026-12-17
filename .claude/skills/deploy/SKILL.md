---
name: deploy
description: Build and deploy Soldi to Cloudflare (production). Use only when the user explicitly asks to deploy or ship — this pushes live and applies remote DB migrations.
disable-model-invocation: true
allowed-tools: Bash(npm run build) Bash(npm run wrangler *) Bash(npm run deploy) Read
---

# Deploy to Cloudflare

Ships the owner's Worker (API + SPA) live and applies remote migrations. Side-effecting and hard to reverse — only run when the user explicitly asks.

Every wrangler call goes through `npm run wrangler --` or an npm script: they use `wrangler.owner.toml`. Bare `npx wrangler deploy` reads the committed template (placeholder database, code login) — never use it here. The first output line must say `[soldi] using wrangler.owner.toml`.

## Steps
1. Confirm the user wants a **production** deploy. Show what changed since the last deploy if known.
2. Ensure secrets exist (they persist across deploys — set once):
   `npm run wrangler -- secret list` should show `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_ALLOWED_USER_ID`. If missing, stop and have the user `npm run wrangler -- secret put` them.
3. Show the pending remote migrations: `npm run wrangler -- d1 migrations list DB --remote`. Review them with the user.
4. `npm run deploy`: builds the SPA into `dist/`, applies those migrations, deploys.
5. Verify: hit the deployed URL (behind Cloudflare Access), and confirm the Cron Trigger and Telegram webhook are still registered.
6. If the Telegram webhook URL or secret changed, re-run the `/register-telegram-webhook` skill.
7. Friends' installs don't change on deploy: they get the code pushed to GitHub when they run Actions → "Update Soldi".

## Never
- Never apply `--remote` migrations without showing the user the pending list first.
- Never hardcode secrets to "make deploy work" — set them as Wrangler secrets.
