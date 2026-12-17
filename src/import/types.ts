// The internal shape every bank adapter produces. Parsing only — no category,
// no import_hash here (categorization = rules engine; hashing = dedupe.ts).
export type ParsedTransaction = {
  // The date the money actually moved for the owner — the date you spent it.
  // Where a bank gives both a value date and a booking date, this is the VALUE
  // date; see booking_date below and .claude/rules / docs/DECISIONS.md § phase 14.
  date: string;            // ISO YYYY-MM-DD
  amount: number;          // integer cents, signed (negative = expense)
  payee: string | null;    // merchant/counterparty as the bank gives it
  raw_description: string;  // verbatim bank text; feeds rules engine + dedupe
  // The bank's own booking/clearing date — ALWAYS recorded when the bank gives
  // one, even when it equals `date`. Audit data: it is what lets a repaired
  // ledger be told apart from a pre-0013 one, and it is what reconciling
  // against the bank app's day-by-day balance needs. It never feeds spending,
  // budget, forecast or balance math. null only when the bank gives one date.
  booking_date: string | null;
  // The verbatim text of the CSV record this row was parsed from, exactly as
  // it appeared in the file. This — NOT the parsed fields — is what the dedupe
  // hash is built from, so that changing how a file is parsed can never orphan
  // a stored hash. Stored on the transaction (migration 0014) so a future
  // re-parse is repairable without the original export. See import/dedupe.ts.
  source_line: string;
};

// A bank adapter: cheap format detection + full parse from raw file bytes.
export type BankAdapter = {
  id: string;                                    // stable key, e.g. 'n26'
  label: string;                                 // shown in the import UI
  detect: (bytes: Uint8Array) => boolean;        // header sniff
  parse: (bytes: Uint8Array) => ParsedTransaction[];
};
