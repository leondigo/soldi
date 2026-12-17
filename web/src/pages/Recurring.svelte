<script lang="ts">
  import {
    api,
    type Account,
    type Category,
    type CategoryGroup,
    type RecurringItem,
    type SubscriptionSuggestion,
  } from '../lib/api';
  import { viewport } from '../lib/viewport.svelte';
  import { formatCents, parseAmountToCents, todayIso, shortDate } from '../lib/format';

  let items = $state<RecurringItem[]>([]);
  let monthlyExpenses = $state(0);
  let suggestions = $state<SubscriptionSuggestion[]>([]);
  let accounts = $state<Account[]>([]);
  let categories = $state<Category[]>([]);
  let groups = $state<CategoryGroup[]>([]);
  let showInactive = $state(false);
  let error = $state('');
  let notice = $state('');
  let busy = $state(false);
  let showAdd = $state(!viewport.narrow);

  // Add form
  let fKind = $state<'expense' | 'income' | 'transfer' | 'interest'>('expense');
  let fName = $state('');
  let fAccount = $state('');
  let fToAccount = $state('');
  let fCategory = $state('');
  let fAmount = $state('');
  let fFreq = $state<'monthly' | 'yearly' | 'weekly'>('monthly');
  let fDay = $state('1');
  let fMonthDay = $state('01-01');
  let fDow = $state('mon');
  let fStart = $state(todayIso());
  let fAutoPost = $state(true);

  // Account used when tracking a suggestion (defaults to the first current account —
  // suggestions come from bank imports).
  let suggestionAccount = $state('');

  // Inline edit of an existing item (kind + account stay fixed).
  let editingId = $state<number | null>(null);
  let eName = $state('');
  let eAmount = $state('');
  let eFreq = $state<'monthly' | 'yearly' | 'weekly'>('monthly');
  let eDay = $state('1');
  let eMonthDay = $state('01-01');
  let eDow = $state('mon');
  let eCategory = $state('');
  let eStart = $state('');
  let eEnd = $state('');
  let eAutoPost = $state(true);
  const DOWS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const centsToInput = (c: number) =>
    (Math.abs(c) / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const groupName = (id: number) => groups.find((g) => g.id === id)?.name ?? '';

  async function load() {
    error = '';
    try {
      const [res, sug] = await Promise.all([api.recurring.list(showInactive), api.recurring.suggestions()]);
      items = res.items;
      monthlyExpenses = res.monthly_expenses;
      suggestions = sug.suggestions;
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function loadStatic() {
    try {
      const [acc, cat] = await Promise.all([api.accounts.list(), api.categories.list()]);
      accounts = acc;
      categories = cat.categories;
      groups = cat.groups;
      const checking = acc.find((a) => a.type === 'checking') ?? acc[0];
      if (checking) {
        if (!fAccount) fAccount = String(checking.id);
        if (!suggestionAccount) suggestionAccount = String(checking.id);
      }
    } catch (e) {
      error = (e as Error).message;
    }
  }

  loadStatic();
  $effect(() => {
    void showInactive;
    load();
  });

  function schedule(): string {
    if (fFreq === 'monthly') return `monthly:${fDay}`;
    if (fFreq === 'yearly') return `yearly:${fMonthDay}`;
    return `weekly:${fDow}`;
  }

  function humanSchedule(item: RecurringItem): string {
    if (item.kind === 'interest') {
      return `${item.interest_rate ?? '?'}% ${item.interest_compound ?? ''}`.trim();
    }
    const [type, arg] = item.schedule.split(':');
    if (type === 'monthly') return `monthly · day ${arg}`;
    if (type === 'yearly') return `yearly · ${arg!.slice(3)}${'.'}${arg!.slice(0, 2)}.`;
    return `weekly · ${arg}`;
  }

  function startEdit(item: RecurringItem) {
    editingId = item.id;
    eName = item.name;
    eAmount = item.amount != null ? centsToInput(item.amount) : '';
    const [type, arg] = item.schedule.split(':');
    eFreq = (type as typeof eFreq) ?? 'monthly';
    eDay = type === 'monthly' ? (arg ?? '1') : '1';
    eMonthDay = type === 'yearly' ? (arg ?? '01-01') : '01-01';
    eDow = type === 'weekly' ? (arg ?? 'mon') : 'mon';
    eCategory = item.category_id != null ? String(item.category_id) : '';
    eStart = item.start_date;
    eEnd = item.end_date ?? '';
    eAutoPost = item.auto_post === 1;
  }

  function editSchedule(): string {
    if (eFreq === 'monthly') return `monthly:${eDay}`;
    if (eFreq === 'yearly') return `yearly:${eMonthDay}`;
    return `weekly:${eDow}`;
  }

  async function saveEdit(item: RecurringItem) {
    error = '';
    const data: Record<string, unknown> = {
      name: eName.trim(),
      start_date: eStart,
      end_date: eEnd ? eEnd : null,
      auto_post: eAutoPost ? 1 : 0,
    };
    if (item.kind !== 'interest') {
      data.schedule = editSchedule();
      let amt: number;
      try {
        amt = Math.abs(parseAmountToCents(eAmount));
      } catch {
        error = 'Amount must look like 9,99';
        return;
      }
      data.amount = item.kind === 'expense' ? -amt : amt;
      if (item.kind !== 'transfer') data.category_id = eCategory ? Number(eCategory) : null;
    }
    try {
      await api.recurring.update(item.id, data);
      editingId = null;
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function add(e: SubmitEvent) {
    e.preventDefault();
    error = '';
    const data: Record<string, unknown> = {
      name: fName.trim(),
      kind: fKind,
      account_id: Number(fAccount),
      start_date: fStart,
      auto_post: fAutoPost ? 1 : 0,
      schedule: schedule(),
    };
    if (fKind !== 'interest') {
      let amount: number;
      try {
        amount = Math.abs(parseAmountToCents(fAmount));
      } catch {
        error = 'Amount must look like 9,99';
        return;
      }
      data.amount = fKind === 'expense' ? -amount : amount;
      if (fKind === 'transfer') data.to_account_id = fToAccount ? Number(fToAccount) : null;
      if (fCategory && fKind !== 'transfer') data.category_id = Number(fCategory);
    }
    try {
      await api.recurring.create(data);
      fName = '';
      fAmount = '';
      await load();
    } catch (e2) {
      error = (e2 as Error).message;
    }
  }

  // Track a detected subscription as an EXPECTED item (auto_post=0): the real
  // transaction keeps arriving via CSV import — posting it too would double-count.
  async function track(s: SubscriptionSuggestion) {
    busy = true;
    error = '';
    try {
      await api.recurring.create({
        name: s.payee,
        kind: 'expense',
        account_id: Number(suggestionAccount),
        amount: -s.avg_amount,
        schedule: `monthly:${Math.min(s.suggested_day, 28)}`,
        start_date: todayIso(),
        auto_post: 0,
      });
      notice = `Tracking "${s.payee}" (~${formatCents(s.avg_amount)}/month, expected — not auto-posted).`;
      await load();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  // Dismiss a suggestion. Not permanent — "Run engine now" rescans and brings
  // every dismissed payee back (see migration 0011).
  async function dismiss(s: SubscriptionSuggestion) {
    error = '';
    try {
      await api.recurring.dismissSuggestion(s.payee);
      suggestions = suggestions.filter((x) => x.payee !== s.payee);
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function toggleActive(item: RecurringItem) {
    try {
      await api.recurring.update(item.id, { active: item.active ? 0 : 1 });
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function toggleBudget(item: RecurringItem) {
    try {
      await api.recurring.update(item.id, { budget_exclude: item.budget_exclude ? 0 : 1 });
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function remove(item: RecurringItem) {
    if (!confirm(`Delete "${item.name}"? (Items that already posted transactions are paused instead.)`)) return;
    try {
      const r = await api.recurring.remove(item.id);
      notice = r.archived ? `"${item.name}" has posted transactions — paused instead of deleted.` : '';
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function runNow() {
    busy = true;
    error = '';
    try {
      const r = await api.recurring.run();
      notice =
        `Engine run: ${r.posted} posted, ${r.skipped} already existed.` +
        (r.dismissals_cleared > 0 ? ` Rescanned — ${r.dismissals_cleared} dismissed suggestion(s) back.` : '');
      await load();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  const activeCount = $derived(items.filter((i) => i.active).length);
</script>

<div class="page-head">
  <h1>Recurring</h1>
  <span class="spacer"></span>
  {#if viewport.narrow}
    <button class="ghost" class:active={showAdd} onclick={() => (showAdd = !showAdd)} data-tour="recurring-add">＋ add</button>
  {/if}
  <button class="ghost" onclick={runNow} disabled={busy} title="The daily cron does this automatically">Run now</button>
</div>

{#if error}<p class="error">{error}</p>{/if}
{#if notice}<p class="muted">{notice}</p>{/if}

<div class="tiles">
  <div class="tile">
    <div class="label">Subscriptions / month</div>
    <div class="value">{formatCents(monthlyExpenses)}</div>
  </div>
  <div class="tile">
    <div class="label">Active items</div>
    <div class="value">{activeCount}</div>
  </div>
</div>

{#if suggestions.length > 0}
  <div class="card" data-tour="recurring-suggestions">
    <div class="section-head">
      <div class="section-head"><h2>Looks recurring</h2></div>
      <span class="spacer"></span>
      <label class="row" style="gap: 0.3rem; font-size: 0.85rem;">
        account
        <select bind:value={suggestionAccount}>
          {#each accounts as a (a.id)}<option value={String(a.id)}>{a.name}</option>{/each}
        </select>
      </label>
    </div>
    <table class="data stack sugg">
      <thead>
        <tr><th>Payee</th><th class="num">~Amount</th><th class="num">Seen</th><th>Last</th><th></th></tr>
      </thead>
      <tbody>
        {#each suggestions as s (s.payee)}
          <tr>
            <td class="c-payee">{s.payee}</td>
            <td class="num c-amt">{formatCents(s.avg_amount)}</td>
            <td class="num muted c-seen">{s.count}×</td>
            <td class="muted c-last">{shortDate(s.last_date)}</td>
            <td class="actions c-act" style="white-space: nowrap; text-align: right;">
              <button class="ghost" disabled={busy} onclick={() => track(s)}>Track</button>
              <button
                class="ghost"
                disabled={busy}
                title="Dismiss — comes back next time you run the engine"
                aria-label="Dismiss suggestion"
                onclick={() => dismiss(s)}>✕</button>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}

{#if showAdd}
<div class="card" data-tour="recurring-form">
  <form class="row" onsubmit={add}>
    <select bind:value={fKind}>
      <option value="expense">expense</option>
      <option value="income">income</option>
      <option value="transfer">transfer</option>
      <option value="interest">interest</option>
    </select>
    <input type="text" bind:value={fName} placeholder={fKind === 'interest' ? 'e.g. Savings interest' : 'e.g. Netflix / Rent / Salary'} required style="flex: 1; min-width: 9rem;" />
    <select bind:value={fAccount} required>
      {#each accounts as a (a.id)}<option value={String(a.id)}>{a.name}</option>{/each}
    </select>
    {#if fKind === 'transfer'}
      <span class="muted">→</span>
      <select bind:value={fToAccount} required>
        <option value="">to…</option>
        {#each accounts as a (a.id)}<option value={String(a.id)}>{a.name}</option>{/each}
      </select>
    {/if}
    {#if fKind !== 'interest'}
      <input type="text" bind:value={fAmount} placeholder="9,99" required style="width: 6rem;" inputmode="decimal" />
      <select bind:value={fFreq}>
        <option value="monthly">monthly</option>
        <option value="yearly">yearly</option>
        <option value="weekly">weekly</option>
      </select>
      {#if fFreq === 'monthly'}
        <label class="row" style="gap: 0.25rem;">day <input type="number" bind:value={fDay} min="1" max="31" style="width: 4rem;" /></label>
      {:else if fFreq === 'yearly'}
        <input type="text" bind:value={fMonthDay} placeholder="MM-DD" pattern="\d{2}-\d{2}" style="width: 5.5rem;" title="MM-DD, e.g. 03-15" />
      {:else}
        <select bind:value={fDow}>
          {#each ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as d}<option value={d}>{d}</option>{/each}
        </select>
      {/if}
      {#if fKind !== 'transfer'}
        <select bind:value={fCategory}>
          <option value="">— category —</option>
          {#each categories.filter((c) => c.kind === (fKind === 'income' ? 'income' : 'expense')) as c (c.id)}
            <option value={String(c.id)}>{groupName(c.group_id)} / {c.name}</option>
          {/each}
        </select>
      {/if}
    {:else}
      <span class="muted" style="font-size: 0.85rem;">from the account's rate</span>
    {/if}
    <input type="date" bind:value={fStart} required style="width: 10rem;" title="Start date" />
    <label class="row" style="gap: 0.3rem;" title="Off = expected only (it already arrives via bank import); used for projection and the overview, never posted.">
      <input type="checkbox" bind:checked={fAutoPost} />
      auto-post
    </label>
    <button class="primary" type="submit">Add</button>
  </form>
</div>
{/if}

<div class="card">
  <div class="section-head">
    <div class="section-head"><h2>All recurring items</h2></div>
    <span class="spacer"></span>
    <label class="row" style="gap: 0.3rem;">
      <input type="checkbox" bind:checked={showInactive} />
      Show paused
    </label>
  </div>
  {#if items.length === 0}
    <p class="muted">Nothing recurring yet</p>
  {:else}
    <div class="scroll-x">
      <table class="data stack items">
        <thead>
          <tr>
            <th>Name</th><th class="c-kind">Kind</th><th>Account</th><th>Schedule</th>
            <th class="num">Amount</th><th class="num">/month</th>
            <th>Next due</th><th>Last posted</th><th>Mode</th><th></th>
          </tr>
        </thead>
        <tbody>
          {#each items as item (item.id)}
            <tr style={item.active ? '' : 'opacity: 0.5;'}>
              <td class="c-name">
                {item.name}
                {#if item.category_name}<span class="muted"> · {item.category_name}</span>{/if}
              </td>
              <td class="muted c-kind">{item.kind}</td>
              <td class="muted c-acct">
                {item.account_name}{#if item.to_account_name}&nbsp;→ {item.to_account_name}{/if}
              </td>
              <td class="muted c-sched">{humanSchedule(item)}</td>
              <td class="num c-amt" class:pos={(item.amount ?? 0) > 0}>
                {item.amount === null ? 'computed' : formatCents(item.amount)}
              </td>
              <td class="num muted c-permo">
                {item.monthly_equivalent === null ? '—' : formatCents(item.monthly_equivalent)}
              </td>
              <td class="muted c-next">{item.next_due ? shortDate(item.next_due) : '—'}</td>
              <td class="muted c-last">{item.last_posted ? shortDate(item.last_posted) : 'never'}</td>
              <td class="c-mode">
                {#if item.auto_post}
                  <span class="badge">auto</span>
                {:else}
                  <span class="badge expected" title="Expected via bank import — projection only, never posted">expected</span>
                {/if}
                {#if item.kind === 'expense' && item.category_id != null}
                  {#if item.budget_exclude}
                    <button class="badge ghost" title="Not counted in the monthly budget — click to include" onclick={() => toggleBudget(item)}>off-budget</button>
                  {:else}
                    <button class="badge ghost" title="Auto-fills the monthly budget for its category — click to exclude" onclick={() => toggleBudget(item)}>in budget</button>
                  {/if}
                {/if}
              </td>
              <td class="actions c-act" style="white-space: nowrap; text-align: right;">
                <button class="ghost" onclick={() => (editingId === item.id ? (editingId = null) : startEdit(item))} title="Edit" aria-label="Edit">✎</button>
                <button class="ghost" onclick={() => toggleActive(item)} title={item.active ? 'Pause' : 'Resume'} aria-label={item.active ? 'Pause' : 'Resume'}>{item.active ? '⊘' : '↺'}</button>
                <button class="ghost" onclick={() => remove(item)} title="Delete" aria-label="Delete">✕</button>
              </td>
            </tr>
            {#if editingId === item.id}
              <tr class="edit-row expand">
                <td colspan="10">
                  <div class="row" style="gap: 0.5rem; flex-wrap: wrap;">
                    <span class="muted" style="font-size: 0.85rem;">{item.kind} · {item.account_name}</span>
                    <input type="text" bind:value={eName} placeholder="name" style="flex: 1; min-width: 8rem;" />
                    {#if item.kind !== 'interest'}
                      <input type="text" bind:value={eAmount} inputmode="decimal" placeholder="9,99" style="width: 6rem;" />
                      <select bind:value={eFreq}>
                        <option value="monthly">monthly</option>
                        <option value="yearly">yearly</option>
                        <option value="weekly">weekly</option>
                      </select>
                      {#if eFreq === 'monthly'}
                        <label class="row" style="gap: 0.25rem;">day <input type="number" bind:value={eDay} min="1" max="31" style="width: 4rem;" /></label>
                      {:else if eFreq === 'yearly'}
                        <input type="text" bind:value={eMonthDay} placeholder="MM-DD" style="width: 5.5rem;" />
                      {:else}
                        <select bind:value={eDow}>{#each DOWS as d}<option value={d}>{d}</option>{/each}</select>
                      {/if}
                      {#if item.kind !== 'transfer'}
                        <select bind:value={eCategory}>
                          <option value="">— category —</option>
                          {#each categories.filter((c) => c.kind === (item.kind === 'income' ? 'income' : 'expense')) as c (c.id)}
                            <option value={String(c.id)}>{groupName(c.group_id)} / {c.name}</option>
                          {/each}
                        </select>
                      {/if}
                    {/if}
                    <label class="row" style="gap: 0.25rem;" title="Start date">from <input type="date" bind:value={eStart} style="width: 9.5rem;" /></label>
                    <label class="row" style="gap: 0.25rem;" title="End date (optional)">until <input type="date" bind:value={eEnd} style="width: 9.5rem;" /></label>
                    <label class="row" style="gap: 0.3rem;" title="Off = expected only (arrives via bank import)"><input type="checkbox" bind:checked={eAutoPost} /> auto-post</label>
                    <button class="primary" onclick={() => saveEdit(item)}>Save</button>
                    <button class="ghost" onclick={() => (editingId = null)}>Cancel</button>
                  </div>
                </td>
              </tr>
            {/if}
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  .badge {
    font-size: 0.72rem;
    padding: 0.1rem 0.4rem;
    border-radius: 6px;
    background: var(--grey-100);
    color: var(--ink-2);
  }
  .badge.expected {
    background: var(--grey-200);
  }
  tr.edit-row td {
    background: var(--grey-100);
    padding: 0.6rem 0.5rem;
  }
  /* Upright tablet: the table runs ~50px past the screen; Kind is the one
     column the amount's sign already says, so it goes first (the phone hides it too). */
  @media (max-width: 900px) {
    table.items .c-kind { display: none; }
  }
  @media (max-width: 640px) {
    table.sugg tr {
      grid-template-columns: 1fr auto;
      grid-template-areas:
        'payee amt'
        'seen act';
    }
    table.sugg td.c-payee { grid-area: payee; }
    table.sugg td.c-amt { grid-area: amt; }
    table.sugg td.c-seen { grid-area: seen; font-size: 0.82rem; text-align: left; }
    table.sugg td.c-seen::after { content: ' seen'; }
    table.sugg td.c-last { display: none; }
    table.sugg td.c-act { grid-area: act; justify-content: flex-end; }

    /* Name and amount, then schedule and monthly cost, then where it posts and
       when next, then mode and tools. Kind is implied by the sign; last-posted
       is audit, not planning. */
    table.items tr {
      grid-template-columns: 1fr auto;
      grid-template-areas:
        'name amt'
        'sched next'
        'mode act';
    }
    table.items td.c-name { grid-area: name; }
    table.items td.c-amt { grid-area: amt; }
    table.items td.c-sched { grid-area: sched; font-size: 0.82rem; }
    table.items td.c-permo, table.items td.c-acct { display: none; }
    table.items td.c-next { grid-area: next; font-size: 0.82rem; text-align: right; }
    table.items td.c-next::before { content: 'next '; }
    table.items td.c-kind, table.items td.c-last { display: none; }
    table.items td.c-mode { grid-area: mode; }
    table.items td.c-act { grid-area: act; justify-content: flex-end; white-space: normal !important; }
    table.items tr.edit-row td { padding: 0.5rem; }
  }
</style>
