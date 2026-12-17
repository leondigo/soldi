// The starter set (seeds/starter-*.json) as SQL statements. One definition,
// two callers: `npm run seed:starter` (scripts/seed-starter.ts, writes a file)
// and POST /api/categories/starter (the "Load starter categories" button).
//
// SAFE ON A DATABASE THAT IS ALREADY IN USE, by construction:
//   · every INSERT is guarded by NOT EXISTS on the same name, so re-running adds
//     nothing and never duplicates;
//   · the two structural rows (is_advance / is_interest, created by migrations 0010
//     and 0012) are renamed rather than inserted, and ONLY while the ledger is still
//     empty — `WHERE NOT EXISTS (SELECT 1 FROM transactions)`. Once a single
//     transaction is booked the renames stop firing, so this can never quietly
//     relabel a category your history is already filed under.

export type StarterGroup = { name: string; sort_order: number };
export type StarterCategory = {
  group: string; name: string; kind: string;
  shortcode?: string; structural?: string;
};
export type StarterRule = { pattern: string; category: string; payee_rename?: string; priority?: number; is_regex?: number };
export type StarterTaxonomy = { groups: StarterGroup[]; categories: StarterCategory[] };

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const groupId = (name: string) => `(SELECT id FROM category_groups WHERE name = ${q(name)})`;
const catId = (name: string) => `(SELECT id FROM categories WHERE name = ${q(name)})`;
/** Only true before the first transaction is booked. Guards the renames. */
const LEDGER_EMPTY = 'NOT EXISTS (SELECT 1 FROM transactions)';
const STRUCTURAL = new Set(['is_advance', 'is_interest']);

export function starterStatements(taxonomy: StarterTaxonomy, rules: { rules: StarterRule[] }): string[] {
  const out: string[] = [];

  for (const g of taxonomy.groups) {
    out.push(
      `INSERT INTO category_groups (name, sort_order) SELECT ${q(g.name)}, ${Number(g.sort_order)} ` +
        `WHERE NOT EXISTS (SELECT 1 FROM category_groups WHERE name = ${q(g.name)});`
    );
  }

  let sort = 0;
  for (const c of taxonomy.categories) {
    const shortcode = c.shortcode ? q(c.shortcode) : 'NULL';
    if (c.structural) {
      if (!STRUCTURAL.has(c.structural)) throw new Error(`unknown structural flag: ${c.structural}`);
      // Created by migration 0010/0012 with the owner's Italian name and whatever group
      // happened to exist: give it this set's name, group and shortcode — only while the
      // ledger is empty, so an in-use database is never relabelled underneath its rows.
      out.push(
        `UPDATE categories SET name = ${q(c.name)}, group_id = ${groupId(c.group)}, ` +
          `shortcode = ${shortcode}, sort_order = ${sort}, kind = ${q(c.kind)} ` +
          `WHERE ${c.structural} = 1 AND ${LEDGER_EMPTY};`
      );
    } else {
      out.push(
        `INSERT INTO categories (group_id, name, kind, shortcode, sort_order) ` +
          `SELECT ${groupId(c.group)}, ${q(c.name)}, ${q(c.kind)}, ${shortcode}, ${sort} ` +
          `WHERE NOT EXISTS (SELECT 1 FROM categories WHERE name = ${q(c.name)});`
      );
    }
    sort++;
  }

  for (const r of rules.rules) {
    out.push(
      `INSERT INTO category_rules (pattern, is_regex, category_id, payee_rename, priority) ` +
        `SELECT ${q(r.pattern)}, ${Number(r.is_regex ?? 0)}, ${catId(r.category)}, ` +
        `${r.payee_rename ? q(r.payee_rename) : 'NULL'}, ${Number(r.priority ?? 10)} ` +
        `WHERE ${catId(r.category)} IS NOT NULL ` +
        `AND NOT EXISTS (SELECT 1 FROM category_rules WHERE pattern = ${q(r.pattern)});`
    );
  }

  return out;
}
