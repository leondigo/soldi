import { Hono } from 'hono';
import type { Env } from '../types';
import { classify, loadRules, patternMatches } from '../rules/engine';

const rules = new Hono<{ Bindings: Env }>();

function isValidRegex(p: string): boolean {
  try {
    new RegExp(p, 'i');
    return true;
  } catch {
    return false;
  }
}

// GET /api/rules — all rules with their category name + hit_count, in match order.
rules.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT r.id, r.pattern, r.is_regex, r.category_id, cat.name AS category_name,
            r.payee_rename, r.priority, r.hit_count, r.active
     FROM category_rules r
     JOIN categories cat ON cat.id = r.category_id
     ORDER BY r.priority DESC, LENGTH(r.pattern) DESC, r.id`
  ).all();
  return c.json({ rules: results });
});

// POST /api/rules — create { pattern, category_id, is_regex?, payee_rename?, priority? }
rules.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.pattern !== 'string' || body.pattern.trim() === '') {
    return c.json({ error: 'pattern is required' }, 400);
  }
  if (!Number.isInteger(body.category_id)) return c.json({ error: 'category_id is required' }, 400);
  const isRegex = body.is_regex === 1 || body.is_regex === true ? 1 : 0;
  if (isRegex && !isValidRegex(body.pattern)) return c.json({ error: 'invalid regex pattern' }, 400);

  const cat = await c.env.DB.prepare('SELECT id FROM categories WHERE id = ?').bind(body.category_id).first();
  if (!cat) return c.json({ error: 'category not found' }, 404);

  const payee = typeof body.payee_rename === 'string' && body.payee_rename.trim() !== '' ? body.payee_rename.trim() : null;
  const priority = Number.isInteger(body.priority) ? body.priority : 0;

  const row = await c.env.DB.prepare(
    `INSERT INTO category_rules (pattern, is_regex, category_id, payee_rename, priority)
     VALUES (?, ?, ?, ?, ?) RETURNING *`
  )
    .bind(body.pattern.trim(), isRegex, body.category_id, payee, priority)
    .first();
  return c.json(row, 201);
});

// PATCH /api/rules/:id — edit pattern/category/priority/payee/active/is_regex
rules.patch('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  if (!Number.isInteger(id) || !body) return c.json({ error: 'bad request' }, 400);

  const sets: string[] = [];
  const binds: unknown[] = [];
  // is_regex may change alongside pattern; resolve the effective values to validate.
  const current = await c.env.DB.prepare('SELECT pattern, is_regex FROM category_rules WHERE id = ?')
    .bind(id)
    .first<{ pattern: string; is_regex: number }>();
  if (!current) return c.json({ error: 'rule not found' }, 404);

  const effRegex = body.is_regex !== undefined ? (body.is_regex === 1 || body.is_regex === true ? 1 : 0) : current.is_regex;
  const effPattern = body.pattern !== undefined ? String(body.pattern).trim() : current.pattern;
  if (effPattern === '') return c.json({ error: 'pattern must be non-empty' }, 400);
  if (effRegex && !isValidRegex(effPattern)) return c.json({ error: 'invalid regex pattern' }, 400);

  if (body.pattern !== undefined) { sets.push('pattern = ?'); binds.push(effPattern); }
  if (body.is_regex !== undefined) { sets.push('is_regex = ?'); binds.push(effRegex); }
  if (body.category_id !== undefined) {
    if (!Number.isInteger(body.category_id)) return c.json({ error: 'category_id must be an integer' }, 400);
    const cat = await c.env.DB.prepare('SELECT id FROM categories WHERE id = ?').bind(body.category_id).first();
    if (!cat) return c.json({ error: 'category not found' }, 404);
    sets.push('category_id = ?'); binds.push(body.category_id);
  }
  if (body.payee_rename !== undefined) {
    const p = body.payee_rename === null || body.payee_rename === '' ? null : String(body.payee_rename).trim();
    sets.push('payee_rename = ?'); binds.push(p);
  }
  if (body.priority !== undefined) {
    if (!Number.isInteger(body.priority)) return c.json({ error: 'priority must be an integer' }, 400);
    sets.push('priority = ?'); binds.push(body.priority);
  }
  if (body.active !== undefined) {
    if (body.active !== 0 && body.active !== 1) return c.json({ error: 'active must be 0 or 1' }, 400);
    sets.push('active = ?'); binds.push(body.active);
  }
  if (sets.length === 0) return c.json({ error: 'nothing to update' }, 400);

  const row = await c.env.DB.prepare(`UPDATE category_rules SET ${sets.join(', ')} WHERE id = ? RETURNING *`)
    .bind(...binds, id)
    .first();
  return c.json(row);
});

rules.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ error: 'bad request' }, 400);
  const res = await c.env.DB.prepare('DELETE FROM category_rules WHERE id = ?').bind(id).run();
  if (res.meta.changes === 0) return c.json({ error: 'rule not found' }, 404);
  return c.json({ ok: true });
});

// POST /api/rules/test  { pattern, is_regex? } — test-against-history preview.
// Returns which past transactions this pattern would match and their CURRENT categories,
// so the owner can judge a candidate rule before saving it. Never writes.
rules.post('/test', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.pattern !== 'string' || body.pattern.trim() === '') {
    return c.json({ error: 'pattern is required' }, 400);
  }
  const isRegex = body.is_regex === 1 || body.is_regex === true;
  if (isRegex && !isValidRegex(body.pattern)) return c.json({ error: 'invalid regex pattern' }, 400);

  // Reuse the engine's matcher so matching is identical to production. No sign
  // gate here on purpose: the preview shows EVERYTHING the pattern touches, both
  // signs — if it spans income and expenses the by_category warning surfaces it.
  const pattern = body.pattern.trim();
  const { results } = await c.env.DB.prepare(
    `SELECT t.id, t.date, t.amount, t.payee, t.raw_description, t.category_id, c.name AS category_name
     FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
     WHERE t.transfer_group IS NULL AND t.offsets_id IS NULL
     ORDER BY t.date DESC`
  ).all<{ id: number; date: string; amount: number; payee: string | null; raw_description: string | null; category_id: number | null; category_name: string | null }>();

  const matches = results.filter((t) => t.raw_description !== null && patternMatches(t.raw_description, pattern, isRegex ? 1 : 0));
  const byCategory: Record<string, number> = {};
  let uncategorized = 0;
  for (const m of matches) {
    if (m.category_id === null) uncategorized++;
    else byCategory[m.category_name ?? String(m.category_id)] = (byCategory[m.category_name ?? String(m.category_id)] ?? 0) + 1;
  }
  return c.json({
    total_matches: matches.length,
    uncategorized,
    by_category: byCategory,
    sample: matches.slice(0, 30),
  });
});

// POST /api/rules/reapply — run active rules over the uncategorized Inbox only.
// HARD INVARIANT: touches category_id IS NULL only; never overwrites a manual category.
// Transfers are left alone. The engine gates rules by sign, so income rules only
// hit income rows and expense rules only hit spending. Returns count.
rules.post('/reapply', async (c) => {
  const active = await loadRules(c.env.DB);
  const { results } = await c.env.DB.prepare(
    `SELECT id, raw_description, payee, gross_amount AS amount FROM spending
     WHERE category_id IS NULL`
  ).all<{ id: number; raw_description: string | null; payee: string | null; amount: number }>();

  const update = c.env.DB.prepare('UPDATE category_rules SET hit_count = hit_count + ? WHERE id = ?');
  const setCat = c.env.DB.prepare('UPDATE transactions SET category_id = ?, payee = ? WHERE id = ? AND category_id IS NULL');

  // One query per categorized row plus one per rule that fired (a Worker
  // invocation gets 1,000 D1 queries), so hit counts are tallied, not bumped per row.
  let categorized = 0;
  const hits = new Map<number, number>();
  for (const t of results) {
    const m = classify(t.raw_description, t.amount, active);
    if (!m) continue;
    await setCat.bind(m.category_id, m.payee_rename ?? t.payee, t.id).run();
    hits.set(m.rule_id, (hits.get(m.rule_id) ?? 0) + 1);
    categorized++;
  }
  if (hits.size > 0) {
    await c.env.DB.batch([...hits].map(([ruleId, n]) => update.bind(n, ruleId)));
  }
  return c.json({ scanned: results.length, categorized, still_uncategorized: results.length - categorized });
});

export default rules;
