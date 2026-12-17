---
paths:
  - src/routes/telegram.ts
  - src/import/**
---

# Telegram Bot

Webhook-based (no polling). The route lives at an **unguessable path segment** and **bypasses Cloudflare Access**.

## Security (both checks required, on every update)
1. Validate the `X-Telegram-Bot-Api-Secret-Token` header equals `TELEGRAM_WEBHOOK_SECRET`.
2. Validate the sender's user id equals `TELEGRAM_ALLOWED_USER_ID`.
- Anyone else: **ignore silently** (200 OK, no reply, no insert). Never leak that the bot exists.

## Entry syntax (strict, fast to type)
```
<amount> <shortcode> [free-text description] [@date]
```
- `12,50 alc drinks with friends` → expense, Alcohol & bars, default account (`cash`), today.
- `4 cafe` → €4.00 café.
- `+80 gift birthday` → income (leading `+`), Gifts category.
- **Date override suffix — a trailing `@…` token, so anything can be logged on the day it actually happened.** Accepted forms:
  `@today` `@yesterday` (`@tdy` `@yd` `@yest` `@oggi` `@ieri`) · `@-3` / `@3d` (days ago) ·
  `@sat` / `@saturday` (the most recent one, at or before today) · `@4.7` `@04.07` `@4/7` ·
  `@4.7.26` `@04.07.2026` · `@2026-07-04` · `@15` (the 15th of this month, or last month if that is still ahead).
- **A day/month with no year always resolves into the past** — `@31.12` typed on 2 January means last December, never next. An explicitly written year is honoured as-is, future included.
- A token that starts with `@` but resolves to nothing is an **error**, never a silent fallback to today. A lone `@` is not a date token, so `coffee @ tempo` stays a description.
- Decimal comma **and** dot both accepted. Default account is `cash` (configurable in settings).
- Shortcodes map to `categories.shortcode` (unique). Resolve, don't hardcode.

## Replies
- Valid → insert (`source='telegram'`) → confirm: `✓ −12,50 € · Alcohol & bars · today · cash`, or `… · Tue 07.07 · cash` when backdated (year appended when it isn't the current one).
- Unknown shortcode → reply with the grouped, compact shortcode list.
- Malformed → reply with a one-line syntax reminder.

## Commands
- `/undo` — delete the last `source='telegram'` transaction; confirm what was deleted.
- `/last` — 5 most recent entries.
- `/cats` — the shortcode list (grouped).
- `/month [YYYY-MM]` — that month (default: current): total spent, top 5 categories, one budget-status line per over-threshold category.
- `/help` (also `/start`, and anything unrecognised) — the syntax reminder, including every date form.

Replies name a backdated date explicitly (`✓ −9,00 € · Alcohol & bars · Tue 07.07 · cash`); an entry for today just says `today`. Parser unit tests: `npm run test:telegram`.
