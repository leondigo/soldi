// The single API client module. All fetches to the Worker go through here.
import { session } from './session.svelte';

export type Account = {
  id: number;
  name: string;
  type: 'checking' | 'savings' | 'cash' | 'investment' | 'liability';
  opening_balance: number;
  currency: string;
  interest_rate: number | null;
  interest_compound: 'monthly' | 'quarterly' | 'yearly' | null;
  /** Day of the month the interest lands (1–31). */
  interest_day: number;
  archived: number;
  balance: number;
};

export type CategoryGroup = {
  id: number;
  name: string;
  sort_order: number;
  archived: number;
};

export type Category = {
  id: number;
  group_id: number;
  name: string;
  kind: 'expense' | 'income';
  /** Money out that is NOT consumption — an advance you expect back (`anticipi`). */
  is_advance?: number;
  /** The one category interest income lands in (migration 0012). */
  is_interest?: number;
  shortcode: string | null;
  sort_order: number;
  archived: number;
};

export type Transaction = {
  id: number;
  account_id: number;
  account_name: string;
  date: string;
  amount: number;
  payee: string | null;
  raw_description: string | null;
  notes: string | null;
  category_id: number | null;
  category_name: string | null;
  source: string;
  recurring_id: number | null;
  transfer_group: string | null;
  /** Rows sharing a split_group are the parts of one purchase; they sum to it. */
  split_group: string | null;
  excluded: number;
  /** 1 when this row sits in an advance category — fronted money, not spending. */
  is_advance?: number;
  /** Set when this row UNDOES another one: a repayment or a refund. */
  offsets_id?: number | null;
  /** Signed cents already refunded/repaid against this row (0 when none). */
  offset_sum?: number;
  offset_target_date?: string | null;
  offset_target_amount?: number | null;
  offset_target_payee?: string | null;
  offset_target_category?: string | null;
  /** Debt title on an advance row — advances sharing one are one debt (0016). */
  debt?: string | null;
  created_at: string;
};

/** An advance: money you fronted, with what is still owed on it. */
export type Advance = {
  id: number;
  account_id: number;
  account_name: string;
  date: string;
  /** signed cents — negative, like any expense row */
  amount: number;
  payee: string | null;
  notes: string | null;
  category_id: number;
  category_name: string;
  split_group: string | null;
  /** Debt title; advances sharing one read as one debt. */
  debt: string | null;
  /** positive cents already repaid */
  settled: number;
  /** positive cents still owed to you */
  remaining: number;
  age_days: number;
  offsets: {
    id: number;
    date: string;
    amount: number;
    payee: string | null;
    notes: string | null;
    /** set when this is one part of a repayment that covers several advances */
    split_group: string | null;
    account_name: string;
  }[];
};

/** A row already in the ledger that could be this repayment. */
export type AdvanceCandidate = {
  id: number;
  date: string;
  amount: number;
  payee: string | null;
  raw_description: string | null;
  account_name: string;
  category_name: string | null;
  score: number;
  reasons: string[];
  days_after: number;
};

/** One part of a split. Amounts are signed cents, same sign as the whole. */
export type SplitPart = { amount: number; category_id: number | null; notes?: string };

export type CategoryTotal = {
  category_id: number;
  category_name: string;
  group_name: string;
  total: number;
  count: number;
};

export type Summary = {
  month: string;
  expenses: number;
  income: number;
  by_category: CategoryTotal[];
  income_by_category: CategoryTotal[];
  uncategorized_count: number;
};

export type CumulativeReport = {
  month: string;
  days_in_month: number;
  today_day: number;
  this_month: number[];
  usual: number[];
  usual_months: number;
};

/** Mirrors `Usual` in src/forecast/usual.ts. `months` empty = no usual yet. */
export type UsualReport = {
  month: string;
  months: string[];
  income: number;
  expenses: number;
  income_months: { month: string; amount: number }[];
  by_category: { category_id: number; usual: number }[];
  by_group: { group_name: string; usual: number }[];
};

export type Rule = {
  id: number;
  pattern: string;
  is_regex: number;
  category_id: number;
  category_name: string;
  payee_rename: string | null;
  priority: number;
  hit_count: number;
  active: number;
};

export type RuleTestResult = {
  total_matches: number;
  uncategorized: number;
  by_category: Record<string, number>;
  sample: Transaction[];
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string; signin?: boolean; setup?: boolean };
      if (body.error) message = body.error;
      if (res.status === 401 && body.signin) session.signInNeeded = true;
      if (body.setup && body.error) session.setupProblem = body.error;
    } catch {
      // non-JSON error body; keep the status text
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

/** One account's slice of one projected month. `money_in − money_out` is that
 *  month's change in `balance` — the breakdown table relies on it. Interest is
 *  folded into `money_in`. */
export type ProjectedAccount = {
  id: number;
  balance: number;
  money_in: number;
  money_out: number;
};
export type ProjectedMonth = {
  month: string;
  accounts: ProjectedAccount[];
  /** In/out with transfers between your own accounts dropped from both sides. */
  external: { money_in: number; money_out: number };
  total: number;
  low: number;
  high: number;
};
export type Projection = {
  account_names: { id: number; name: string; type: string }[];
  /** First entry is the REST of the current month, then one per horizon month. */
  months: ProjectedMonth[];
  window: number;
  window_observed: number;
};

export const api = {
  /** AUTH_MODE=code only. A wrong code throws with the server's message. */
  session: {
    /** Which login this install uses; only answers when signed in. */
    info: () => request<{ mode: 'code' | 'access' }>('session'),
    login: (code: string) => request<{ ok: true }>('login', { method: 'POST', body: JSON.stringify({ code }) }),
    logout: () => request<{ ok: true }>('logout', { method: 'POST' }),
  },
  settings: {
    /** time_zone is null until the first visit saves the browser's zone. */
    get: () => request<{ time_zone: string | null }>('settings'),
    setTimeZone: (time_zone: string) =>
      request<{ time_zone: string }>('settings/time-zone', { method: 'PUT', body: JSON.stringify({ time_zone }) }),
  },
  accounts: {
    list: (includeArchived = false) =>
      request<Account[]>(`accounts${includeArchived ? '?archived=1' : ''}`),
    create: (data: Partial<Account>) =>
      request<Account>('accounts', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: Partial<Account>) =>
      request<Account>(`accounts/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    /** Settles any balance (transfer to `transfer_to`, else write-off), then archives. */
    archive: (id: number, transferTo: number | null) =>
      request<{ ok: boolean; settled: 'none' | 'transfer' | 'write_off'; amount: number; date: string }>(
        `accounts/${id}/archive`,
        { method: 'POST', body: JSON.stringify({ transfer_to: transferTo }) }
      ),
    reconcile: (id: number, data: { target_balance: number; date?: string; notes?: string }) =>
      request<{ ok: boolean; adjusted: boolean; balance: number; transaction: Transaction | null }>(
        `accounts/${id}/reconcile`,
        { method: 'POST', body: JSON.stringify(data) }
      ),
  },
  categories: {
    /** The ready-made set from seeds/*.json; safe to press twice. */
    loadStarter: () =>
      request<{ categories_added: number; rules_added: number }>('categories/starter', { method: 'POST' }),
    list: (includeArchived = false) =>
      request<{ groups: CategoryGroup[]; categories: Category[] }>(
        `categories${includeArchived ? '?archived=1' : ''}`
      ),
    createGroup: (data: { name: string; sort_order?: number }) =>
      request<CategoryGroup>('categories/groups', { method: 'POST', body: JSON.stringify(data) }),
    updateGroup: (id: number, data: Partial<CategoryGroup>) =>
      request<CategoryGroup>(`categories/groups/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    create: (data: Partial<Category>) =>
      request<Category>('categories', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: Partial<Category>) =>
      request<Category>(`categories/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  },
  transactions: {
    list: (params: Record<string, string> = {}) => {
      const qs = new URLSearchParams(params).toString();
      return request<{
        transactions: Transaction[];
        total: number;
        summary: { income: number; expenses: number };
        limit: number;
        offset: number;
      }>(
        `transactions${qs ? `?${qs}` : ''}`
      );
    },
    create: (data: {
      account_id: number;
      date: string;
      amount: number;
      payee?: string;
      notes?: string;
      category_id?: number | null;
      excluded?: number;
    }) => request<Transaction>('transactions', { method: 'POST', body: JSON.stringify(data) }),
    /** Create one purchase as N categorized parts. `amount` is the whole; parts must sum to it. */
    createSplit: (data: {
      account_id: number;
      date: string;
      amount: number;
      payee?: string;
      notes?: string;
      excluded?: number;
      splits: SplitPart[];
    }) =>
      request<{ split_group: string; transactions: Transaction[] }>('transactions', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    /** Split an existing transaction in place; parts must sum to its amount. */
    split: (id: number, splits: SplitPart[]) =>
      request<{ split_group: string; transactions: Transaction[] }>(`transactions/${id}/split`, {
        method: 'POST',
        body: JSON.stringify({ splits }),
      }),
    /** Undo a split: merge every part of the group back into one row. */
    unsplit: (id: number) =>
      request<{ ok: boolean; transaction: Transaction }>(`transactions/${id}/split`, {
        method: 'DELETE',
      }),
    update: (id: number, data: Partial<Transaction>) =>
      request<Transaction>(`transactions/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    remove: (id: number) => request<{ ok: boolean }>(`transactions/${id}`, { method: 'DELETE' }),
    bulkCategorize: (ids: number[], category_id: number | null) =>
      request<{ updated: number }>('transactions/bulk-categorize', {
        method: 'POST',
        body: JSON.stringify({ ids, category_id }),
      }),
    transfer: (data: {
      from_account_id: number;
      to_account_id: number;
      date: string;
      amount: number;
      notes?: string;
    }) =>
      request<{ transfer_group: string; transactions: Transaction[] }>('transactions/transfer', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    /**
     * Mark this row as the undo of another: a repayment or a refund.
     * `allow_excess` covers the rounded-up repayment (44,99 € comes back as
     * 45,00 €): only what was owed undoes the expense, the rest is booked as
     * income in `credito restituito`. Without it the server refuses and says
     * how much would be left over.
     */
    offset: (id: number, targets: number | number[], allow_excess = false) =>
      request<{ ok: boolean; transaction: Transaction; excess: number; parts: number }>(`transactions/${id}/offset`, {
        method: 'POST',
        // Several targets fill in this order, the last one partially (TODO 7.3).
        body: JSON.stringify({ target_ids: Array.isArray(targets) ? targets : [targets], allow_excess }),
      }),
    /** Unlink an offset; the row returns to the Inbox uncategorized. */
    unoffset: (id: number) =>
      request<{ ok: boolean; transaction: Transaction }>(`transactions/${id}/offset`, {
        method: 'DELETE',
      }),
  },
  advances: {
    list: (status: 'open' | 'settled' | 'all' = 'open') =>
      request<{ advances: Advance[]; outstanding: number; debts: string[] }>(`advances?status=${status}`),
    /** Title an advance; advances sharing a title are one debt. */
    setDebt: (id: number, debt: string | null) =>
      request<{ ok: boolean; debt: string | null }>(`advances/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ debt }),
      }),
    summary: () => request<{ outstanding: number; open_count: number }>('advances/summary'),
    /** Deterministic suggestions for which money already in the ledger settles this. */
    candidates: (ids: number[]) =>
      request<{ remaining: number; candidates: AdvanceCandidate[] }>(`advances/candidates?ids=${ids.join(',')}`),
    /** Record a repayment that is not in the ledger yet (cash handed to you). */
    /** Several ids settle one debt, oldest first. */
    settle: (
      ids: number[],
      data: {
        amount: number;
        account_id?: number;
        date?: string;
        payee?: string;
        notes?: string;
        /** Accept more than is owed; the surplus becomes income (see `offset`). */
        allow_excess?: boolean;
      }
    ) =>
      request<{ ok: boolean; excess: number; remaining: number }>(`advances/settle`, {
        method: 'POST',
        body: JSON.stringify({ ...data, advance_ids: ids }),
      }),
    /** Nobody is paying this back — turn the remainder into real spending. */
    writeOff: (id: number, category_id: number, notes?: string) =>
      request<{ ok: boolean; written_off: number; split: boolean }>(`advances/${id}/write-off`, {
        method: 'POST',
        body: JSON.stringify({ category_id, notes }),
      }),
  },
  reports: {
    summary: (month?: string) => request<Summary>(`reports/summary${month ? `?month=${month}` : ''}`),
    /** "How did this period go?" — everything Analysis shows except payees. */
    period: (from: string, to: string, compare: 'year' | 'adjacent' | '' = '') =>
      request<PeriodReport>(`reports/period?from=${from}&to=${to}${compare ? `&compare=${compare}` : ''}`),
    /** The app-wide "usual" for a month: median of the 6 full months before it. */
    usual: (month: string) => request<UsualReport>(`reports/usual?month=${month}`),
    cumulative: (month?: string) =>
      request<CumulativeReport>(`reports/cumulative${month ? `?month=${month}` : ''}`),
    payees: (from: string, to: string, limit = 25, sort: PayeeSort = 'spent') =>
      request<{ sort: PayeeSort; payees: PayeeTotal[] }>(
        `reports/payees?from=${from}&to=${to}&limit=${limit}&sort=${sort}`
      ),
  },
  budgets: {
    list: (month: string) =>
      request<{
        month: string;
        budgets: BudgetRow[];
        unbudgeted: UnbudgetedRow[];
        habits: HabitRow[];
        plan: BudgetPlan;
      }>(
        `budgets?month=${month}`
      ),
    set: (
      month: string,
      category_id: number,
      amount: number,
      scope: 'general' | 'month' = 'month',
      period: 'monthly' | 'annual' = 'monthly'
    ) =>
      request<unknown>('budgets', {
        method: 'PUT',
        body: JSON.stringify({ month, category_id, amount, scope, period }),
      }),
  },
  recurring: {
    list: (includeInactive = false) =>
      request<{ items: RecurringItem[]; monthly_expenses: number }>(
        `recurring${includeInactive ? '?inactive=1' : ''}`
      ),
    create: (data: Partial<RecurringItem>) =>
      request<RecurringItem>('recurring', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: Partial<RecurringItem>) =>
      request<RecurringItem>(`recurring/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    remove: (id: number) =>
      request<{ ok: boolean; archived: boolean }>(`recurring/${id}`, { method: 'DELETE' }),
    run: () =>
      request<{ posted: number; skipped: number; dismissals_cleared: number }>('recurring/run', {
        method: 'POST',
        body: '{}',
      }),
    suggestions: () => request<{ suggestions: SubscriptionSuggestion[] }>('recurring/suggestions'),
    dismissSuggestion: (payee: string) =>
      request<{ ok: boolean }>('recurring/suggestions/dismiss', {
        method: 'POST',
        body: JSON.stringify({ payee }),
      }),
    upcoming: (month?: string) =>
      request<{ month: string; today: string; items: UpcomingCharge[]; total: number; unbudgeted_total: number }>(
        `recurring/upcoming${month ? `?month=${month}` : ''}`
      ),
  },
  networth: {
    get: (months = 12) =>
      request<{
        accounts: NetWorthAccount[];
        /** account balances + what you are still owed */
        assets: number;
        account_assets: number;
        advances_outstanding: number;
        liabilities: number;
        total: number;
        history: { month: string; total: number }[];
      }>(`networth?months=${months}`),
    projection: (months = 6) =>
      request<Projection>(`networth/projection?months=${months}`),
  },
  import: {
    /**
     * Preview never fails just because the bank is unknown: an unrecognized
     * file comes back as `needs_mapping` with a sniffed draft to correct.
     */
    preview: (data: {
      account_id: number;
      file_b64: string;
      adapter?: string;
      profile_id?: number;
      profile?: ImportProfileInput;
    }) =>
      request<ImportPreview | ImportNeedsMapping>('import/preview', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    commit: (data: { account_id: number; import_profile_id?: number | null; rows: ImportRow[] }) =>
      request<ImportResult>('import/commit', { method: 'POST', body: JSON.stringify(data) }),
    sniff: (data: { file_b64: string }) =>
      request<SniffResult & { matched_profile: { id: number; name: string } | null }>('import/sniff', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    profiles: {
      list: () => request<{ profiles: ImportProfile[] }>('import/profiles'),
      create: (data: ImportProfileInput) =>
        request<ImportProfile>('import/profiles', { method: 'POST', body: JSON.stringify(data) }),
      update: (id: number, data: Partial<ImportProfileInput>) =>
        request<ImportProfile>(`import/profiles/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
      remove: (id: number) =>
        request<{ ok: boolean; archived: boolean }>(`import/profiles/${id}`, { method: 'DELETE' }),
    },
  },
  rules: {
    list: () => request<{ rules: Rule[] }>('rules'),
    create: (data: { pattern: string; category_id: number; is_regex?: number; payee_rename?: string | null; priority?: number }) =>
      request<Rule>('rules', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: Partial<Rule>) =>
      request<Rule>(`rules/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    remove: (id: number) => request<{ ok: boolean }>(`rules/${id}`, { method: 'DELETE' }),
    test: (data: { pattern: string; is_regex?: number }) =>
      request<RuleTestResult>('rules/test', { method: 'POST', body: JSON.stringify(data) }),
    reapply: () =>
      request<{ scanned: number; categorized: number; still_uncategorized: number }>('rules/reapply', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
  },
};

export type RecurringItem = {
  id: number;
  name: string;
  kind: 'expense' | 'income' | 'transfer' | 'interest';
  account_id: number;
  account_name: string;
  to_account_id: number | null;
  to_account_name: string | null;
  category_id: number | null;
  category_name: string | null;
  amount: number | null;
  schedule: string;
  start_date: string;
  end_date: string | null;
  auto_post: number;
  budget_exclude: number;
  active: number;
  interest_rate: number | null;
  interest_compound: 'monthly' | 'quarterly' | 'yearly' | null;
  last_posted: string | null;
  next_due: string | null;
  monthly_equivalent: number | null;
};

export type UpcomingCharge = {
  recurring_id: number;
  name: string;
  date: string;
  amount: number; // positive magnitude
  auto_post: number;
  category_name: string | null;
  /** Already reserved by a budget line, so "safe to spend" must not subtract it again. */
  in_budget: boolean;
};

export type SubscriptionSuggestion = {
  payee: string;
  count: number;
  avg_amount: number;
  last_date: string;
  suggested_day: number;
};

export type NetWorthAccount = {
  id: number;
  name: string;
  type: string;
  balance: number;
  interest_rate: number | null;
  interest_compound: 'monthly' | 'quarterly' | 'yearly' | null;
  interest_day: number;
};

export type PeriodCategory = {
  kind: 'income' | 'expense';
  /** null = uncategorised */
  category_id: number | null;
  category_name: string;
  group_name: string;
  /** Positive cents, whichever the kind. */
  total: number;
  count: number;
  /** Same category in the period before; 0 when there is no comparison. */
  previous: number;
  by_month: Record<string, number>;
};

export type PeriodReport = {
  /** Trimmed to the ledger's first month and to today. */
  from: string;
  to: string;
  ledger_start: string | null;
  totals: { income: number; expenses: number };
  /** null when the ledger doesn't reach back far enough to compare fairly. */
  previous: { from: string; to: string; income: number; expenses: number } | null;
  months: { month: string; income: number; expenses: number; full: boolean }[];
  /** Per month, over the full months only; null when there are none. */
  average: { months: number; income: number; expenses: number } | null;
  /** Expenses split into what recurring items claim and the rest; null when the dates cut a month. */
  split: { fixed: number; variable: number } | null;
  categories: PeriodCategory[];
};

/** Which question the payee table is answering: habit size, lump size, or frequency. */
export type PayeeSort = 'spent' | 'biggest' | 'count';

export type PayeeTotal = {
  payee: string;
  spent: number;
  count: number;
  /** Largest single charge from this payee — a habit and a lump rank the same by total. */
  biggest: number;
  last_date: string;
};

export type BudgetRow = {
  category_id: number;
  category_name: string;
  group_name: string;
  /** 'manual' = a target you set; 'recurring' = auto-fed from a recurring item. */
  source: 'manual' | 'recurring';
  scope: 'general' | 'month';
  period: 'monthly' | 'annual';
  target: number;
  /** target normalized to a per-month figure (annual → /12); used for allocation sums. */
  monthly_equivalent: number;
  spent: number;
  projected: number;
  /** "your normal" — trailing-3-month average spend for this category. */
  baseline: number;
  /** recurring items feeding this line (only for source='recurring'). */
  recurring_ids: number[];
};

/** Spend this month in a category with no target. `category_id: null` = uncategorised. */
export type UnbudgetedRow = {
  category_id: number | null;
  category_name: string;
  group_name: string;
  spent: number;
  count: number;
};

/** A category you pay for most months but never gave a target. */
export type HabitRow = {
  category_id: number;
  category_name: string;
  group_name: string;
  /** recency-weighted average per month over `window` months */
  usual: number;
  months_active: number;
  window: number;
  last_month: string | null;
  spent: number;
};

export type BudgetPlan = {
  /** Σ of every target, monthly-equivalent. */
  budgeted: number;
  /** Median income of the full months before this one — NOT a forecast. */
  usual_income: number;
  usual_income_months: { month: string; amount: number }[];
  expected_net: number;
  /** Actuals for the month so far. */
  income: number;
  spent: number;
  actual_net: number;
  /** Forecast end-of-month spend — not shown on the Budget page; the Dashboard uses it. */
  projected_spend: number;
  /** spent − budgeted; positive = over. Equals unbudgeted_spend + overspend − underspend. */
  over_budget: number;
  unbudgeted_spend: number;
  overspend: number;
  underspend: number;
};

export type ImportRowType = 'expense' | 'income' | 'transfer';

export type ImportRow = {
  date: string;
  /** the bank's clearing date, when it differs from `date`. Audit only. */
  booking_date?: string | null;
  amount: number;
  payee: string | null;
  raw_description: string;
  /**
   * Verbatim CSV record this row came from. The dedupe hash is built from it,
   * so commit must send back exactly what preview returned — never edit it.
   */
  source_line: string;
  /** Occurrence index within the whole previewed file — send it back untouched. */
  occurrence: number;
  type: ImportRowType;
  duplicate?: boolean;
  suggested_category_id?: number | null;
  suggested_category?: string | null;
};

export type ImportPreview = {
  needs_mapping?: false;
  adapter: string;
  source:
    | { kind: 'adapter'; id: string; label: string }
    | { kind: 'profile'; id: number | null; name: string };
  /** the saved profile that read the file, to stamp on the committed rows */
  import_profile_id: number | null;
  account: { id: number; name: string };
  rows: ImportRow[];
  /** records this mapping could not read — a footer total, or a wrong mapping */
  issues: ParseIssue[];
  summary: {
    total: number;
    scanned: number;
    unreadable: number;
    duplicates: number;
    new: number;
    withdrawals: number;
    expenses: number;
    income: number;
    auto_categorized: number;
  };
};

export type ParseIssue = { record: number; line: string; reason: string };

// ── generic column-mapping import ──────────────────────────────────────────
// A profile is a bank's CSV format stored as data. Its two halves are not
// equally editable: DIALECT (encoding, delimiter, quote_char, header_row)
// decides what a record's text — and therefore its dedupe hash — is, so the
// API freezes it once the profile has imported rows. Everything else is
// interpretation and stays editable forever. See migration 0015.

export type ImportProfileInput = {
  name: string;
  encoding: 'utf-8' | 'windows-1252' | 'iso-8859-1' | 'utf-16le' | 'utf-16be';
  delimiter: string;
  quote_char: string;
  header_row: number;
  header_signature: string | null;
  col_date: number;
  col_booking_date: number | null;
  date_format: 'iso' | 'dmy' | 'mdy' | 'ymd';
  amount_mode: 'single' | 'debit_credit' | 'sign_column';
  col_amount: number | null;
  col_debit: number | null;
  col_credit: number | null;
  col_sign: number | null;
  sign_out_tokens: string | null;
  decimal_separator: 'auto' | 'comma' | 'dot';
  invert_sign: number;
  col_payee: number | null;
  cols_description: string;
  withdrawal_patterns: string | null;
  account_id: number | null;
};

export type ImportProfile = ImportProfileInput & {
  id: number;
  archived: number;
  /** transactions imported under this profile — non-zero means dialect is frozen */
  row_count?: number;
};

export type ColumnReport = {
  index: number;
  header: string;
  samples: string[];
  non_empty: number;
  date_rate: Record<'iso' | 'dmy' | 'mdy' | 'ymd', number>;
  money_rate: number;
};

export type SniffResult = {
  encoding: string;
  delimiter: string;
  quote_char: string;
  header_row: number;
  header_signature: string | null;
  record_count: number;
  data_rows: number;
  columns: ColumnReport[];
  draft: ImportProfileInput;
  warnings: string[];
};

export type ImportNeedsMapping = SniffResult & {
  needs_mapping: true;
  account: { id: number; name: string };
};

export type ImportResult = {
  imported: number;
  skipped_duplicates: number;
  withdrawals_as_transfers: number;
  auto_categorized: number;
  to_inbox: number;
};
