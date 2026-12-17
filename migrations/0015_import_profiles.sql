-- Generic column-mapping CSV import: a bank format becomes DATA, not code.
--
-- Until now every bank needed an adapter in src/import/adapters/. A profile is
-- that adapter as a table row: the file's physical shape plus which column
-- means what. The owner gets it for a second account or a changed bank; a
-- forker gets it for a bank nobody has ever written an adapter for.
--
-- THE ONE INVARIANT THIS TABLE IS SHAPED AROUND — dialect vs mapping:
--
--   Since 0014 a row's dedupe identity is its verbatim CSV record, so changing
--   how a file is INTERPRETED (which column is the date, how the amount reads)
--   can never orphan a stored hash. That is what makes an editable mapping safe.
--
--   But `source_line` is the DECODED text of the record. The fields that decide
--   what that text is — encoding, delimiter, quote char, where the header sits —
--   are therefore part of the row's identity, not of its interpretation. Editing
--   one of them after rows exist re-keys the whole ledger and the next import of
--   the same file duplicates it: phase 14's failure, with no repair script and
--   no original CSV. So:
--
--     dialect  (encoding, delimiter, quote_char, header_row)  = IDENTITY
--             -> frozen by the API once any transaction cites this profile
--     mapping  (every col_*, date_format, amount_mode, decimal, sign)
--             = INTERPRETATION -> editable forever
--
--   The freeze is enforced in src/routes/import.ts, not by a constraint here,
--   because "has this profile imported anything" is a query, not a column.

CREATE TABLE import_profiles (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,

  -- ── dialect: frozen once rows exist ──────────────────────────────────────
  encoding TEXT NOT NULL DEFAULT 'utf-8'
    CHECK (encoding IN ('utf-8', 'windows-1252', 'iso-8859-1', 'utf-16le', 'utf-16be')),
  delimiter TEXT NOT NULL DEFAULT ',',
  quote_char TEXT NOT NULL DEFAULT '"',
  -- 1-based index of the header record; 0 = the file has no header row.
  header_row INTEGER NOT NULL DEFAULT 1,
  -- Normalized header cells joined with '|', for picking this profile
  -- automatically on the next import. NULL when header_row = 0.
  header_signature TEXT,

  -- ── mapping: editable forever ────────────────────────────────────────────
  -- Column indexes are 0-based into the parsed record.
  -- The ledger date: the day the money moved for you (the VALUE date where a
  -- bank gives two). col_booking_date is the bank's clearing date, audit-only.
  col_date INTEGER NOT NULL,
  col_booking_date INTEGER,
  date_format TEXT NOT NULL DEFAULT 'iso'
    CHECK (date_format IN ('iso', 'dmy', 'mdy', 'ymd')),

  -- How the amount is spelled. 'single': one signed column. 'debit_credit':
  -- two columns, at most one filled per row. 'sign_column': a magnitude plus a
  -- separate marker column (German 'S'/'H', 'Soll'/'Haben', 'D'/'C').
  amount_mode TEXT NOT NULL DEFAULT 'single'
    CHECK (amount_mode IN ('single', 'debit_credit', 'sign_column')),
  col_amount INTEGER,
  col_debit INTEGER,
  col_credit INTEGER,
  col_sign INTEGER,
  -- Comma-separated tokens in col_sign that mean money OUT, e.g. 'S,Soll,D'.
  sign_out_tokens TEXT,
  decimal_separator TEXT NOT NULL DEFAULT 'auto'
    CHECK (decimal_separator IN ('auto', 'comma', 'dot')),
  -- Some exports write expenses positive and income negative.
  invert_sign INTEGER NOT NULL DEFAULT 0 CHECK (invert_sign IN (0, 1)),

  col_payee INTEGER,
  -- Comma-separated 0-based indexes joined with ' | ' into raw_description —
  -- the text the rules engine matches on. N26 needs two (partner + reference).
  cols_description TEXT NOT NULL,

  -- Import-time structural classification, per profile: lowercase substrings
  -- marking a negative row as a cash withdrawal (a TRANSFER to Cash, never
  -- spending). NULL = use the built-in list in src/import/classify.ts, which
  -- is German-bank shaped and wrong for everyone else's ATM operators.
  withdrawal_patterns TEXT,

  -- Default account to import into. Advisory: the user still picks per import.
  account_id INTEGER REFERENCES accounts(id),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX idx_import_profiles_signature ON import_profiles(header_signature);

-- Which profile keyed this row. NULL for the built-in code adapters (N26), for
-- pre-0015 rows, and for everything not parsed from a CSV record. It answers
-- the one question the dialect freeze needs — "has this profile imported
-- anything?" — and lets a future re-parse repair know which mapping produced
-- a row without needing the original export.
ALTER TABLE transactions ADD COLUMN import_profile_id INTEGER REFERENCES import_profiles(id);
CREATE INDEX idx_transactions_import_profile ON transactions(import_profile_id);
