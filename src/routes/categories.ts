import { Hono } from 'hono';
import { CATEGORY_KINDS, type Env } from '../types';
import { starterStatements, type StarterRule, type StarterTaxonomy } from '../lib/starter';
import starterTaxonomy from '../../seeds/starter-taxonomy.json';
import starterRules from '../../seeds/starter-rules.json';

const categories = new Hono<{ Bindings: Env }>();

// GET /api/categories — groups + categories, non-archived; ?archived=1 includes archived
categories.get('/', async (c) => {
  const includeArchived = c.req.query('archived') === '1';
  const groupWhere = includeArchived ? '' : 'WHERE archived = 0';
  const [groups, cats] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM category_groups ${groupWhere} ORDER BY sort_order, name`).all(),
    c.env.DB.prepare(`SELECT * FROM categories ${groupWhere} ORDER BY sort_order, name`).all(),
  ]);
  return c.json({ groups: groups.results, categories: cats.results });
});

// POST /api/categories/starter — the "Load starter categories" button: the same
// set as `npm run seed:starter` (seeds/*.json via src/lib/starter.ts), so a
// friend never needs a terminal. Safe to press twice or on a database in use:
// inserts skip existing names, renames fire only on an empty ledger. The SQL is
// built from the committed seed files, never from request input, so it is not
// bound like user values are.
categories.post('/starter', async (c) => {
  const db = c.env.DB;
  const count = () =>
    db.prepare('SELECT (SELECT COUNT(*) FROM categories) AS categories, (SELECT COUNT(*) FROM category_rules) AS rules')
      .first<{ categories: number; rules: number }>();
  const before = (await count())!;
  const statements = starterStatements(starterTaxonomy as StarterTaxonomy, starterRules as { rules: StarterRule[] });
  await db.batch(statements.map((sql) => db.prepare(sql)));
  const after = (await count())!;
  return c.json({ categories_added: after.categories - before.categories, rules_added: after.rules - before.rules });
});

categories.post('/groups', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.name !== 'string' || body.name.trim() === '') {
    return c.json({ error: 'name is required' }, 400);
  }
  const sortOrder = Number.isInteger(body.sort_order) ? body.sort_order : 0;
  const row = await c.env.DB.prepare(
    'INSERT INTO category_groups (name, sort_order) VALUES (?, ?) RETURNING *'
  )
    .bind(body.name.trim(), sortOrder)
    .first();
  return c.json(row, 201);
});

categories.patch('/groups/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  if (!Number.isInteger(id) || !body) return c.json({ error: 'bad request' }, 400);

  const sets: string[] = [];
  const binds: unknown[] = [];
  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || body.name.trim() === '') return c.json({ error: 'name must be non-empty' }, 400);
    sets.push('name = ?');
    binds.push(body.name.trim());
  }
  if (body.sort_order !== undefined) {
    if (!Number.isInteger(body.sort_order)) return c.json({ error: 'sort_order must be an integer' }, 400);
    sets.push('sort_order = ?');
    binds.push(body.sort_order);
  }
  if (body.archived !== undefined) {
    if (body.archived !== 0 && body.archived !== 1) return c.json({ error: 'archived must be 0 or 1' }, 400);
    sets.push('archived = ?');
    binds.push(body.archived);
  }
  if (sets.length === 0) return c.json({ error: 'nothing to update' }, 400);

  const row = await c.env.DB.prepare(`UPDATE category_groups SET ${sets.join(', ')} WHERE id = ? RETURNING *`)
    .bind(...binds, id)
    .first();
  if (!row) return c.json({ error: 'group not found' }, 404);
  return c.json(row);
});

categories.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.name !== 'string' || body.name.trim() === '') {
    return c.json({ error: 'name is required' }, 400);
  }
  if (!Number.isInteger(body.group_id)) return c.json({ error: 'group_id is required' }, 400);
  const kind = body.kind ?? 'expense';
  if (!CATEGORY_KINDS.includes(kind)) return c.json({ error: 'kind must be expense or income' }, 400);
  const shortcode = typeof body.shortcode === 'string' && body.shortcode.trim() !== '' ? body.shortcode.trim() : null;
  const sortOrder = Number.isInteger(body.sort_order) ? body.sort_order : 0;

  const group = await c.env.DB.prepare('SELECT id FROM category_groups WHERE id = ?').bind(body.group_id).first();
  if (!group) return c.json({ error: 'group not found' }, 404);

  try {
    const row = await c.env.DB.prepare(
      'INSERT INTO categories (group_id, name, kind, shortcode, sort_order) VALUES (?, ?, ?, ?, ?) RETURNING *'
    )
      .bind(body.group_id, body.name.trim(), kind, shortcode, sortOrder)
      .first();
    return c.json(row, 201);
  } catch (e) {
    if (String(e).includes('UNIQUE')) return c.json({ error: `shortcode '${shortcode}' is already taken` }, 409);
    throw e;
  }
});

categories.patch('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  if (!Number.isInteger(id) || !body) return c.json({ error: 'bad request' }, 400);

  const sets: string[] = [];
  const binds: unknown[] = [];
  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || body.name.trim() === '') return c.json({ error: 'name must be non-empty' }, 400);
    sets.push('name = ?');
    binds.push(body.name.trim());
  }
  if (body.group_id !== undefined) {
    if (!Number.isInteger(body.group_id)) return c.json({ error: 'group_id must be an integer' }, 400);
    sets.push('group_id = ?');
    binds.push(body.group_id);
  }
  if (body.kind !== undefined) {
    if (!CATEGORY_KINDS.includes(body.kind)) return c.json({ error: 'kind must be expense or income' }, 400);
    sets.push('kind = ?');
    binds.push(body.kind);
  }
  if (body.shortcode !== undefined) {
    const sc = body.shortcode === null || body.shortcode === '' ? null : String(body.shortcode).trim();
    sets.push('shortcode = ?');
    binds.push(sc);
  }
  if (body.sort_order !== undefined) {
    if (!Number.isInteger(body.sort_order)) return c.json({ error: 'sort_order must be an integer' }, 400);
    sets.push('sort_order = ?');
    binds.push(body.sort_order);
  }
  if (body.archived !== undefined) {
    if (body.archived !== 0 && body.archived !== 1) return c.json({ error: 'archived must be 0 or 1' }, 400);
    sets.push('archived = ?');
    binds.push(body.archived);
  }
  if (sets.length === 0) return c.json({ error: 'nothing to update' }, 400);

  try {
    const row = await c.env.DB.prepare(`UPDATE categories SET ${sets.join(', ')} WHERE id = ? RETURNING *`)
      .bind(...binds, id)
      .first();
    if (!row) return c.json({ error: 'category not found' }, 404);
    return c.json(row);
  } catch (e) {
    if (String(e).includes('UNIQUE')) return c.json({ error: 'shortcode is already taken' }, 409);
    throw e;
  }
});

export default categories;
