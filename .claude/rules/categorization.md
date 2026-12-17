---
paths:
  - src/rules/**
  - src/import/**
  - src/routes/**
---

# Categorization (the core of the product)

Classification is **deterministic**: a rules engine plus a manual inbox. **No LLM anywhere in this flow**, ever.

## The engine (`src/rules/engine.ts`)
- Input: a transaction's `raw_description` + its amount sign. Output: a `category_id` (or `NULL`) and optionally a rewritten `payee`.
- **Rules are direction-gated by their category's `kind`:** expense-category rules only match negative amounts, income-category rules only positive. Income and expense taxonomies are disjoint — a merchant refund can never land in an expense category, and salary rules can't hit spending.
- Match `category_rules` ordered by `priority DESC, LENGTH(pattern) DESC`. **First match wins.**
- A rule's `pattern` is either a case-insensitive substring or a regex (flagged by `is_regex`). Honor the flag.
- On match: assign `category_id`; if `payee_rename` is set, rewrite `payee` (e.g. `REWE SAGT DANKE 4411` → `REWE`). Increment `hit_count`.
- No match → `category_id = NULL` → the transaction appears in the **Inbox**.

## Bank categories are ignored
- The owner's taxonomy is finer than the bank's (Alcohol & bars ≠ Restaurants ≠ Café). **Never read the bank CSV's own category column.** Classify by `raw_description` only.

## Learning loop (Inbox)
- Inbox = uncategorized queue. One-tap categorize.
- The assign dialog offers a pre-checked **"always categorize `<pattern>` like this"** option. Accepting creates a `category_rules` row. Suggest the distinctive token of the description as the pattern (editable by the user).
- Goal: the inbox trends toward empty within weeks.

## Re-apply & safety
- A "re-apply rules to uncategorized" action exists. It touches **only `category_id IS NULL`**.
- **Rules never overwrite a manually assigned category.** This is a hard invariant.
- Rules are fully manageable in Settings: list, edit, delete, reorder by priority, and test-against-history (preview which past transactions a pattern would match).
