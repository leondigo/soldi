// Import-time structural classification (NOT categorization — that's the rules
// engine). The only structural call here: is this row a cash withdrawal?
//
// The owner's rule: on an N26 statement, a negative row whose counterparty is a
// bank/ATM operator is a cash withdrawal → a TRANSFER to the Cash account, not
// spending. This is a heuristic keyword match; the import preview lets the owner
// override any row, so false positives/negatives are one click to fix.
import type { ParsedTransaction } from './types';

// Lowercase substrings that mark a counterparty as a bank / ATM operator.
//
// This list is GERMAN, because the owner banks in Germany. It is therefore the
// wrong list for anyone else, which is why an import profile can carry its own
// (`import_profiles.withdrawal_patterns`, migration 0015) and this is only the
// fallback when it carries none. A profile that names its own patterns
// replaces this list outright rather than adding to it — half a country's bank
// names silently matching someone else's merchant is worse than no default.
export const DEFAULT_WITHDRAWAL_PATTERNS = [
  'sparkasse', 'volksbank', 'raiffeisen', 'reisebank', 'postbank', 'commerzbank',
  'deutsche bank', 'targobank', 'santander', 'ing-diba', 'ing diba',
  'hypovereinsbank', 'berliner bank', 'norisbank', 'comdirect', 'dkb',
  'euronet', 'cardpoint', 'cash group', 'geldautomat', 'bargeld',
  'bankhaus',
];
// NOT in the list, deliberately: a bare 'bank ' substring. It read as "any
// counterparty that calls itself a bank is an ATM operator", and caught
// 'Riverty Bank SA*BVG' — a payment provider, i.e. real spending — turning two
// €5 expenses into transfers to Cash. A generic word cannot carry that meaning;
// only a named operator can, so this list stays a list of names.

export type RowType = 'expense' | 'income' | 'transfer';

export function looksLikeWithdrawal(
  t: ParsedTransaction,
  patterns: readonly string[] = DEFAULT_WITHDRAWAL_PATTERNS
): boolean {
  if (t.amount >= 0) return false; // withdrawals are money leaving the account
  if (patterns.length === 0) return false;
  const hay = `${t.payee ?? ''} ${t.raw_description}`.toLowerCase();
  return patterns.some((k) => hay.includes(k));
}

/** Default structural type for a parsed row, before any user override. */
export function defaultType(
  t: ParsedTransaction,
  patterns: readonly string[] = DEFAULT_WITHDRAWAL_PATTERNS
): RowType {
  if (looksLikeWithdrawal(t, patterns)) return 'transfer';
  return t.amount < 0 ? 'expense' : 'income';
}
