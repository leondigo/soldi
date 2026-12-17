# Soldi

**Know where your money goes.** Import your bank's statements, sort every expense into
your own categories, set monthly budgets and watch your net worth: in one app that
runs on your phone, tablet and computer.

- **Free.** It runs on a free Cloudflare account: €0 a month.
- **Private.** It's your own copy with your own database. Nobody else can see your
  data, not even the person who made Soldi.
- **No bank login.** Soldi never connects to your bank. You download a statement
  (a CSV file) from your bank's website and drop it in.

## Install (about 10 minutes, no programming)

**1. Make two free accounts**, if you don't have them yet:
- [GitHub](https://github.com/signup): it keeps your copy of Soldi's code (never your data).
- [Cloudflare](https://dash.cloudflare.com/sign-up): it runs your copy and stores your data.

You don't need to copy anything into GitHub yourself: Cloudflare does it in step 4.

**2. Connect GitHub to Cloudflare (first time only).** In the
[Cloudflare dashboard](https://dash.cloudflare.com) open **Workers & Pages** →
**Create application** → **Import a repository** → **Connect GitHub**. GitHub asks which
repositories Cloudflare may use: choose **All repositories** (your account is still
empty, so there is nothing to pick yet) and confirm. Cloudflare will only touch the Soldi
copy it makes for you. Once you're back on Cloudflare, stop there: don't create anything
on that page. (If you like, narrow the access later to just `soldi`: GitHub →
**Settings** → **Applications** → **Cloudflare Workers & Pages**.)

**3. Press this button:**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/giampoborm/soldi)

**4. Fill in Soldi's setup page:**
- **Git account:** pick your GitHub account. Cloudflare puts your copy of Soldi there.
- **Names:** keep the suggested ones.
- **SETUP_CODE:** this is your password for Soldi. Make one up now: at least 20
  characters (four random words joined by dashes are easy to type and hard to guess),
  not reused from anywhere else. Write it down somewhere safe: you'll type it once on
  each device you use.

Then press **Deploy**.

**5. Wait for the first build: a few minutes.** Cloudflare copies the code, creates your
database and builds the app. Leave the page open until it says it's done.

**6. Find your app's address.** Cloudflare doesn't show it straight away. In the
Cloudflare dashboard open **Workers & Pages** → **soldi**: the address looks like
`soldi.yourname.workers.dev`. Open it, type your setup code, and Soldi shows you the
first steps. If it shows an error, the build isn't finished yet: wait a minute and reload.

**7. Put it on your home screen**, so it opens like an app:
- **iPhone / iPad** (Safari): Share button → **Add to Home Screen**. Type the setup code
  once more the first time you open it from there.
- **Android** (Chrome): ⋮ menu → **Add to Home screen** (or **Install app**).
- **Computer:** bookmark it.

## Getting updates

When a new version of Soldi is out, open **your copy of Soldi on GitHub** → **Actions**
tab → **Update Soldi** → **Run workflow**. A few minutes later your app has the new
version. Your data stays exactly as it was.

## Changing your password

In the Cloudflare dashboard, open your **soldi** Worker → **Settings** → **Variables and
Secrets** → edit **SETUP_CODE**. Every device is signed out and needs the new code.

---

# For developers

Everything below is technical: you don't need it to use Soldi.

The app stores money as integer cents and dates as ISO strings; currency is EUR only.
**Updating, in detail:** the Update Soldi workflow brings in the published tree and
Cloudflare redeploys; new database migrations run on their own. The install's
`wrangler.toml` (which holds its database id) and workflow files are kept; any other
file edited in the copy is replaced by the published one.

## Optional: Telegram bot for cash entries

Needs a terminal and a Telegram bot of your own; skip it unless you're comfortable with
both. Without it, add cash spending by hand in the app.

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put TELEGRAM_ALLOWED_USER_ID
```

Then register the webhook at `/tg/<TELEGRAM_WEBHOOK_SECRET>` (see the
`/register-telegram-webhook` skill). The bot checks its own secret token and your user
id, so it works without the sign-in.

Never put secret values in code, `wrangler.toml` or a committed `.dev.vars`.

## Local development

```bash
npm install
cp .dev.vars.example .dev.vars            # add SETUP_CODE, or DEV_AUTH_BYPASS=1
npm run migrate:local
npm run dev                               # builds the app, then serves it on :8787
```

Open http://localhost:8787. ⚙ → Categories offers a starter set of categories and rules. `DEV_AUTH_BYPASS=1` skips the sign-in **on localhost
only**; never set it on a deployed Worker.

`npm run wrangler -- <args>` runs wrangler with `wrangler.owner.toml` when that
(gitignored) file exists, else `wrangler.toml`: keep a private config there if you
deploy your own copy by hand. `npm run deploy` = build, apply migrations, deploy.

### Signing in with Cloudflare Access instead

Set `AUTH_MODE = "access"` and fill in `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` in
`[vars]`, after adding a self-hosted Access application for the Worker's address. The
Telegram path `/tg/*` then needs an Access **Bypass** policy.

## Architecture

- Cloudflare Workers + Hono + TypeScript; D1 (SQLite) via `migrations/`, applied in order
  and never edited once applied.
- Svelte + Vite app served by the same Worker. Every `/api/*` route checks the sign-in
  (`src/auth.ts`: setup code + signed cookie, or Cloudflare Access); the Telegram
  webhook, the daily cron and `POST /api/login|logout` are the only exceptions.
- Balances are always computed (`opening_balance + SUM(transactions)`), never stored.
- Transfers are two rows sharing a `transfer_group` and never count as spending.
- No LLM, no bank API: categorisation is a rules engine plus a manual inbox, and data
  enters only by CSV and Telegram.

## License

MIT, see [LICENSE](LICENSE). The design typeface is not included; the app falls
back to the next font in its stack.
