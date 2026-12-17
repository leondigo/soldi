# Soldi — Personal Finance Monitor

Single-user, €0/month personal finance web app on Cloudflare: all income and expenses
under a custom taxonomy, bank CSV import, cash entries via a Telegram bot, monthly
budgets, net worth with recurring items.

- **Owner's private notes** (gitignored, present only on the owner's machine):
  `docs/TODO.md` is the backlog: debate each item with the owner (is it real, is it worth
  it, smallest fix) before writing code. `docs/DECISIONS.md` is the design log, phase by
  phase; read the phase a rule cites ("DECISIONS § N") before redesigning a screen or
  changing the data model. In a public clone these files don't exist: the rules below
  stand on their own, and the references are just provenance.
- This file is the operative rules only. Area rules load from `.claude/rules/` per path.

## Stack
Cloudflare Workers + Hono + TypeScript · D1 (SQLite), `migrations/` applied in order ·
Svelte + Vite SPA served by the **same Worker** · one login check on every API route
(`src/auth.ts`, `AUTH_MODE`: `code` = setup code + signed cookie, the default; `access` =
Cloudflare Access + Worker-side JWT check, the owner's) — Telegram webhook, Cron and
`POST /api/login|logout` are the only exceptions · Cron Trigger for the daily recurring engine · Wrangler.

**Two configs.** `wrangler.toml` (committed) is the template the Deploy to Cloudflare button
fills in: placeholder database id, `AUTH_MODE=code`. The owner's real config is
`wrangler.owner.toml` (gitignored); `scripts/wrangler.mjs` (behind every npm script and
`npm run wrangler --`) picks it when present. Bare `npx wrangler` reads the template and hits
another local database. Friends update via `.github/workflows/update-soldi.yml`, which keeps
their `wrangler.toml` and workflow files: a config change in `wrangler.toml` does NOT reach
existing installs.

## Commands
```bash
npm run dev            # wrangler dev (Worker + local D1)
npm run check          # TypeScript
npm test               # CSV import (N26 + generic adapter) + period arithmetic + sign-in tokens
npm run verify:offsets # / verify:edit / verify:profiles — against a running dev server
npm run verify:login   # sign-in + wrong-code limit — needs a code-mode dev server (command in the file)
npm run deploy         # build + migrate --remote + deploy (see the /deploy skill)
npm run wrangler -- <args>   # ALWAYS this, never bare `npx wrangler`: picks wrangler.owner.toml
npm run wrangler -- d1 migrations create DB <name>
npm run migrate:local  # migrate:remote only when deploying
npx tsx scripts/check-rehash-coverage.ts ...   # owner-only, not published; ALWAYS before any hash repair
```

## Before saying a change is done
1. `npm run check` and `npm test` pass.
2. If you touched transactions, offsets, splits or import profiles: run the matching
   `verify:*` script against `npm run dev`. Login or `src/auth.ts`: `verify:login`.
3. UI change: look at it in the browser, desktop and phone width (≤640px).
4. **One codebase, every install.** The owner's app differs only in config and data, so a change
   must hold for friends too: works in **both** `AUTH_MODE`s (the owner only ever sees `access`;
   prove `code` with `verify:login`), works on an **empty database** (fresh migrate, no seed rows),
   and needs **no new `wrangler.toml` setting** (it never reaches existing installs).

## Conventions
- **Money:** integer cents, negative = expense. Never floats. Format only at the edge via `lib/money.ts`.
- **Dates:** ISO `YYYY-MM-DD`, months `YYYY-MM`, via `lib/dates.ts`. "Today" follows
  `settings.time_zone`: any new Worker entry point calls `loadTimeZone()` before `todayIso()`.
- **DB:** raw D1 prepared statements with `.bind()`, no ORM. Filter `archived = 0` unless showing archived rows.
- **Balances are computed** (`opening_balance + SUM(transactions)`), never stored.
- **No LLM anywhere in the app.** Categorization = deterministic rules engine + manual inbox.
- **Routes:** one Hono sub-app per resource, mounted in `index.ts`.
- **Frontend is intentionally loose** — the owner designs it. API calls in one client module, no heavy state libraries.
- **Icons:** only widely-shipped glyphs (`✂ ↩ ↺ ⊘ ◉ ✎ ✕`). Windows has no font for `⑂`/`⑃`; never a combining mark as an icon.
- **Screenshots** cost `w×h/750` tokens and stay in context: clip to the card, ~900px viewport, overwrite one filename.
- **Simplicity over cleverness** — maintained by one person with AI help.

## Known Gotchas — the data
- **`spending` view is the one definition of what counts** (migration 0010). Budget/report/forecast/telegram totals select `FROM spending`; ledger queries (list, balances, dedupe) use `transactions`. Sign classification uses `gross_amount`, not `amount`. `forecast/engine.ts accountStats` is a deliberate ledger exception.
- **Transfers ≠ spending.** Cash withdrawals are a transfer to the `cash` account; real cash spending arrives via Telegram.
- **Sibling rows, no sub-tables:** `transfer_group`, `split_group`, `offsets_id`. Split parts sum exactly to the whole and share its sign; splitting reuses the original row as part 1 so `import_hash`/`recurring_id` survive.
- **An offset is booked to its target's date and category** — a June refund changes April. Deliberate.
- **Repayment across several rows = a split, one offset part per target** (`src/lib/offsets.ts`). Such a split is a unit: unlink merges it all back; undo-split and per-part delete are refused. DECISIONS § 23.
- **Advances are a category flag (`is_advance`), not an account**; outstanding advances stay visible as a Net worth asset. `transactions.debt` is just a label on advance rows.
- **`excluded = 1` rows still count in balances**, but drop out of all spending/income/budget math.
- **Archiving hides an account, never rewrites history.** `POST /accounts/:id/archive` zeroes the balance first; `PATCH archived=1` is refused. Don't add `archived = 0` to history or balance-total queries.
- **Ledger date = value date (day you spent).** The bank's clearing date is in `booking_date`, audit-only — no query may read it. DECISIONS § 14.
- **CSV dedupe keys on the verbatim CSV line**, never on parsed fields (migration 0014). Details and repair rules: `.claude/rules/csv-import.md`.
- **Import profile = dialect (frozen once it has rows) + mapping (editable forever)**; `PATCH /profiles/:id` enforces it. DECISIONS § 18.
- **Rules never overwrite manual categories** and are kind-gated (only match their category's sign).
- **Recurring engine must be idempotent** on `recurring_id` + date. `source='recurring'` rows refuse a date change.
- **Interest is configured on the account** (`interest_rate/_compound/_day`), not by a recurring row; interest on a negative balance is left uncategorized on purpose. DECISIONS § 12.
- **"Fixed" is what recurring items claim**, via `untaggedFloorByMonth`; `fixed + variable == expenses`, always.
- **"Usual" = median, "avg" = mean, never swapped.** Every "vs usual" comes from `src/forecast/usual.ts`; planning numbers stay means. Never compute a usual in a component.
- **Baselines never average months before the ledger started** (`ledgerStartMonth()`). DECISIONS § 16.
- **Editing date/account moves siblings along** (all split parts, both transfer legs). `npm run verify:edit`.
- **`kindProblem`** (transactions route) is the one category-kind-vs-sign check.
- **Recurring suggestion dismissals** are wiped by the manual `POST /api/recurring/run`, never by the cron.

## Known Gotchas — migrations & seeds
- `migrations/` is **DDL only**, never edited once applied. The owner's seed migrations (0002–0005, 0007) are gitignored and not part of the published project.
- The chain must **build an empty database from zero**: structural inserts resolve their group with `COALESCE(<by name>, MIN(id))`. Test chain changes on a throwaway `database_id`, never on `soldi`. DECISIONS § 17.
- `npm run seed:starter` must stay safe on a live DB: every INSERT guarded by `NOT EXISTS`.

## Known Gotchas — UI
- **The look is the `menefreghista` skill** (`.claude/skills/menefreghista/`). Change values in `app.css`, never the copied system file. Fonts are licensed for the owner's personal use only. DECISIONS § 19.
- **Rejected designs — don't bring them back:** projected month-end grid on Net worth (§ 12), current-month projection card on Analysis (§ 13), per-row meter on Budget (§ 10), a second y-axis, scrolling tab rows on the phone (§ 21).
- **Chart axes come from `web/src/lib/chart.ts`** (`barScale`, `lineScale`). Run the dataviz palette validator on any new categorical palette; colours are `--cat-*` in `web/src/app.css`.
- **Phone breakpoint lives in two places that must agree:** `@media (max-width: 640px)` and `viewport.narrow` in `web/src/lib/viewport.svelte.ts`. Tables restack via `table.data.stack`, never a second markup tree. DECISIONS § 20. One exception: the **Transactions rows** (rows only) also stack up to 900px for upright tablets — `viewport.compact` plus the 900px queries in `Transactions.svelte` must agree.
- **Nav model is `web/src/lib/navmodel.ts`** — add sections there, never in a component. Open-state CSS rules must sit after, and at the specificity of, the closed rule they override. DECISIONS § 21.
- **Analysis payee table sorts in SQL** (`sort` is whitelisted in `src/routes/reports.ts`).
- **Transactions page mutations call `loadRows(true)`**; bare `loadRows()` is for filter changes.
- **Don't `npm run build` while `wrangler dev` runs** — use `npx vite build web --emptyOutDir=false`.

## Secrets & auth
Wrangler secrets only (`TELEGRAM_*`), never in code or `wrangler.toml`; a PostToolUse hook
blocks hardcoded ones. Telegram webhook: secret-token header AND allowed user id. See
`.claude/rules/security-secrets.md`.
