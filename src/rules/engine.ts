// Deterministic categorization engine. No LLM, ever — a transaction's
// raw_description + amount sign in, a category_id (or null) out.
// See .claude/rules/categorization.md.

export type RuleKind = 'expense' | 'income';

export type Rule = {
  id: number;
  pattern: string;
  is_regex: number; // 0 | 1
  category_id: number;
  kind: RuleKind; // inherited from the target category
  payee_rename: string | null;
  priority: number;
};

export type Match = {
  category_id: number;
  payee_rename: string | null;
  rule_id: number;
};

// Ordering is the whole contract: higher priority first, then longer pattern
// (more specific) first. First match wins. Pure + stable.
export function sortRules(rules: Rule[]): Rule[] {
  return [...rules].sort(
    (a, b) => b.priority - a.priority || b.pattern.length - a.pattern.length || a.id - b.id
  );
}

export function patternMatches(raw: string, pattern: string, isRegex: number): boolean {
  if (isRegex) {
    try {
      return new RegExp(pattern, 'i').test(raw);
    } catch {
      return false; // a broken regex never matches — it must not throw mid-import
    }
  }
  return raw.toLowerCase().includes(pattern.toLowerCase());
}

// `rules` MUST already be sorted (call sortRules once, reuse for a whole batch).
// A rule only applies to transactions of its category's kind: expense rules to
// negative amounts, income rules to positive — a merchant refund can never land
// in an expense category, and vice versa.
export function classify(rawDescription: string | null, amount: number, rules: Rule[]): Match | null {
  const raw = rawDescription ?? '';
  if (raw === '') return null;
  const kind: RuleKind = amount < 0 ? 'expense' : 'income';
  for (const rule of rules) {
    if (rule.kind !== kind) continue;
    if (patternMatches(raw, rule.pattern, rule.is_regex)) {
      return { category_id: rule.category_id, payee_rename: rule.payee_rename, rule_id: rule.id };
    }
  }
  return null;
}

// Load active rules from D1, already sorted for classify(). kind comes from the
// rule's target category — that's what gates matching by transaction sign.
export async function loadRules(db: D1Database): Promise<Rule[]> {
  const { results } = await db
    .prepare(
      `SELECT r.id, r.pattern, r.is_regex, r.category_id, c.kind, r.payee_rename, r.priority
       FROM category_rules r
       JOIN categories c ON c.id = r.category_id
       WHERE r.active = 1`
    )
    .all<Rule>();
  return sortRules(results);
}
