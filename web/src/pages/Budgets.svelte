<script lang="ts">
  import { api, type BudgetRow, type BudgetPlan, type Category, type CategoryGroup, type UnbudgetedRow, type HabitRow } from '../lib/api';
  import { formatCents, formatEuros, parseAmountToCents, currentMonth, monthLabel, addMonths } from '../lib/format';
  import { tick } from 'svelte';
  import BudgetLine from '../lib/BudgetLine.svelte';
  import { viewport } from '../lib/viewport.svelte';

  let month = $state(currentMonth());
  let rows = $state<BudgetRow[]>([]);
  let unbudgeted = $state<UnbudgetedRow[]>([]);
  let habits = $state<HabitRow[]>([]);
  let plan = $state<BudgetPlan | null>(null);
  let categories = $state<Category[]>([]);
  let groups = $state<CategoryGroup[]>([]);
  let error = $state('');
  let notice = $state('');

  // Add/edit target form state
  let editCategory = $state<number | null>(null);
  let editAmount = $state('');
  let editScope = $state<'general' | 'month'>('general');
  let editPeriod = $state<'monthly' | 'annual'>('monthly');
  let addCategory = $state('');

  /** Inside a sum only the result carries the €. */
  const bare = (c: number) => formatCents(c).replace('\u00a0€', '');

  const groupName = (id: number) => groups.find((g) => g.id === id)?.name ?? '';

  async function load() {
    error = '';
    try {
      const res = await api.budgets.list(month);
      rows = res.budgets;
      unbudgeted = res.unbudgeted;
      habits = res.habits;
      plan = res.plan;
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function loadStatic() {
    try {
      const cat = await api.categories.list();
      categories = cat.categories.filter((c) => c.kind === 'expense');
      groups = cat.groups;
    } catch (e) {
      error = (e as Error).message;
    }
  }

  loadStatic();
  $effect(() => {
    void month;
    notice = '';
    editCategory = null;
    addCategory = '';
    load();
  });

  const isCurrentOrFuture = $derived(month >= currentMonth());

  // Committed = auto-fed from recurring items; tracked = the manual targets you watch.
  const recurringRows = $derived(rows.filter((b) => b.source === 'recurring'));
  const manualRows = $derived(rows.filter((b) => b.source === 'manual'));

  /** Start the "set a target" form for a category, pre-filled with its usual spend. */
  let addRowEl = $state<HTMLDivElement | undefined>();
  async function startAdd(categoryId: number, usual: number) {
    editCategory = null;
    addCategory = String(categoryId);
    editAmount = usual > 0 ? String(Math.ceil(usual / 500) * 5) : '';
    editScope = 'general';
    editPeriod = 'monthly';
    // The form lives in the Tracked card, usually a screen above the button that
    // was just pressed: without this the click looked like it did nothing.
    await tick();
    addRowEl?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    addRowEl?.querySelector('input')?.focus({ preventScroll: true });
  }

  // ---- The tracked card as a whole ------------------------------------------
  const tally = $derived.by(() => {
    let over = 0, close = 0, spent = 0, target = 0;
    for (const b of manualRows) {
      const st = flowState(b);
      if (st === 'over') over++;
      else if (st === 'warn') close++;
      spent += b.spent;
      target += b.monthly_equivalent;
    }
    return { over, close, fine: manualRows.length - over - close, spent, target };
  });

  // One picture of the whole card (phase 10 ruled out sixteen little meters): every
  // line's distance from its target on ONE euro scale. It is the only view (TODO 9.6):
  // the figures and the target editor are inside each row.
  // What needs attention comes first: over, then close to the target, then the rest.
  type Variance = { b: BudgetRow; st: FlowState; diff: number };
  const RANK = { over: 0, warn: 1, ok: 2 };
  const variance = $derived.by((): Variance[] =>
    manualRows
      .map((b) => ({ b, st: flowState(b), diff: b.spent - b.monthly_equivalent }))
      .sort((x, y) => RANK[x.st] - RANK[y.st] || y.diff - x.diff)
  );
  const varMaxOver = $derived(Math.max(0, ...variance.map((v) => v.diff)));
  const varMaxUnder = $derived(Math.max(0, ...variance.map((v) => -v.diff)));
  // Where zero sits, as a % from the left. Wide screen: room on each side in
  // proportion to need, figures in their own column. Phone: dead centre, because the
  // figure is written on the side the bar leaves empty, and both sides must fit it.
  const varSpan = $derived(
    Math.max(1, viewport.narrow ? 2 * Math.max(varMaxOver, varMaxUnder) : varMaxOver + varMaxUnder)
  );
  const varZero = $derived(viewport.narrow ? 50 : (varMaxUnder / varSpan) * 100);

  type FlowState = 'ok' | 'warn' | 'over';
  // Meters always run against the monthly-equivalent: an annual target is a
  // twelfth per month, so 1/12 is the line the month is actually judged against.
  function flowState(b: BudgetRow): FlowState {
    if (b.spent > b.monthly_equivalent) return 'over';
    if (b.spent > b.monthly_equivalent * 0.8) return 'warn';
    return 'ok';
  }

  /** Open a row (figures + target editor), or close it if it is already open. */
  function toggleRow(b: BudgetRow) {
    if (editCategory === b.category_id) {
      editCategory = null;
      return;
    }
    addCategory = ''; // both forms share the edit state
    editCategory = b.category_id;
    // The raw target is what you typed (annual figure for annual targets), not the twelfth.
    editAmount = b.target > 0 ? (b.target / 100).toFixed(2).replace('.', ',') : '';
    editScope = b.scope;
    editPeriod = b.period;
  }

  function removeTarget(b: BudgetRow) {
    const what = b.scope === 'month' ? `this month's target for ${b.category_name}` : `the target for ${b.category_name}`;
    if (!confirm(`Remove ${what}?`)) return;
    editAmount = '';
    editPeriod = b.period;
    return saveTarget(b.category_id, b.scope);
  }

  async function saveTarget(categoryId: number, scope: 'general' | 'month') {
    let amount: number;
    try {
      amount = editAmount.trim() === '' ? 0 : Math.abs(parseAmountToCents(editAmount));
    } catch {
      error = 'Target must look like 250 or 24,90 (empty removes it)';
      return;
    }
    error = '';
    try {
      // Switching a this-month override back to "every month" must drop the override,
      // otherwise it keeps winning and the change looks like it did nothing.
      if (scope === 'general' && rows.some((b) => b.category_id === categoryId && b.scope === 'month')) {
        await api.budgets.set(month, categoryId, 0, 'month');
      }
      // Only general targets carry a period — a this-month override is that month's figure.
      await api.budgets.set(month, categoryId, amount, scope, scope === 'general' ? editPeriod : 'monthly');
      editCategory = null;
      addCategory = '';
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function excludeRecurring(b: BudgetRow) {
    error = '';
    try {
      await Promise.all(b.recurring_ids.map((id) => api.recurring.update(id, { budget_exclude: 1 })));
      notice = `${b.category_name} won't auto-fill the budget anymore (change it back on the Recurring screen).`;
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  const budgetedIds = $derived(new Set(rows.map((b) => b.category_id)));
</script>

<div class="page-head">
  <button class="ghost" onclick={() => (month = addMonths(month, -1))} aria-label="Previous month">←</button>
  <h1>{monthLabel(month)}</h1>
  <button class="ghost" onclick={() => (month = addMonths(month, 1))} aria-label="Next month">→</button>
  {#if month !== currentMonth()}
    <button class="ghost" onclick={() => (month = currentMonth())}>Today</button>
  {/if}
</div>

{#if error}<p class="error">{error}</p>{/if}
{#if notice}<p class="muted">{notice}</p>{/if}

<!-- ===== One answer: how much is left. No forecast. Below it the month as one sum. ===== -->
{#if plan}
  {@const over = plan.over_budget > 0}
  <div class="card plan">
    <div class="answer">
      <strong class:neg={over} class:pos={!over}>{formatCents(Math.abs(plan.over_budget))}</strong>
      <span>{over ? 'over budget' : isCurrentOrFuture ? 'left' : 'under budget'}</span>
    </div>
    <BudgetLine spent={plan.spent} budget={plan.budgeted} />
    <div class="sum" aria-label={`Earned ${formatCents(plan.income)} minus spent ${formatCents(plan.spent)} is ${formatCents(plan.actual_net)}`}>
      <span><strong>{bare(plan.income)}</strong><small>earned</small></span>
      <i>−</i>
      <span><strong>{bare(plan.spent)}</strong><small>spent</small></span>
      <i>=</i>
      <span><strong class:neg={plan.actual_net < 0} class:pos={plan.actual_net > 0}>{formatCents(plan.actual_net)}</strong><small>net</small></span>
    </div>
  </div>
{/if}

<!-- ===== Tracked spending: manual targets — the categories a meter is actually for ===== -->
<div class="card">
  <div class="section-head">
    <h2>Tracked spending</h2>
    {#if manualRows.length > 0}
      <span class="tally t-small">
        {#if tally.over > 0}<span class="neg">{tally.over} over</span>{/if}
        {#if tally.close > 0}<span class="ink">{tally.close} close</span>{/if}
        <span class="muted">{tally.fine} on track</span>
      </span>
    {/if}
  </div>
  {#if !plan}
    <!-- still loading: don't claim there are no targets -->
  {:else if manualRows.length === 0}
    <p class="muted">No targets yet</p>
  {:else}
    <!-- Over to the right in red, unspent to the left in grey, one scale. -->
    <div class="variance">
      {#each variance as { b, st, diff } (b.category_id)}
        {@const isOpen = editCategory === b.category_id}
        <button class="var-row" class:open={isOpen} aria-expanded={isOpen} onclick={() => toggleRow(b)}>
          <span class="var-name">{b.category_name}</span>
          <span class="var-lane">
            <span class="var-zero" style={`left: ${varZero}%`}></span>
            {#if diff > 0}
              <span class="var-bar over" style={`left: ${varZero}%; width: ${(diff / varSpan) * 100}%`}></span>
            {:else if diff < 0}
              <span class="var-bar under" style={`right: ${100 - varZero}%; width: ${(-diff / varSpan) * 100}%`}></span>
            {/if}
          </span>
          <span class="var-val state {st}" class:right={diff <= 0}>{(viewport.narrow ? formatEuros : formatCents)(Math.abs(diff))} {diff > 0 ? 'over' : 'left'}</span>
        </button>
        {#if isOpen}
          <div class="var-detail">
            <div class="facts">
              <span><strong>{formatCents(b.spent)}</strong> spent</span>
              <span><strong>{formatCents(b.monthly_equivalent)}</strong> target{#if b.period === 'annual'}{` (${formatCents(b.target)} a year)`}{:else if b.scope === 'month'}{' (this month only)'}{/if}</span>
              <a href={`#/transactions?category=${b.category_id}&month=${month}`}>transactions →</a>
            </div>
            {#if b.baseline > b.monthly_equivalent}
              <!-- Shown only when it exceeds the target: the figure leaves recurring items
                   out, so on rent it would read 0 €. A mean, not the median "usual",
                   because a target has to cover the lumpy months too. -->
              <p class="t-small">You spend <strong class="neg">{formatCents(b.baseline)}</strong> a month on average (last 3 months), more than this target.</p>
            {/if}
            <form class="edit" onsubmit={(e) => { e.preventDefault(); saveTarget(b.category_id, editScope); }}>
              <input type="text" aria-label={`Target for ${b.category_name}`} bind:value={editAmount} inputmode="decimal" />
              {#if editScope === 'general'}
                <select bind:value={editPeriod} aria-label="Per month or per year">
                  <option value="monthly">per month</option>
                  <option value="annual">per year</option>
                </select>
              {/if}
              <select bind:value={editScope} aria-label="How long this target applies">
                <option value="general">every month</option>
                <option value="month">this month only</option>
              </select>
              <button class="primary" type="submit">Save</button>
              <button class="ghost" type="button" onclick={() => removeTarget(b)}>remove</button>
            </form>
          </div>
        {/if}
      {/each}
      <div class="var-total">
        <span>Total</span>
        <span class="muted of">{formatCents(tally.spent)} of {formatCents(tally.target)}</span>
        <strong class:neg={tally.spent > tally.target}>{formatCents(Math.abs(tally.target - tally.spent))} {tally.spent > tally.target ? 'over' : 'left'}</strong>
      </div>
    </div>
  {/if}

  <div class="row" style="margin-top: 0.9rem;" bind:this={addRowEl} data-tour="budget-add">
    <select bind:value={addCategory} onchange={() => { editCategory = null; editAmount = ''; editScope = 'general'; editPeriod = 'monthly'; }}>
      <option value="">— add a target for… —</option>
      {#each categories.filter((c) => !budgetedIds.has(c.id)) as c (c.id)}
        <option value={String(c.id)}>{groupName(c.group_id)} / {c.name}</option>
      {/each}
    </select>
    {#if addCategory}
      <select bind:value={editScope} title="How long this target applies">
        <option value="general">every month</option>
        <option value="month">this month only</option>
      </select>
      {#if editScope === 'general'}
        <select bind:value={editPeriod} title="Is the figure you're typing per month or per year?">
          <option value="monthly">per month</option>
          <option value="annual">per year</option>
        </select>
      {/if}
      <input type="text" bind:value={editAmount} placeholder="Target (e.g. 250)" style="width: 8rem;" inputmode="decimal"
        onkeydown={(e) => e.key === 'Enter' && saveTarget(Number(addCategory), editScope)} />
      <button class="primary" onclick={() => saveTarget(Number(addCategory), editScope)}>Set target</button>
    {/if}
  </div>
</div>

<!-- ===== Committed: auto-fed from the Recurring tab — a line each, no meter ===== -->
{#if recurringRows.length > 0}
  <div class="card">
    <div class="section-head"><h2>Committed <span class="t-sub">— recurring</span></h2></div>
    <table class="data stack comm">
      <thead><tr><th>Category</th><th class="num">Amount</th><th class="num">Posted</th><th></th></tr></thead>
      <tbody>
        {#each recurringRows as b (b.category_id)}
          <tr>
            <td class="c-cat">
              <a style="color: inherit;" href={`#/transactions?category=${b.category_id}&month=${month}`} title={b.group_name}>{b.category_name}</a>
            </td>
            <td class="num c-amt">{formatCents(b.target)}</td>
            <td class="num c-posted">
              {#if b.spent > 0}{formatCents(b.spent)} <span class="ok" title="posted">✓</span>
              {:else}<span class="muted">due</span>{/if}
            </td>
            <td class="c-act" style="text-align: right;">
              <button class="ghost" onclick={() => excludeRecurring(b)} title="Stop this recurring item feeding the budget">exclude</button>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}

<!-- ===== Habits with no target: looks BACKWARD over 6 months. A standing cost
     shows up here even in a month you haven't paid it yet. ===== -->
{#if habits.length > 0}
  <div class="card">
    <div class="section-head"><h2>Regular, no target</h2></div>
    {#each habits as h (h.category_id)}
      <div class="habit">
        <a class="habit-name" href={`#/transactions?category=${h.category_id}&month=${month}`} title={h.group_name}>{h.category_name}</a>
        <span class="habit-note">
          {h.months_active} of {h.window} months · <strong>{formatCents(h.usual)}</strong>/mo
          {#if h.spent > 0}<span class="muted">· {formatCents(h.spent)} this month</span>{/if}
        </span>
        <button class="ghost" onclick={() => startAdd(h.category_id, h.usual)}>Set target…</button>
      </div>
    {/each}
  </div>
{/if}

<!-- ===== What you actually spent outside the plan this month ===== -->
{#if unbudgeted.length > 0 && plan}
  <div class="card">
    <div class="section-head">
      <h2>Outside the budget <span class="t-sub">— {formatCents(plan.unbudgeted_spend)} in {unbudgeted.length} {unbudgeted.length === 1 ? 'category' : 'categories'}</span></h2>
    </div>
    <table class="data stack unb">
      <thead>
        <tr><th>Category</th><th class="num">Spent</th><th class="num">Tx</th><th></th></tr>
      </thead>
      <tbody>
        {#each unbudgeted as u (u.category_id ?? 'uncat')}
          <tr>
            <td class="c-cat">
              {#if u.category_id == null}
                <a style="color: inherit;" href="#/inbox">Uncategorised</a>
              {:else}
                <a style="color: inherit;" href={`#/transactions?category=${u.category_id}&month=${month}`} title={u.group_name}>{u.category_name}</a>
              {/if}
            </td>
            <td class="num c-amt">{formatCents(u.spent)}</td>
            <td class="num muted c-count">{u.count}</td>
            <td class="c-act" style="text-align: right;">
              {#if u.category_id != null}
                <button class="ghost" onclick={() => startAdd(u.category_id!, 0)}>Set target…</button>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}

<style>
  /* The answer, and the hairline under it. */
  .answer { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.2rem 0.6rem; margin-bottom: 0.6rem; }
  .answer strong { font-size: var(--text-2xl); line-height: var(--leading-tight); font-variant-numeric: tabular-nums; letter-spacing: var(--tracking-tight); }
  .facts { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.2rem 1.4rem; margin-top: 0.6rem; font-size: 0.86rem; color: var(--ink-2); }
  .facts strong { color: var(--ink); font-variant-numeric: tabular-nums; }
  /* earned − spent = net, always on one line: the type follows the room it has. */
  .plan { container-type: inline-size; }
  .sum { display: flex; align-items: flex-start; gap: 0.45em; margin-top: var(--space-7); font-size: clamp(0.8rem, 5cqw, 1.15rem); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .sum strong, .sum small { display: block; }
  .sum strong { font-weight: var(--weight-black); line-height: 1.2; }
  .sum small { font-size: var(--text-small); color: var(--muted); }
  .sum i { font-style: normal; line-height: 1.2; color: var(--muted); }

  /* Habit call-out rows */
  .habit { display: grid; grid-template-columns: minmax(120px, 200px) 1fr auto; gap: 0.6rem; align-items: baseline; padding: 0.3rem 0; }
  .habit-name { color: inherit; font-size: 0.92rem; }
  .habit-note { font-size: 0.82rem; color: var(--muted); }
  .habit-note strong { color: var(--ink-2); font-variant-numeric: tabular-nums; }
  @media (max-width: 720px) {
    .habit { grid-template-columns: 1fr auto; }
    .habit-note { grid-column: 1 / -1; order: 3; }
  }

  .pos { color: var(--good); }
  .neg { color: var(--bad); }

  .tally { display: inline-flex; gap: var(--space-5); }
  /* The picture: one shared scale, zero where the target is. */
  .var-row {
    display: grid;
    grid-template-columns: minmax(6rem, 13rem) 1fr 8.5rem;
    gap: 0.6rem;
    align-items: center;
    width: 100%;
    background: none;
    border-radius: 0;
    text-align: left;
    text-transform: none;
    padding: 0.35rem 0;
    font-size: 0.9rem;
  }
  .var-row:hover { background: var(--grey-100); }
  .var-row.open .var-name { font-weight: var(--weight-black); }
  .var-detail { padding: 0 0 1rem; margin-bottom: 0.4rem; border-bottom: var(--border-thin); }
  .var-detail .facts { margin-top: 0.2rem; }
  .var-detail p { margin: 0.3rem 0 0; }
  .edit { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; margin-top: 0.7rem; }
  .edit input { width: 6.5rem; }
  .var-total { display: flex; gap: 1rem; align-items: baseline; justify-content: space-between; border-top: 2px solid var(--ink); margin-top: 0.4rem; padding-top: 0.5rem; font-size: 0.9rem; font-variant-numeric: tabular-nums; }
  .var-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .var-lane { position: relative; height: 14px; }
  .var-zero { position: absolute; top: -3px; bottom: -3px; width: 2px; margin-left: -1px; background: var(--ink); }
  .var-bar { position: absolute; top: 0; bottom: 0; min-width: 2px; }
  .var-bar.over { background: var(--bad); border-radius: 0 4px 4px 0; }
  .var-bar.under { background: var(--grey-300); border-radius: 4px 0 0 4px; }
  .var-val { text-align: right; font-variant-numeric: tabular-nums; font-size: 0.82rem; color: var(--ink-2); white-space: nowrap; }
  @media (max-width: 640px) {
    /* One line: name, then the lane with the figure written on its empty side. */
    .var-row { grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: 0.5rem; min-height: 40px; padding: 0.3rem 0; }
    .var-lane, .var-val { grid-area: 1 / 2; }
    .var-lane { height: 16px; }
    .var-val { width: 50%; justify-self: start; padding-right: 0.45rem; text-align: right; font-size: 0.78rem; }
    .var-val.right { justify-self: end; padding: 0 0 0 0.45rem; text-align: left; }
    .var-total .of { display: none; }
    .edit input, .edit select { flex: 1 1 calc(50% - 0.4rem); width: auto; min-width: 0; }
    .edit button { min-height: 44px; }
    .edit .primary { flex: 1; }
  }
  .state.over { color: var(--bad); font-weight: 700; }
  .state.warn { color: var(--ink); font-weight: 700; }
  .state.ok { color: var(--muted); }
  .ok { color: var(--good); }

  @media (max-width: 640px) {
    table.comm tr, table.unb tr {
      grid-template-columns: 1fr auto;
      grid-template-areas: 'cat amt' 'meta act';
    }
    table.comm td.c-cat, table.unb td.c-cat { grid-area: cat; }
    table.comm td.c-amt, table.unb td.c-amt { grid-area: amt; }
    table.comm td.c-posted, table.unb td.c-count { grid-area: meta; text-align: left; font-size: 0.82rem; }
    table.comm td.c-posted::before { content: 'posted '; color: var(--muted); }
    table.unb td.c-count::after { content: ' transactions'; }
    table.comm td.c-act, table.unb td.c-act { grid-area: act; }
  }
</style>
