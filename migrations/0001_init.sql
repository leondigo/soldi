-- Migration number: 0001 	 2026-07-06T19:01:40.913Z
-- Initial schema. Money = INTEGER cents (negative = expense). Dates = TEXT ISO YYYY-MM-DD.
-- Balances are never stored: balance = opening_balance + SUM(transactions.amount).

CREATE TABLE accounts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('checking', 'savings', 'cash', 'investment', 'liability')),
  opening_balance INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'EUR',
  interest_rate REAL,
  interest_compound TEXT CHECK (interest_compound IN ('monthly', 'quarterly', 'yearly')),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE category_groups (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);

CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES category_groups(id),
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense', 'income')),
  shortcode TEXT UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);

CREATE TABLE recurring_items (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('expense', 'income', 'transfer', 'interest')),
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  to_account_id INTEGER REFERENCES accounts(id),
  category_id INTEGER REFERENCES categories(id),
  -- cents; NULL for kind='interest' (computed from the account's rate at post time)
  amount INTEGER,
  -- 'monthly:1' | 'yearly:03-15' | 'weekly:mon'
  schedule TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT,
  auto_post INTEGER NOT NULL DEFAULT 1 CHECK (auto_post IN (0, 1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE transactions (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  date TEXT NOT NULL,
  amount INTEGER NOT NULL,
  payee TEXT,
  raw_description TEXT,
  notes TEXT,
  category_id INTEGER REFERENCES categories(id),
  source TEXT NOT NULL CHECK (source IN ('manual', 'import', 'telegram', 'recurring')),
  import_hash TEXT UNIQUE,
  recurring_id INTEGER REFERENCES recurring_items(id),
  -- Two rows sharing a transfer_group are the legs of one transfer.
  -- Transfers are excluded from all spending/budget math.
  transfer_group TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX idx_transactions_date ON transactions(date);
CREATE INDEX idx_transactions_account ON transactions(account_id);
CREATE INDEX idx_transactions_category ON transactions(category_id);
CREATE INDEX idx_transactions_transfer ON transactions(transfer_group);

CREATE TABLE category_rules (
  id INTEGER PRIMARY KEY,
  pattern TEXT NOT NULL,
  is_regex INTEGER NOT NULL DEFAULT 0 CHECK (is_regex IN (0, 1)),
  category_id INTEGER NOT NULL REFERENCES categories(id),
  payee_rename TEXT,
  priority INTEGER NOT NULL DEFAULT 0,
  hit_count INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE budgets (
  id INTEGER PRIMARY KEY,
  month TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  amount INTEGER NOT NULL,
  UNIQUE (month, category_id)
);

-- Envelope mode (Phase 5 UI; table ships now)
CREATE TABLE allocations (
  id INTEGER PRIMARY KEY,
  month TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  amount INTEGER NOT NULL,
  UNIQUE (month, category_id)
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT INTO settings (key, value) VALUES ('budget_mode', 'targets');

-- The cash account is structural: bank cash withdrawals transfer into it,
-- Telegram entries spend from it.
INSERT INTO accounts (name, type, opening_balance) VALUES ('Cash', 'cash', 0);
