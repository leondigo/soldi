// Telegram bot webhook. Bypasses Cloudflare Access entirely — protected instead by
// an unguessable path segment plus the X-Telegram-Bot-Api-Secret-Token header, and
// by only ever acting for TELEGRAM_ALLOWED_USER_ID. Anyone/anything else: silent 200.
import { Hono } from 'hono';
import type { Env } from '../types';
import { formatCents } from '../lib/money';
import { todayIso } from '../lib/dates';
import { loadTimeZone } from '../lib/timezone';
import { parseTelegramMessage } from '../telegram/parse';

const telegram = new Hono<{ Bindings: Env }>();

type TelegramUpdate = {
  message?: {
    text?: string;
    from?: { id?: number };
    chat?: { id?: number };
  };
};

type CategoryRow = { id: number; name: string; shortcode: string; group_name: string };

async function sendMessage(env: Env, chatId: number, text: string): Promise<void> {
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
}

function formatDMY(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${d}.${m}`;
}

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** How a saved entry's date is echoed back. Today stays terse; a backdated row says so. */
function formatEntryDate(iso: string, today: string): string {
  if (iso === today) return 'today';
  const dow = WEEKDAY_NAMES[new Date(`${iso}T00:00:00Z`).getUTCDay()];
  const withYear = iso.slice(0, 4) === today.slice(0, 4) ? formatDMY(iso) : `${formatDMY(iso)}.${iso.slice(0, 4)}`;
  return `${dow} ${withYear}`;
}

async function defaultAccount(db: D1Database): Promise<{ id: number; name: string } | null> {
  const setting = await db.prepare("SELECT value FROM settings WHERE key = 'telegram_default_account_id'").first<{ value: string }>();
  if (setting) {
    const account = await db
      .prepare('SELECT id, name FROM accounts WHERE id = ? AND archived = 0')
      .bind(Number(setting.value))
      .first<{ id: number; name: string }>();
    if (account) return account;
  }
  return db
    .prepare("SELECT id, name FROM accounts WHERE type = 'cash' AND archived = 0 ORDER BY id LIMIT 1")
    .first<{ id: number; name: string }>();
}

async function loadCategories(db: D1Database): Promise<CategoryRow[]> {
  const { results } = await db
    .prepare(
      `SELECT c.id, c.name, c.shortcode, g.name AS group_name
       FROM categories c JOIN category_groups g ON g.id = c.group_id
       WHERE c.archived = 0 AND c.shortcode IS NOT NULL
       ORDER BY g.sort_order, c.sort_order`
    )
    .all<CategoryRow>();
  return results;
}

function shortcodeListText(categories: CategoryRow[]): string {
  const byGroup = new Map<string, string[]>();
  for (const cat of categories) {
    const list = byGroup.get(cat.group_name) ?? [];
    list.push(cat.shortcode);
    byGroup.set(cat.group_name, list);
  }
  return [...byGroup.entries()].map(([group, codes]) => `${group}: ${codes.join(', ')}`).join('\n');
}

const USAGE = [
  'usage: <amount> <shortcode> [text] [@date]',
  '',
  '  12,50 cafe coffee with anna     spend, today',
  '  +80 tips friday shift           income (leading +)',
  '  9 alc beers @yesterday          backdated',
  '',
  'dates: @today @yesterday @-3 (3 days ago) @sat (last Saturday)',
  '       @4.7 @04.07.2026 @2026-07-04 @15 (the 15th)',
  'a bare day/month with no year always means the most recent past one.',
  '',
  'commands: /cats /last /undo /month /help',
].join('\n');

telegram.post('/:secret', async (c) => {
  const env = c.env;
  if (!env.TELEGRAM_WEBHOOK_SECRET || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_ALLOWED_USER_ID) {
    return c.body(null, 200); // not configured — ignore silently, never leak that the bot exists
  }
  if (c.req.param('secret') !== env.TELEGRAM_WEBHOOK_SECRET) return c.body(null, 200);
  if (c.req.header('X-Telegram-Bot-Api-Secret-Token') !== env.TELEGRAM_WEBHOOK_SECRET) return c.body(null, 200);

  const update = await c.req.json<TelegramUpdate>().catch(() => null);
  const message = update?.message;
  const fromId = message?.from?.id;
  const chatId = message?.chat?.id;
  const text = message?.text;
  if (!fromId || !chatId || !text) return c.body(null, 200);
  if (String(fromId) !== env.TELEGRAM_ALLOWED_USER_ID) return c.body(null, 200); // ignore silently

  const db = env.DB;
  await loadTimeZone(db);
  const today = todayIso();
  const result = parseTelegramMessage(text, today);

  if (result.kind === 'error') {
    await sendMessage(env, chatId, USAGE);
    return c.body(null, 200);
  }

  if (result.kind === 'command') {
    switch (result.name) {
      case 'cats': {
        const categories = await loadCategories(db);
        await sendMessage(env, chatId, shortcodeListText(categories));
        break;
      }
      case 'last': {
        const { results } = await db
          .prepare(
            `SELECT t.date, t.amount, t.payee, t.notes, c.name AS category_name
             FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
             WHERE t.source = 'telegram' ORDER BY t.id DESC LIMIT 5`
          )
          .all<{ date: string; amount: number; payee: string | null; notes: string | null; category_name: string | null }>();
        if (results.length === 0) {
          await sendMessage(env, chatId, 'no telegram entries yet');
        } else {
          const lines = results.map(
            (r) => `${formatDMY(r.date)} · ${formatCents(r.amount)} · ${r.category_name ?? '—'}${r.notes ? ' · ' + r.notes : ''}`
          );
          await sendMessage(env, chatId, lines.join('\n'));
        }
        break;
      }
      case 'undo': {
        const last = await db
          .prepare(`SELECT id, date, amount, notes FROM transactions WHERE source = 'telegram' ORDER BY id DESC LIMIT 1`)
          .first<{ id: number; date: string; amount: number; notes: string | null }>();
        if (!last) {
          await sendMessage(env, chatId, 'nothing to undo');
        } else {
          // Release anything offsetting it first: offsets_id is an enforced foreign key.
          await db.batch([
            db.prepare('UPDATE transactions SET offsets_id = NULL WHERE offsets_id = ?').bind(last.id),
            db.prepare('DELETE FROM transactions WHERE id = ?').bind(last.id),
          ]);
          await sendMessage(env, chatId, `deleted: ${formatCents(last.amount)} · ${formatDMY(last.date)}${last.notes ? ' · ' + last.notes : ''}`);
        }
        break;
      }
      case 'month': {
        // `/month` = this month; `/month 2026-07` = any past month
        const month = /^\d{4}-\d{2}$/.test(result.args[0] ?? '') ? result.args[0]! : today.slice(0, 7);
        const [totals, top, overBudget] = await Promise.all([
          db
            .prepare(
              `SELECT COALESCE(SUM(CASE WHEN gross_amount < 0 THEN -amount ELSE 0 END), 0) AS spent
               FROM spending WHERE substr(date, 1, 7) = ?`
            )
            .bind(month)
            .first<{ spent: number }>(),
          db
            .prepare(
              `SELECT c.name AS category_name, SUM(-t.amount) AS spent
               FROM spending t JOIN categories c ON c.id = t.category_id
               WHERE substr(t.date, 1, 7) = ? AND t.gross_amount < 0
               GROUP BY c.id ORDER BY spent DESC LIMIT 5`
            )
            .bind(month)
            .all<{ category_name: string; spent: number }>(),
          db
            .prepare(
              // Effective manual target, as on the Budget page: this month's override,
              // else the general default (annual spread over 12). Reading `budgets`
              // alone saw only overrides, so the warning almost never fired.
              `SELECT * FROM (
                 SELECT c.name AS category_name,
                        COALESCE(b.amount, CASE WHEN d.period = 'annual'
                                                THEN CAST(ROUND(d.amount / 12.0) AS INTEGER)
                                                ELSE d.amount END) AS budget,
                        (SELECT COALESCE(SUM(-t.amount), 0) FROM spending t
                         WHERE t.category_id = c.id AND substr(t.date, 1, 7) = ?
                           AND t.gross_amount < 0) AS spent
                 FROM categories c
                 LEFT JOIN budgets b ON b.category_id = c.id AND b.month = ?
                 LEFT JOIN budget_defaults d ON d.category_id = c.id
                 WHERE b.id IS NOT NULL OR d.id IS NOT NULL
               ) WHERE budget > 0 AND spent >= budget`
            )
            .bind(month, month)
            .all<{ category_name: string; budget: number; spent: number }>(),
        ]);
        const lines = [`${month}: spent ${formatCents(-(totals?.spent ?? 0))}`];
        for (const row of top.results) lines.push(`  ${row.category_name}: ${formatCents(-row.spent)}`);
        for (const row of overBudget.results) {
          lines.push(`⚠ ${row.category_name} over budget: ${formatCents(-row.spent)} / ${formatCents(-row.budget)}`);
        }
        await sendMessage(env, chatId, lines.join('\n'));
        break;
      }
      case 'help':
      case 'start':
      default:
        await sendMessage(env, chatId, USAGE);
    }
    return c.body(null, 200);
  }

  // result.kind === 'entry'
  const category = await db
    .prepare('SELECT id, name FROM categories WHERE shortcode = ? AND archived = 0')
    .bind(result.shortcode)
    .first<{ id: number; name: string }>();
  if (!category) {
    const categories = await loadCategories(db);
    await sendMessage(env, chatId, `unknown shortcode "${result.shortcode}"\n${shortcodeListText(categories)}`);
    return c.body(null, 200);
  }

  const account = await defaultAccount(db);
  if (!account) {
    await sendMessage(env, chatId, 'no default account configured (need a Cash account)');
    return c.body(null, 200);
  }

  await db
    .prepare(
      `INSERT INTO transactions (account_id, date, amount, notes, category_id, source)
       VALUES (?, ?, ?, ?, ?, 'telegram')`
    )
    .bind(account.id, result.date, result.amountCents, result.description, category.id)
    .run();

  await sendMessage(
    env,
    chatId,
    `✓ ${formatCents(result.amountCents)} · ${category.name} · ${formatEntryDate(result.date, today)} · ${account.name}`
  );
  return c.body(null, 200);
});

export default telegram;
