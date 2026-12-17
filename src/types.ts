export type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  // Which login: "code" (default) or "access". wrangler.toml [vars].
  AUTH_MODE?: string;
  // AUTH_MODE=code — a Wrangler secret (DECISIONS § 26). The cookie-signing key
  // is generated into `settings`, not configured (src/auth.ts sessionSecret).
  SETUP_CODE?: string;
  // AUTH_MODE=access — non-secret Access config, set in wrangler.toml [vars]
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  // Local dev only, via .dev.vars — never set in production
  DEV_AUTH_BYPASS?: string;
  // Wrangler secrets (Phase 3)
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_ALLOWED_USER_ID?: string;
};

export const ACCOUNT_TYPES = ['checking', 'savings', 'cash', 'investment', 'liability'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const CATEGORY_KINDS = ['expense', 'income'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

export const TRANSACTION_SOURCES = ['manual', 'import', 'telegram', 'recurring'] as const;
export type TransactionSource = (typeof TRANSACTION_SOURCES)[number];
