<script lang="ts">
  import {
    api,
    type Summary,
    type UsualReport,
    type CumulativeReport,
    type UpcomingCharge,
    type BudgetRow,
    type BudgetPlan,
    type Transaction,
  } from '../lib/api';
  import { formatCents, formatEuros, currentMonth, todayIso, monthLabel, addMonths, shortDate } from '../lib/format';
  import { barScale, axisLabel } from '../lib/chart';
  import Donut from '../lib/Donut.svelte';
  import BudgetLine from '../lib/BudgetLine.svelte';
  import { viewport } from '../lib/viewport.svelte';

  let month = $state(currentMonth());
  let summary = $state<Summary | null>(null);
  let budgetRows = $state<BudgetRow[]>([]);
  let plan = $state<BudgetPlan | null>(null);
  let usualRep = $state<UsualReport | null>(null);
  let cum = $state<CumulativeReport | null>(null);
  let upcoming = $state<UpcomingCharge[]>([]);
  let upcomingTotal = $state(0);
  // The three most recent rows of the month in the header — like everything else
  // on this screen. It is what dates the month: the last thing you recorded in it.
  let latest = $state<Transaction[]>([]);
  let error = $state('');
  let showLatest = $state(false);

  async function load() {
    error = '';
    try {
      const [s, b, u, cu, up, tx] = await Promise.all([
        api.reports.summary(month),
        api.budgets.list(month),
        api.reports.usual(month),
        api.reports.cumulative(month),
        api.recurring.upcoming(month),
        api.transactions.list({ month, limit: '3' }),
      ]);
      summary = s;
      budgetRows = b.budgets;
      plan = b.plan;
      usualRep = u;
      cum = cu;
      upcoming = up.items;
      upcomingTotal = up.total;
      latest = tx.transactions;
    } catch (e) {
      error = (e as Error).message;
    }
  }

  $effect(() => {
    void month;
    load();
  });

  // One fact per card, and only one. On a phone it waits for a tap.
  let openTile = $state<string | null>(null);

  const signedCents = (c: number) => (c > 0 ? '+' : '') + formatCents(c);

  // The newest row in the month, and — while the month is still running — how long
  // ago that was, which is what tells you an import is due.
  const lastDate = $derived(latest[0]?.date ?? null);
  const daysSinceLast = $derived.by(() => {
    if (!lastDate) return null;
    const ms = Date.parse(`${todayIso()}T00:00:00Z`) - Date.parse(`${lastDate}T00:00:00Z`);
    return Math.round(ms / 86400000);
  });
  function agoLabel(d: number): string {
    if (d <= 0) return 'today';
    if (d === 1) return 'yesterday';
    return `${d} days ago`;
  }
  const isCurrent = $derived(month === currentMonth());

  function daysInMonth(ym: string): number {
    const [y, m] = ym.split('-').map(Number);
    return new Date(Date.UTC(y!, m!, 0)).getUTCDate();
  }
  const dim = $derived(daysInMonth(month));
  const daysElapsed = $derived(isCurrent ? Number(todayIso().slice(8, 10)) : dim);

  // ---------- core numbers (cents) ----------
  const income = $derived(summary?.income ?? 0);
  const spent = $derived(summary ? -summary.expenses : 0); // positive
  const net = $derived(summary ? summary.income + summary.expenses : 0);
  const savingsRate = $derived(income > 0 ? net / income : null);

  // ---------- "usual": computed by the server for the viewed month ----------
  // Median of the 6 full months before it (src/forecast/usual.ts) — the same
  // figure every other "vs usual" in the app shows, at any month you scroll to.
  const avgIncome = $derived(usualRep?.income ?? 0);
  const avgExpenses = $derived(usualRep?.expenses ?? 0);
  const hasUsual = $derived((usualRep?.months.length ?? 0) > 0);

  // ---------- budget ----------
  // monthly_equivalent, not target: an annual target spreads over 12 months, and
  // summing the raw figure would inflate the month's budget twelvefold.
  const totalBudget = $derived(budgetRows.reduce((s, b) => s + b.monthly_equivalent, 0));
  const hasBudget = $derived(totalBudget > 0);
  // The Budget page's verdict, read from the same field so the two tabs can't
  // drift: positive = room left in the budget, negative = over it. Named the
  // same on both pages — "left" while the month runs, "under" once it's closed.
  const safeToSpend = $derived(plan ? -plan.over_budget : totalBudget - spent);
  const budgetLabel = $derived(safeToSpend < 0 ? 'Over budget' : isCurrent ? 'Left in budget' : 'Under budget');

  type Watch = { category_id: number; name: string; group: string; spent: number; target: number; ratio: number };
  const catName = $derived(new Map(summary?.by_category.map((c) => [c.category_id, c.category_name]) ?? []));
  const watch = $derived.by((): Watch[] => {
    const out: Watch[] = [];
    // Money actually spent against the target — no forecasting. A category is
    // worth surfacing once it is past 80% of its target, over at 100%.
    for (const b of budgetRows) {
      const target = b.monthly_equivalent;
      if (target <= 0 || b.spent <= target * 0.8) continue;
      out.push({
        category_id: b.category_id,
        name: catName.get(b.category_id) ?? b.category_name,
        group: b.group_name,
        spent: b.spent,
        target,
        ratio: b.spent / target,
      });
    }
    // Over the target first, by how many euros (the figure each row leads with);
    // then the ones closest to their target.
    const over = (w: Watch) => Math.max(0, w.spent - w.target);
    return out.sort((a, b) => over(b) - over(a) || b.ratio - a.ratio).slice(0, 3);
  });

  // ---------- income by source ----------
  const incomeSources = $derived(summary?.income_by_category ?? []);
  const incomeSlices = $derived(
    incomeSources.map((c) => ({
      id: c.category_id,
      label: c.category_name,
      value: c.total,
      href: `#/transactions?category=${c.category_id}&month=${month}`,
      title: `${c.group_name} · ${c.count} transactions`,
    }))
  );

  // ---------- "where it's going": rolled up to category groups ----------
  // Only the ring: the detail (categories, change against before) is on Analysis.
  const groupSlices = $derived.by(() => {
    const map = new Map<string, number>();
    for (const c of summary?.by_category ?? []) map.set(c.group_name, (map.get(c.group_name) ?? 0) - c.total);
    return [...map].filter(([, v]) => v > 0).map(([name, value]) => ({ id: name, label: name, value }));
  });

  // ---------- cumulative "spending pace" line ----------
  // The viewBox shrinks on a phone so 10px axis type stays 10px: a 720-wide
  // box scaled into 340px renders it at half size.
  const CW = $derived(viewport.narrow ? 360 : 720);
  const CH = $derived(viewport.narrow ? 130 : 150);
  const CM = { top: 16, right: 0, bottom: 18, left: 0 };
  const cplotW = $derived(CW - CM.left - CM.right);
  const cplotH = $derived(CH - CM.top - CM.bottom);
  const paceMax = $derived.by(() => {
    if (!cum) return 1;
    const a = cum.usual.length ? cum.usual[cum.usual.length - 1]! : 0;
    const b = cum.this_month.length ? cum.this_month[cum.this_month.length - 1]! : 0;
    return barScale(Math.max(1, a, b)).max; // the one gridline drawn, round, above both lines
  });
  const cx = (day: number) => CM.left + (cum && cum.days_in_month > 1 ? (day - 1) / (cum.days_in_month - 1) : 0) * cplotW;
  const cy = (v: number) => CM.top + cplotH - (v / paceMax) * cplotH;
  const usualPts = $derived(cum ? cum.usual.map((v, i) => `${cx(i + 1)},${cy(v)}`).join(' ') : '');
  const thisPts = $derived(cum ? cum.this_month.map((v, i) => `${cx(i + 1)},${cy(v)}`).join(' ') : '');
  const lastThis = $derived(cum && cum.this_month.length ? cum.this_month[cum.this_month.length - 1]! : 0);
  const usualAtToday = $derived(
    cum && cum.usual.length ? cum.usual[Math.min(cum.today_day, cum.usual.length) - 1]! : null
  );
  // Daily burn: money spent so far ÷ days elapsed, and how that rate compares to
  // the usual rate BY THIS SAME DAY (so it's fair on a partial month).
  // Cards on a phone: whole euros, so the figure can be big. Desktop keeps cents.
  const money = (c: number) => (viewport.narrow ? formatEuros(c) : formatCents(c));
  const thisBurn = $derived(cum && cum.today_day > 0 ? Math.round(lastThis / cum.today_day) : 0);
  const burnPct = $derived(usualAtToday && usualAtToday > 0 ? lastThis / usualAtToday - 1 : null);
</script>

{#snippet tile(id: string, label: string, value: string, tone: string, fact: string)}
  {#if viewport.narrow && fact}
    <button class="tile tap" aria-expanded={openTile === id} onclick={() => (openTile = openTile === id ? null : id)}>
      <span class="label">{label}</span>
      <span class="value {tone}" class:long={value.length > 8}>{value}</span>
      {#if openTile === id}<span class="ref">{fact}</span>{/if}
    </button>
  {:else}
    <div class="tile">
      <div class="label">{label}</div>
      <div class="value {tone}">{value}</div>
      {#if fact && !viewport.narrow}<div class="ref">{fact}</div>{/if}
    </div>
  {/if}
{/snippet}

<div class="page-head">
  <button class="ghost" onclick={() => (month = addMonths(month, -1))} aria-label="Previous month">←</button>
  <h1>{monthLabel(month)}</h1>
  <button class="ghost" onclick={() => (month = addMonths(month, 1))} aria-label="Next month">→</button>
  {#if !isCurrent}
    <button class="ghost" onclick={() => (month = currentMonth())}>Today</button>
  {:else}
    <span class="muted t-small">day {daysElapsed} of {dim}</span>
  {/if}
</div>

{#if error}<p class="error">{error}</p>{/if}

{#if summary}
  <!-- ===== KPIs: room left, earned, spent, net — four equal cards ===== -->
  <div class="tiles">
    {@render tile('left', hasBudget ? budgetLabel : 'Left in budget', hasBudget ? money(Math.abs(safeToSpend)) : '—',
      !hasBudget ? '' : safeToSpend < 0 ? 'neg' : 'pos', hasBudget ? `of ${money(totalBudget)}` : '')}
    {@render tile('earned', 'Earned', money(income), '', hasUsual ? `usual ${money(avgIncome)}` : '')}
    {@render tile('spent', 'Spent', money(spent), '', hasUsual ? `usual ${money(avgExpenses)}` : '')}
    {@render tile('net', 'Net', money(net), net > 0 ? 'pos' : net < 0 ? 'neg' : '',
      savingsRate === null ? 'no income yet' : net >= 0 ? `${Math.round(savingsRate * 100)}% saved` : 'more out than in')}
  </div>

  {#if summary.uncategorized_count > 0}
    <div class="notice">
      <a href="#/transactions?uncategorized=1">
        {summary.uncategorized_count} to categorize →
      </a>
    </div>
  {/if}

  <!-- ===== Latest activity: one quiet line that opens to the last three rows ===== -->
  <div class="latest">
    {#if latest.length === 0}
      <span class="muted">Nothing recorded in {monthLabel(month)}</span>
    {:else}
      <button class="latest-head" aria-expanded={showLatest} onclick={() => (showLatest = !showLatest)}>
        <span class="caret">{showLatest ? '▾' : '▸'}</span>Last entry
        <strong>{shortDate(lastDate!)}</strong>{#if isCurrent && daysSinceLast !== null}<span class="muted">· {agoLabel(daysSinceLast)}</span>{/if}
      </button>
      {#if showLatest}
        <div class="latest-rows">
          {#each latest as t (t.id)}
            <div class="commit-row">
              <span class="commit-date">{shortDate(t.date)}</span>
              <span class="commit-name">{t.payee ?? t.raw_description ?? '—'}</span>
              <span class="spacer"></span>
              <span class="commit-amt" class:pos={t.amount > 0} class:neg={t.amount < 0}>{signedCents(t.amount)}</span>
            </div>
          {/each}
          <a class="xlink t-small" href={`#/transactions?month=${month}`}>All transactions →</a>
        </div>
      {/if}
    {/if}
  </div>

  <!-- ===== Budget ===== -->
  <div class="card">
    <div class="section-head">
      <h2>Budget</h2>
      <a class="xlink aside t-small" href="#/budgets">Budgets →</a>
    </div>
    {#if !hasBudget}
      <p class="muted">No budget targets for {monthLabel(month)}. <a href="#/budgets">Set targets →</a></p>
    {:else}
      <BudgetLine {spent} budget={totalBudget} />
      {#if watch.length > 0}
        <div class="watch">
          <div class="ref watch-title">Watch</div>
          {#each watch as w (w.category_id)}
            {@const bad = w.spent > w.target}
            <a class="watch-row" href={`#/transactions?category=${w.category_id}&month=${month}`}>
              <span class="watch-name">{w.name}</span>
              <strong class="watch-diff" class:neg={bad}>{formatCents(Math.abs(w.target - w.spent))} {bad ? 'over' : 'left'}</strong>
              <span class="watch-num">{Math.round(w.ratio * 100)}% of {formatCents(w.target)}</span>
            </a>
          {/each}
        </div>
      {/if}
    {/if}
  </div>

  <!-- ===== Still to come this month (recurring commitments) ===== -->
  {#if isCurrent && upcoming.length > 0}
    <div class="card">
      <div class="section-head">
        <h2>Still to come</h2>
        <strong class="aside due">{formatCents(-upcomingTotal)}</strong>
      </div>
      {#each upcoming as u (u.recurring_id + u.date)}
        <div class="commit-row">
          <span class="commit-date">{shortDate(u.date)}</span>
          <span class="commit-name">
            {u.name}
            {#if !u.auto_post}<span class="badge-exp" title="Expected via bank import">expected</span>{/if}
          </span>
          <span class="spacer"></span>
          <span class="commit-amt">{formatCents(-u.amount)}</span>
        </div>
      {/each}
    </div>
  {/if}

  <div class="rings">
  <!-- ===== Money in — by source ===== -->
  {#if incomeSources.length > 0}
  <div class="card">
    <div class="section-head"><h2>Where it comes from</h2></div>
    <Donut slices={incomeSlices} size={viewport.narrow ? 132 : 150} compact={viewport.narrow} centerLabel="earned" />
  </div>
  {/if}

  <!-- ===== Where it's going ===== -->
  {#if groupSlices.length > 0}
  <div class="card">
    <div class="section-head">
      <h2>Where it's going</h2>
      <a class="xlink aside t-small" href={`#/analysis?month=${month}`}>By category →</a>
    </div>
    <Donut slices={groupSlices} size={viewport.narrow ? 132 : 150} compact={viewport.narrow} centerLabel="spent" max={8} />
  </div>
  {/if}
  </div>

  <!-- ===== Spending pace vs usual ===== -->
  <div class="card">
    <div class="section-head">
      <h2>Spending pace</h2>
      <span class="legend">
        <span class="key"><span class="line-key solid"></span>this month</span>
        <span class="key"><span class="line-key dotted"></span>usual</span>
      </span>
      <a class="xlink aside t-small" href="#/analysis">Analysis →</a>
    </div>
    {#if !cum || cum.this_month.length === 0}
      <p class="muted">No spending yet in {monthLabel(month)}.</p>
    {:else}
      <div class="burn">
        <span class="burn-rate">{formatCents(thisBurn)}<span class="burn-unit">/day</span></span>
        {#if burnPct !== null}
          <span class="burn-delta" class:neg={burnPct > 0} class:pos={burnPct < 0}>
            {burnPct > 0 ? '+' : ''}{Math.round(burnPct * 100)}% vs usual
          </span>
        {/if}
      </div>
      <svg class="plot" viewBox={`0 0 ${CW} ${CH}`} role="img"
        aria-label={`Spending so far ${formatCents(lastThis)}${usualAtToday === null ? '' : `, usually ${formatCents(usualAtToday)} by this day`}`}>
        <line x1="0" x2={CW} y1={cy(paceMax)} y2={cy(paceMax)} stroke="var(--grid)" stroke-width="1" />
        <text class="ax" x="0" y={cy(paceMax) - 5}>{axisLabel(paceMax)}</text>
        <line x1="0" x2={CW} y1={cy(0)} y2={cy(0)} stroke="var(--baseline)" stroke-width="1" />
        <text class="ax" x="0" y={CH - 4}>1</text>
        <text class="ax" x={CW} y={CH - 4} text-anchor="end">{cum.days_in_month}</text>
        {#if cum.usual.length}
          <polyline points={usualPts} fill="none" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="3 3" />
        {/if}
        <polyline points={thisPts} fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
        <circle cx={cx(cum.today_day)} cy={cy(lastThis)} r="4" fill="var(--accent)" />
      </svg>
    {/if}
  </div>

{/if}

<style>
  .neg { color: var(--bad); }

  .tile .label { line-height: 1.2; }
  .tile .value { line-height: 1.05; margin-top: 0.1rem; }
  @media (max-width: 640px) { .tile .value { font-size: var(--text-2xl); } .tile .value.long { font-size: var(--text-xl); } }
  .tile.tap { display: block; align-self: start; background: none; border-radius: 0; padding: 0; text-align: left; text-transform: none; min-width: 0; }
  .tile.tap > span { display: block; }
  .ref { color: var(--ink-2); font-size: 0.78rem; margin-top: 0.3rem; font-variant-numeric: tabular-nums; }

  .latest { margin: calc(-1 * var(--space-7)) 0 var(--space-14); font-size: 0.88rem; }
  .notice + .latest { margin-top: 0; }
  .latest-head { display: flex; align-items: baseline; gap: 0.35rem; padding: 0.3rem 0; background: none; text-transform: none; font-size: inherit; }
  .latest-head:hover { background: none; text-decoration: underline; }
  .latest-rows { max-width: 34rem; padding: 0.2rem 0 0 1.1em; }
  .latest-rows .xlink { display: inline-block; margin-top: 0.4rem; }
  .caret { display: inline-block; width: 0.9em; color: var(--muted); }

  /* The two rings side by side; a lone one takes the row. */
  .rings { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); column-gap: var(--space-14); }

  /* Watch: what it is, how far off in euros, and the share as small print. */
  .watch { margin-top: 1.1rem; }
  .watch-title { margin-bottom: 0.2rem; }
  .watch-row { display: grid; grid-template-columns: minmax(0, 1fr) auto 9.5rem; align-items: baseline; gap: 0.9rem; padding: 0.4rem 0; color: inherit; border-top: 1px solid var(--grid); }
  .watch-row:hover { text-decoration: none; background: var(--grey-100); }
  .watch-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .watch-diff { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .watch-num { font-variant-numeric: tabular-nums; color: var(--muted); font-size: 0.8rem; text-align: right; white-space: nowrap; }

  /* Daily burn stat */
  .burn { display: flex; align-items: baseline; gap: 0.7rem; margin: 0.1rem 0 0.4rem; flex-wrap: wrap; }
  .burn-rate { font-size: 1.5rem; font-weight: var(--weight-black); font-variant-numeric: tabular-nums; }
  .burn-unit { font-size: 0.9rem; font-weight: 400; color: var(--muted); }
  .burn-delta { font-size: 0.9rem; font-weight: 600; font-variant-numeric: tabular-nums; }

  /* Upcoming commitments */
  .commit-row { display: flex; align-items: center; gap: 0.6rem; padding: 0.3rem 0; font-size: 0.9rem; border-bottom: 1px solid var(--grid); }
  .commit-date { color: var(--muted); font-variant-numeric: tabular-nums; width: 3.2rem; flex: none; }
  .commit-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .commit-amt { font-variant-numeric: tabular-nums; }
  .due { font-variant-numeric: tabular-nums; }
  @media (max-width: 640px) {
    .watch-row { grid-template-columns: minmax(0, 1fr) auto; gap: 0 0.6rem; }
    .watch-num, .badge-exp { display: none; }
    .latest { margin-bottom: var(--space-9); }
    .latest-head { min-height: 44px; align-items: center; }
    .burn-rate { font-size: 1.3rem; }
    .commit-row { font-size: 0.86rem; }
  }
  .badge-exp { font-size: 0.68rem; padding: 0.05rem 0.35rem; border-radius: 5px; background: var(--grey-200); color: var(--ink-2); margin-left: 0.35rem; }
</style>
