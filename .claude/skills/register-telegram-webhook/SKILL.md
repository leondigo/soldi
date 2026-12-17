---
name: register-telegram-webhook
description: Register (or update) the Telegram bot webhook with Telegram's setWebhook API. Use only when the user asks to set up or change the Telegram webhook — it sends the bot token and webhook secret to Telegram.
disable-model-invocation: true
allowed-tools: Bash(curl *) Read
---

# Register Telegram Webhook

Points the Telegram bot at the deployed Worker webhook route. Sends secrets to Telegram's API — explicit user action only.

## Prerequisites
- The Worker is deployed and the webhook route is live at its **unguessable path** (`/tg/<random-segment>` or similar — see `src/routes/telegram.ts`).
- You know the values of `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET`. Ask the user to provide them at call time or read from their local `.dev.vars` if they point you there — never print them back.

## Steps
1. Ask the user for: the deployed base URL and the unguessable webhook path segment.
2. Register the webhook, passing the secret token so Telegram sends `X-Telegram-Bot-Api-Secret-Token`:
   ```bash
   curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
     -d "url=https://<worker-domain>/tg/<unguessable-segment>" \
     -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>"
   ```
3. Verify: `curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/getWebhookInfo"` — check `url` matches and there are no `last_error_message` entries.
4. Send a test message from the allowed account; confirm the bot replies. Non-allowed users must get no reply.
5. Do not echo the token or secret into the transcript or any file.
