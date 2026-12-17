<script lang="ts">
  // One question: how did this period go? Pick a period, and everything below is
  // about it, compared with the period before of identical length (the server does
  // both: GET /reports/period). The rings stay on the Dashboard; the detail is here.
  import { api, type PayeeSort, type PayeeTotal, type PeriodCategory, type PeriodReport } from '../lib/api';
  import { formatCents, formatEuros, currentMonth, todayIso, monthLabel, shortDate, addMonths } from '../lib/format';
  import { viewport } from '../lib/viewport.svelte';
  import { barScale, axisLabel, shortMonth } from '../lib/chart';
  import { treemap } from '../lib/treemap';

  type Mode = 'year' | 'month' | 'custom';
  // The Dashboard links here with the month it is showing.
  const hashMonth = new URLSearchParams(location.hash.split('?')[1] ?? '').get('month');
  const thisYear = Number(todayIso().slice(0, 4));

  let mode = $state<Mode>(hashMonth ? 'month' : 'year');
  let year = $state(thisYear);
  let month = $state(hashMonth ?? currentMonth());
  let customFrom = $state(`${addMonths(currentMonth(), -5)}-01`);
  let customTo = $state(todayIso());

  let report = $state<PeriodReport | null>(null);
  let payees = $state<PayeeTotal[]>([]);
  let payeeSort = $state<PayeeSort>('spent');
  let error = $state('');

  const lastDay = (m: string) => {
    const [y, mm] = m.split('-').map(Number);
    return `${m}-${String(new Date(Date.UTC(y!, mm!, 0)).getUTCDate()).padStart(2, '0')}`;
  };
  const asked = $derived.by(() => {
    if (mode === 'year') return { from: `${year}-01-01`, to: `${year}-12-31` };
    if (mode === 'month') return { from: `${month}-01`, to: lastDay(month) };
    return { from: customFrom, to: customTo };
  });
  const askedOk = $derived(!!asked.from && !!asked.to && asked.from <= asked.to);

  // Stepping through periods quickly must not let an early answer land last.
  let turn = 0;
  $effect(() => {
    const { from, to } = asked;
    // A picked stretch of days is compared with the same number of days right before it.
    const compare = mode === 'year' ? 'year' : mode === 'custom' ? 'adjacent' : '';
    if (!askedOk) return;
    const mine = ++turn;
    error = '';
    api.reports.period(from, to, compare).then(
      (r) => { if (mine === turn) report = r; },
      (e) => { if (mine === turn) error = (e as Error).message; }
    );
  });
  let payeeTurn = 0;
  $effect(() => {
    const { from, to } = asked;
    const sort = payeeSort; // ranking happens in SQL — see the /payees route
    if (!askedOk) return;
    const mine = ++payeeTurn;
    api.reports.payees(from, to, 20, sort).then(
      (r) => { if (mine === payeeTurn) payees = r.payees; },
      (e) => { if (mine === payeeTurn) error = (e as Error).message; }
    );
  });

  // ---- Words for a period ---------------------------------------------------
  function dateText(iso: string, withYear: boolean): string {
    return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', timeZone: 'UTC', ...(withYear ? { year: 'numeric' } : {}),
    });
  }
  function periodText(p: { from: string; to: string }): string {
    const [a, b] = [p.from.slice(0, 7), p.to.slice(0, 7)];
    if (p.from.endsWith('-01') && p.to === lastDay(b)) {
      if (a === b) return monthLabel(a);
      if (p.from.slice(5) === '01-01' && p.to.slice(5) === '12-31' && a.slice(0, 4) === b.slice(0, 4)) return a.slice(0, 4);
    }
    if (a === b) return p.from === p.to ? dateText(p.to, true) : `${Number(p.from.slice(8))}–${dateText(p.to, true)}`;
    return `${dateText(p.from, p.from.slice(0, 4) !== p.to.slice(0, 4))} – ${dateText(p.to, true)}`;
  }

  /** "vs October", "vs 1 Nov – 14 Nov": short enough to sit under a figure. */
  const prevText = $derived.by(() => {
    if (!report?.previous) return '';
    const sameYear = report.previous.from.slice(0, 4) === report.from.slice(0, 4);
    const t = periodText(report.previous);
    return sameYear ? t.replace(/ \d{4}$/, '') : t;
  });

  // ---- The result -----------------------------------------------------------
  const prev = $derived(report?.previous ?? null);
  const avg = $derived(report?.average ?? null);
  const income = $derived(report?.totals.income ?? 0);
  const expenses = $derived(report?.totals.expenses ?? 0);
  const kept = $derived(income - expenses);
  const rate = (inc: number, exp: number) => (inc > 0 ? (inc - exp) / inc : null);
  const pct = (r: number | null) => (r === null ? '—' : `${Math.round(r * 100)}%`);
  const signed = (v: number) => (v === 0 ? '±0' : `${v > 0 ? '+' : '−'}${formatCents(Math.abs(v))}`);
  /** From three months on, time is worth a column: the heatmap. Below that, a treemap. */
  const manyMonths = $derived((report?.months.length ?? 0) > 2);
  const isEmpty = $derived(!!report && report.categories.every((c) => c.total === 0 && c.count === 0));
  /** Deep links carry the period they were clicked in. */
  const span = $derived(report ? `&range=custom&from=${report.from}&to=${report.to}` : '');

  // ---- Month by month -------------------------------------------------------
  // The viewBox narrows on a phone so axis type renders at its nominal size.
  const W = $derived(viewport.narrow ? 360 : 720);
  const H = $derived(viewport.narrow ? 200 : 240);
  // Left holds only the value labels, so the bars start just past them.
  const M = { top: 16, right: 0, bottom: 22, left: 18 };
  const plotW = $derived(W - M.left - M.right);
  const plotH = $derived(H - M.top - M.bottom);
  const bars = $derived(report?.months ?? []);
  const yScale = $derived(barScale(Math.max(1, ...bars.map((m) => Math.max(m.income, m.expenses)))));
  const slotW = $derived(bars.length ? plotW / bars.length : plotW);
  const barW = $derived(Math.min(viewport.narrow ? 16 : 30, Math.max(3, (slotW * 0.62 - 2) / 2)));
  const y = (v: number) => M.top + plotH - (Math.max(0, v) / yScale.max) * plotH;
  const labelEvery = $derived(Math.max(1, Math.ceil(bars.length / 12)));
  // 4px rounded data-end, square at the baseline
  function barPath(x: number, v: number, w: number): string {
    const top = y(v);
    const bottom = M.top + plotH;
    const r = Math.min(4, bottom - top, w / 2);
    return `M ${x} ${bottom} L ${x} ${top + r} Q ${x} ${top} ${x + r} ${top} L ${x + w - r} ${top} Q ${x + w} ${top} ${x + w} ${top + r} L ${x + w} ${bottom} Z`;
  }
  let tip = $state<{ x: number; y: number; m: PeriodReport['months'][number] } | null>(null);
  function showTip(e: PointerEvent, m: PeriodReport['months'][number]) {
    const box = (e.currentTarget as SVGElement).closest('.chartwrap')!.getBoundingClientRect();
    const px = e.clientX - box.left;
    // Keep it inside the chart: flip left of the pointer near the right edge.
    tip = { x: px + 190 > box.width ? Math.max(0, px - 180) : px + 12, y: e.clientY - box.top, m };
  }
  function openMonth(m: string) {
    tip = null;
    month = m;
    mode = 'month';
    scrollTo({ top: 0 });
  }

  // ---- Breakdown, both directions --------------------------------------------
  const txLink = (id: number | null, period = span) =>
    id === null ? '#/transactions?uncategorized=1' : `#/transactions?category=${id}${period}`;
  const fullMonths = $derived(bars.filter((m) => m.full).map((m) => m.month));
  const avgOf = (c: PeriodCategory) =>
    fullMonths.length ? Math.round(fullMonths.reduce((t, m) => t + (c.by_month[m] ?? 0), 0) / fullMonths.length) : 0;
  /** Shade within the row: a category is compared with itself, not with the rent. */
  function shade(c: PeriodCategory, v: number): number {
    const top = Math.max(...Object.values(c.by_month));
    return v > 0 && top > 0 ? 0.1 + 0.9 * (v / top) : 0;
  }

  // Same colour rule as the Dashboard rings (slots in order of size, 8th and later
  // grey), so a month opened from there keeps its colours. Light slots take black type.
  const slot = (i: number, n: number) => (i < (n > 8 ? 7 : 8) ? `var(--cat-${i + 1})` : 'var(--cat-other)');
  const onSlot = (i: number, n: number) => ([0, 2, 5, 7].includes(i) && i < (n > 8 ? 7 : 8) ? 'var(--white)' : 'var(--ink)');
  type Group = { name: string; total: number; previous: number; color: string; ink: string; cats: PeriodCategory[] };
  type Tile = { c: PeriodCategory; color: string; ink: string; x: number; y: number; w: number; h: number };
  const MW = $derived(viewport.narrow ? 290 : 828);
  function sideOf(kind: 'income' | 'expense') {
    const cats = (report?.categories ?? [])
      .filter((c) => c.kind === kind && c.total !== 0)
      .sort((a, b) => b.total - a.total);
    const by = new Map<string, PeriodCategory[]>();
    for (const c of cats) by.set(c.group_name, [...(by.get(c.group_name) ?? []), c]);
    const sum = (xs: PeriodCategory[], k: 'total' | 'previous') => xs.reduce((s, c) => s + c[k], 0);
    // Income usually lives in one group: then the categories are the parts.
    const solo = by.size === 1;
    const groups: Group[] = (solo ? cats.map((c) => [c.category_name, [c]] as const) : [...by])
      .map(([name, cs]) => ({ name, cats: [...cs], total: sum([...cs], 'total'), previous: sum([...cs], 'previous') }))
      .sort((a, b) => b.total - a.total)
      .map((g, i, all) => ({ ...g, color: slot(i, all.length), ink: onSlot(i, all.length) }));
    // Income gets a lower band: few parts, and the eye should land on spending.
    const MH = kind === 'income' ? (viewport.narrow ? 110 : 110) : viewport.narrow ? 380 : 340;
    const tiles: Tile[] = [];
    const drawn = groups.filter((g) => g.total > 0);
    treemap(drawn.map((g) => g.total), { x: 0, y: 0, w: MW, h: MH }).forEach((box, i) => {
      const g = drawn[i]!;
      const inside = g.cats.filter((c) => c.total > 0);
      // A refund can leave a category below zero; it has no area, the list still shows it.
      treemap(inside.map((c) => c.total), box).forEach((b, k) => tiles.push({ c: inside[k]!, color: g.color, ink: g.ink, ...b }));
    });
    return { kind, title: kind === 'income' ? 'What came in' : 'What went out', hue: kind === 'income' ? 'var(--series-2)' : 'var(--accent)', total: kind === 'income' ? income : expenses, cats, groups, solo, tiles, MH };
  }
  const sides = $derived([sideOf('income'), sideOf('expense')]);

  // ---- Biggest changes ------------------------------------------------------
  type Mover = { id: number | null; name: string; now: number; before: number; diff: number };
  const movers = $derived.by((): Mover[] =>
    !prev
      ? []
      : (report?.categories ?? [])
          .filter((c) => c.kind === 'expense')
          .map((c) => ({ id: c.category_id, name: c.category_name, now: c.total, before: c.previous, diff: c.total - c.previous }))
          .filter((m) => Math.abs(m.diff) >= 1000)
          .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
          .slice(0, 6)
          .sort((a, b) => b.diff - a.diff)
  );

  // ---- Squares and their list, tied together ----------------------------------
  // Pointing at one (mouse) or tapping it (phone) lights up the other, and the
  // section's header reads out its name and amount. On a wide screen a click still
  // goes to the transactions; on a phone the header and the row lead there.
  type Pick = { kind: 'income' | 'expense'; id: number | null };
  let picked = $state<Pick | null>(null);
  let pointed = $state<Pick | null>(null);
  const lit = $derived(pointed ?? picked);
  const same = (p: Pick | null, kind: string, id: number | null) => p !== null && p.kind === kind && p.id === id;
  const enter = (e: PointerEvent, p: Pick) => { if (e.pointerType === 'mouse') pointed = p; };
  const leave = () => (pointed = null);
  /** Phone: the first tap picks. A second one lets go (square) or follows the link (row). */
  function tapPick(e: MouseEvent, p: Pick, again: 'drop' | 'follow') {
    if (!viewport.narrow) return;
    const already = same(picked, p.kind, p.id);
    if (already && again === 'follow') return;
    e.preventDefault();
    picked = already ? null : p;
  }
  function tapAway(e: MouseEvent) {
    if (picked && !(e.target as HTMLElement).closest('.map, .list, .read')) picked = null;
  }
  $effect(() => {
    void report;
    picked = null;
    pointed = null;
  });

  /** Phone: the table opens on the latest months and the totals, not on January. */
  function showLatest(el: HTMLElement, _report: unknown) {
    // Fonts, data and the side strip all resize the table after it mounts, so keep
    // to the end through every resize until a finger takes over.
    let held = true;
    const go = () => { if (held && viewport.narrow) el.scrollLeft = el.scrollWidth; };
    const release = () => (held = false);
    const ro = new ResizeObserver(go);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    el.addEventListener('pointerdown', release);
    el.addEventListener('wheel', release, { passive: true });
    return {
      update() { held = true; requestAnimationFrame(go); },
      destroy() {
        ro.disconnect();
        el.removeEventListener('pointerdown', release);
        el.removeEventListener('wheel', release);
      },
    };
  }
</script>

<svelte:window onclick={tapAway} />

{#snippet versus(now: number, before: number, moreIsGood: boolean)}
  {@const d = now - before}
  <span class:pos={d !== 0 && d > 0 === moreIsGood} class:neg={d !== 0 && d > 0 !== moreIsGood}>{signed(d)}</span>
{/snippet}

<div class="page-head">
  <h1 class="sr">Analysis</h1>
  <div class="picker">
    <div class="row modes">
      <button class:primary={mode === 'year'} aria-pressed={mode === 'year'} onclick={() => (mode = 'year')}>Year</button>
      <button class:primary={mode === 'month'} aria-pressed={mode === 'month'} onclick={() => (mode = 'month')}>Month</button>
      <button class:primary={mode === 'custom'} aria-pressed={mode === 'custom'} onclick={() => (mode = 'custom')}>Custom</button>
    </div>
    {#if mode === 'year'}
      <div class="row step">
        <button class="ghost" aria-label="Previous year" onclick={() => year--}>←</button>
        <strong>{year === thisYear ? 'This year' : year}</strong>
        <button class="ghost" aria-label="Next year" disabled={year >= thisYear} onclick={() => year++}>→</button>
      </div>
    {:else if mode === 'month'}
      <div class="row step">
        <button class="ghost" aria-label="Previous month" onclick={() => (month = addMonths(month, -1))}>←</button>
        <strong>{month === currentMonth() ? 'This month' : monthLabel(month)}</strong>
        <button class="ghost" aria-label="Next month" disabled={month >= currentMonth()} onclick={() => (month = addMonths(month, 1))}>→</button>
      </div>
    {:else}
      <div class="row dates">
        <input type="date" aria-label="From" bind:value={customFrom} />
        <span class="muted">to</span>
        <input type="date" aria-label="To" bind:value={customTo} />
      </div>
    {/if}
  </div>
  {#if prev}<span class="muted t-small against">vs {prevText}</span>{/if}
</div>

{#if error}<p class="error">{error}</p>{/if}
{#if !askedOk}<p class="muted">Pick a start date that comes before the end date.</p>{/if}

{#if report}
  {#if isEmpty}
    <p class="muted">Nothing recorded here{report.ledger_start && report.to < report.ledger_start ? `: your data starts in ${monthLabel(report.ledger_start.slice(0, 7))}` : ''}.</p>
  {:else}
    <div class="tiles">
      <div class="tile">
        <div class="label">Income</div>
        <div class="value">{formatCents(income)}</div>
        {#if prev}<div class="ref">{@render versus(income, prev.income, true)}</div>
        {:else if manyMonths && avg}<div class="ref">{formatCents(avg.income)} a month</div>{/if}
      </div>
      <div class="tile">
        <div class="label">Expenses</div>
        <div class="value">{formatCents(expenses)}</div>
        {#if prev}<div class="ref">{@render versus(expenses, prev.expenses, false)}</div>
        {:else if manyMonths && avg}<div class="ref">{formatCents(avg.expenses)} a month</div>{/if}
      </div>
      <div class="tile">
        <div class="label">Kept</div>
        <div class="value" class:pos={kept > 0} class:neg={kept < 0}>{formatCents(kept)}</div>
        {#if prev}<div class="ref">{@render versus(kept, prev.income - prev.expenses, true)}</div>
        {:else if manyMonths && avg}<div class="ref">{formatCents(avg.income - avg.expenses)} a month</div>{/if}
      </div>
      <div class="tile">
        <div class="label">Savings rate</div>
        <div class="value" class:pos={kept > 0} class:neg={kept < 0}>{pct(rate(income, expenses))}</div>
        {#if prev && prev.income > 0}<div class="ref">was {pct(rate(prev.income, prev.expenses))}</div>{/if}
      </div>
    </div>
    {#if manyMonths}
      <div class="card">
        <div class="section-head">
          <h2>Month by month</h2>
          <span class="legend">
            <span class="key"><span class="swatch" style="background: var(--series-2);"></span>Income</span>
            <span class="key"><span class="swatch" style="background: var(--accent);"></span>Expenses</span>
          </span>
        </div>
          <div class="chartwrap" role="group" aria-label="Income and expenses per month" onpointerleave={() => (tip = null)}>
            <svg class="plot" viewBox={`0 0 ${W} ${H}`}>
              {#each yScale.ticks as t (t)}
                <line x1="0" x2={W} y1={y(t)} y2={y(t)} stroke="var(--grid)" stroke-width="1" />
                <text class="ax" x="0" y={y(t) - 4}>{axisLabel(t)}</text>
              {/each}
              <line x1="0" x2={W} y1={M.top + plotH} y2={M.top + plotH} stroke="var(--baseline)" stroke-width="1" />
              {#each bars as m, i (m.month)}
                {@const cx = M.left + i * slotW + slotW / 2}
                <g opacity={m.full ? 1 : 0.5}>
                  {#if m.income > 0}<path d={barPath(cx - barW - 1, m.income, barW)} fill="var(--series-2)" />{/if}
                  {#if m.expenses > 0}<path d={barPath(cx + 1, m.expenses, barW)} fill="var(--accent)" />{/if}
                </g>
                {#if i % labelEvery === 0}
                  <text class="ax" x={cx} y={H - 6} text-anchor="middle">{shortMonth(m.month)}</text>
                {/if}
                <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
                <rect
                  class="hit" role="button" tabindex="0"
                  aria-label={`${monthLabel(m.month)}: income ${formatCents(m.income)}, expenses ${formatCents(m.expenses)}. Open this month`}
                  x={M.left + i * slotW} y={M.top} width={slotW} height={H - M.top} fill="transparent"
                  onpointerenter={(e) => showTip(e, m)} onpointermove={(e) => showTip(e, m)}
                  onclick={() => openMonth(m.month)}
                  onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openMonth(m.month); } }}
                />
              {/each}
            </svg>
            {#if tip}
              <div class="tooltip" style={`left: ${tip.x}px; top: ${tip.y + 12}px;`}>
                <div class="tt-title">{monthLabel(tip.m.month)}{tip.m.full ? '' : ' · not a full month'}</div>
                <div class="tt-row"><span class="tt-key" style="background: var(--series-2);"></span><strong>{formatCents(tip.m.income)}</strong><span class="muted">income</span></div>
                <div class="tt-row"><span class="tt-key" style="background: var(--accent);"></span><strong>{formatCents(tip.m.expenses)}</strong><span class="muted">expenses</span></div>
                <div class="tt-row"><span class="tt-key"></span><strong>{formatCents(tip.m.income - tip.m.expenses)}</strong><span class="muted">kept</span></div>
              </div>
            {/if}
          </div>
      </div>
    {/if}

    {#each sides as side (side.kind)}
      {#if side.cats.length > 0}
        {@const now = manyMonths ? null : (side.cats.find((c) => same(lit, side.kind, c.category_id)) ?? null)}
        <div class="card">
          {#if now}
            <a class="section-head read" href={txLink(now.category_id)}>
              <h2>{now.category_name}</h2><span class="aside total">{formatCents(now.total)} →</span>
            </a>
          {:else}
            <div class="section-head"><h2>{side.title}</h2><span class="aside total">{formatCents(side.total)}</span></div>
          {/if}

          {#if side.kind === 'expense' && report.split && side.total > 0}
            {@const f = report.split.fixed / side.total}
            <div class="split" role="img" aria-label={`Fixed ${formatCents(report.split.fixed)}, variable ${formatCents(report.split.variable)}`}>
              <span><strong>{formatCents(report.split.fixed)}</strong> fixed<span class="p"> · {pct(f)}</span></span>
              <span><span class="p">{pct(1 - f)} · </span>variable <strong>{formatCents(report.split.variable)}</strong></span>
              <div class="splitbar"><i style={`width: ${f * 100}%`}></i><b></b></div>
            </div>
          {/if}

          {#if manyMonths}
            <div class="scroll-x pin" use:showLatest={report}>
              <table class="data heat">
                <thead>
                  <tr>
                    <th>Category</th>
                    {#each bars as m (m.month)}
                      <th class="num"><button class="mhead" class:part={!m.full} title={`Open ${monthLabel(m.month)}${m.full ? '' : ' (not a full month)'}`} onclick={() => openMonth(m.month)}>{shortMonth(m.month)}</button></th>
                    {/each}
                    {#if avg}<th class="num">Avg</th>{/if}
                    <th class="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {#each side.cats as c (c.category_id)}
                    <tr>
                      <td><a href={txLink(c.category_id)} title={c.group_name}>{c.category_name}</a></td>
                      {#each bars as m (m.month)}
                        {@const v = c.by_month[m.month] ?? 0}
                        {@const a = shade(c, v)}
                        <td class="num heatcell" style={`background: color-mix(in srgb, ${side.hue} ${(a * 100).toFixed(0)}%, transparent);`}>
                          {#if v > 0}
                            <a class="cell" href={txLink(c.category_id, `&month=${m.month}`)} title={`${c.category_name}, ${monthLabel(m.month)}: ${formatCents(v)}`}
                              style={a > 0.55 && side.kind === 'expense' ? 'color: #fff;' : ''}>{Math.round(v / 100)}</a>
                          {/if}
                        </td>
                      {/each}
                      {#if avg}<td class="num muted">{Math.round(avgOf(c) / 100)}</td>{/if}
                      <td class="num">{(viewport.narrow ? formatEuros : formatCents)(c.total)}</td>
                    </tr>
                  {/each}
                  <tr class="sumrow">
                    <td>Total</td>
                    {#each bars as m (m.month)}<td class="num">{Math.round((side.kind === 'income' ? m.income : m.expenses) / 100)}</td>{/each}
                    {#if avg}<td class="num">{Math.round((side.kind === 'income' ? avg.income : avg.expenses) / 100)}</td>{/if}
                    <td class="num">{(viewport.narrow ? formatEuros : formatCents)(side.total)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          {:else}
            <!-- Blocks sized by amount, coloured by group. Small ones go unlabelled;
                 the list below names everything. -->
            <div class="map" class:lit={lit?.kind === side.kind} style={`height: ${side.MH}px`}>
              {#each side.tiles as t (t.c.category_id)}
                {@const p = { kind: side.kind, id: t.c.category_id }}
                <a class="tl" class:on={same(lit, side.kind, t.c.category_id)} href={txLink(t.c.category_id)}
                  onclick={(e) => tapPick(e, p, 'drop')} onpointerenter={(e) => enter(e, p)} onpointerleave={leave} title={`${t.c.category_name}: ${formatCents(t.c.total)}`}
                  style={`left: ${(t.x / MW) * 100}%; top: ${t.y}px; width: ${(t.w / MW) * 100}%; height: ${t.h}px;`}>
                  <span class="in" class:named={t.w > 62 && t.h > 30} style={`background: ${t.color}; color: ${t.ink};`}>
                    {#if t.w > 62 && t.h > 30}<span class="tn">{t.c.category_name}</span>{/if}
                    {#if t.w > 74 && t.h > 50}<span class="tv" class:big={t.w > 170 && t.h > 100}>{formatCents(t.c.total)}</span>{/if}
                  </span>
                </a>
              {/each}
            </div>
            <div class="list">
              {#each side.groups as g (g.name)}
                <div class="grp">
                  {#if !side.solo}
                    <div class="ln gh"><span class="sw" style={`background: ${g.color}`}></span><span class="nm">{g.name}</span><span class="pc">{pct(g.total / side.total)}</span><span class="am">{formatCents(g.total)}</span></div>
                  {/if}
                  {#each g.cats as c (c.category_id)}
                    {@const p = { kind: side.kind, id: c.category_id }}
                    <a class="ln" class:on={same(lit, side.kind, c.category_id)} href={txLink(c.category_id)}
                      onclick={(e) => tapPick(e, p, 'follow')} onpointerenter={(e) => enter(e, p)} onpointerleave={leave}>
                      {#if side.solo}<span class="sw" style={`background: ${g.color}`}></span>{:else}<span></span>{/if}
                      <span class="nm">{c.category_name}</span>
                      <span class="pc">{#if same(picked, side.kind, c.category_id)}transactions →{/if}</span>
                      <span class="am">{formatCents(c.total)}</span>
                    </a>
                  {/each}
                </div>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
    {/each}

    {#if movers.length > 0 && prev}
      <div class="card">
        <div class="section-head"><h2>Biggest changes</h2></div>
        <div class="movers">
          {#each movers as m (m.id)}
            <a class="mv-row" href={txLink(m.id)}>
              <span class="mv-name">{m.name}</span>
              <span class="muted mv-ctx">{formatCents(m.before)} → {formatCents(m.now)}</span>
              <strong class="mv-val" class:neg={m.diff > 0} class:pos={m.diff < 0}>{signed(m.diff)}</strong>
            </a>
          {/each}
        </div>
      </div>
    {/if}

    {#if payees.length > 0}
      <div class="card">
        <div class="section-head"><h2>Payees</h2></div>
        <div class="scroll-x">
    <table class="data payees">
      <thead>
        <tr>
          <th>Payee</th>
          <th class="num sortable" class:on={payeeSort === 'count'}>
            <button class="th" onclick={() => (payeeSort = 'count')}>Times</button>
          </th>
          <th class="num sortable" class:on={payeeSort === 'biggest'}>
            <button class="th" onclick={() => (payeeSort = 'biggest')}>Biggest</button>
          </th>
          <th class="num sortable" class:on={payeeSort === 'spent'}>
            <button class="th" onclick={() => (payeeSort = 'spent')}>Total</button>
          </th>
        </tr>
      </thead>
      <tbody>
        {#each payees as p (p.payee)}
          <tr>
            <td class="pname" title={`last seen ${shortDate(p.last_date)}`}>
              <a style="color: inherit;" href={`#/transactions?q=${encodeURIComponent(p.payee)}${span}`}>{p.payee}</a>
            </td>
            <td class="num muted">{p.count}</td>
            <td class="num">{formatCents(p.biggest)}</td>
            <td class="num">{formatCents(p.spent)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
    </div>
      </div>
    {/if}
  {/if}
{/if}

<style>
  .picker { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; }
  .step strong { min-width: 8.5rem; text-align: center; }
  .ref { color: var(--ink-2); font-size: 0.82rem; margin-top: 0.25rem; font-variant-numeric: tabular-nums; }
  .swatch { width: 10px; height: 10px; border-radius: 2px; display: inline-block; }
  .chartwrap { position: relative; }
  .hit { cursor: pointer; }
  .hit:hover, .hit:focus-visible { fill: rgba(0, 0, 0, 0.05); outline: none; }
  .total { font-size: 1.15rem; font-variant-numeric: tabular-nums; }

  /* Fixed against variable: one line cut in two, each end named by its own figure. */
  .split { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0.35rem 1rem; margin-bottom: var(--space-7); font-size: 0.88rem; color: var(--ink-2); font-variant-numeric: tabular-nums; }
  .split strong { color: var(--ink); }
  .splitbar { flex: 1 0 100%; display: flex; gap: 3px; height: 6px; }
  .splitbar i { background: var(--ink); border-radius: 3px 0 0 3px; }
  .splitbar b { flex: 1; background: var(--baseline); border-radius: 0 3px 3px 0; }

  /* Heatmap: every category against its own biggest month. */
  /* Separate borders: collapsed ones let a sliver of the next cell show beside the
     pinned names while the table scrolls. */
  table.heat { border-collapse: separate; border-spacing: 0; }
  table.heat th, table.heat td { padding: 0.3rem 0.4rem; font-size: 0.85rem; }
  table.heat td a { color: inherit; }
  table.heat td:first-child { max-width: 12rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  table.heat td.heatcell { border-bottom: 2px solid var(--surface); border-right: 2px solid var(--surface); padding: 0; }
  table.heat td.heatcell a.cell { display: block; padding: 0.35rem 0.4rem; text-decoration: none; }
  table.heat td.heatcell a.cell:hover { outline: 2px solid var(--ink); outline-offset: -2px; }
  .mhead { background: none; padding: 0.2rem 0; font-size: inherit; text-transform: none; color: var(--ink); }
  .mhead:hover { background: none; text-decoration: underline; }
  .mhead.part { color: var(--muted); }
  table.heat th.num { text-align: right; }
  table.heat tr.sumrow td { box-shadow: inset 0 2px var(--ink); border-bottom: 0; font-weight: var(--weight-black); }

  /* Treemap and the figures under it. */
  .map { position: relative; margin-bottom: var(--space-7); }
  .tl { position: absolute; padding: 1px; text-decoration: none; }
  .in { display: block; height: 100%; border-radius: 4px; overflow: hidden; line-height: 1.2; }
  /* Padding only where there is a label: on a sliver it would set a minimum width. */
  .in.named { padding: 0.4rem 0.5rem; }
  .tl.on .in, .tl:focus-visible .in { outline: 3px solid var(--ink); outline-offset: -3px; }
  .in { transition: opacity var(--dur-fast); }
  .map.lit .tl:not(.on) .in { opacity: 0.3; }
  a.read { color: inherit; text-decoration: none; }
  .tn, .tv { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tn { font-size: 0.82rem; }
  .tv { font-size: 0.88rem; font-weight: var(--weight-black); font-variant-numeric: tabular-nums; }
  .tv.big { font-size: 1.4rem; margin-top: 0.1rem; }
  .list { columns: 2; column-gap: var(--space-14); }
  .grp { break-inside: avoid; padding-bottom: 0.9rem; }
  .ln { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto 5.5rem; gap: 0.6rem; align-items: baseline; padding: 0.22rem 0; color: inherit; text-decoration: none; font-size: 0.88rem; }
  a.ln.on { background: var(--grey-100); }
  a.ln.on .nm { font-weight: var(--weight-black); }
  .gh { font-weight: var(--weight-black); border-bottom: var(--border-thin); }
  .sw { width: 10px; height: 10px; border-radius: 3px; }
  .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pc { font-size: 0.8rem; color: var(--muted); font-variant-numeric: tabular-nums; }
  .am { text-align: right; font-variant-numeric: tabular-nums; }

  table.payees .pname {
    max-width: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  table.payees th.sortable { padding: 0; }
  table.payees button.th {
    background: none;
    border: 0;
    padding: 0.4rem 0.5rem;
    font: inherit;
    font-size: 0.78rem;
    text-transform: none;
    font-weight: 600;
    color: var(--muted);
    cursor: pointer;
    width: 100%;
    text-align: right;
  }
  table.payees th.on button.th { color: var(--ink); font-weight: 600; }
  /* On a phone the bar is a sliver, and the four remaining columns have to fit
     without the Total (the default sort) sliding off into the scroll container. */
  @media (max-width: 640px) {
    table.payees .pname { max-width: 30vw; }
    table.payees th,
    table.payees td { padding: 0.35rem 0.25rem; font-size: 0.82rem; }
    table.payees button.th { padding: 0.35rem 0.25rem; font-size: 0.7rem; letter-spacing: 0; }
  }

  .tooltip {
    position: absolute;
    background: var(--surface);
    border: var(--border-heavy);
    border-radius: 8px;
    padding: 0.45rem 0.6rem;
    font-size: 0.82rem;
    pointer-events: none;
    box-shadow: var(--shadow-md);
    white-space: nowrap;
    z-index: 5;
  }
  .tt-title { font-weight: 600; margin-bottom: 0.2rem; }
  .tt-row { display: flex; align-items: center; gap: 0.35rem; }
  .tt-key { width: 10px; height: 3px; border-radius: 2px; display: inline-block; }
  /* What changed: the figure is the point, its colour says which way. */
  .movers { max-width: 40rem; }
  .mv-row { display: grid; grid-template-columns: minmax(0, 1fr) auto 7rem; gap: 1rem; align-items: baseline; color: inherit; text-decoration: none; padding: 0.35rem 0; border-bottom: var(--border-thin); font-size: 0.9rem; }
  .mv-row:hover { background: var(--grey-100); }
  .mv-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mv-val { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .mv-ctx { font-size: 0.8rem; font-variant-numeric: tabular-nums; }
  @media (max-width: 640px) {
    .picker { width: 100%; }
    .modes { width: 100%; }
    .modes button { flex: 1; min-height: 44px; }
    .step { width: 100%; justify-content: space-between; }
    .step button { min-width: 44px; min-height: 44px; }
    .dates { width: 100%; flex-wrap: nowrap; }
    .dates input { flex: 1 1 0; min-width: 0; padding-inline: 0.3rem; }
    .split .p { display: none; }
    .split { gap: 0.35rem 0.4rem; font-size: 0.82rem; }
    .list { columns: 1; }
    a.ln { padding: 0.5rem 0; }
    table.heat th, table.heat td { padding: 0.35rem 0.3rem; font-size: 0.8rem; }
    table.heat td:first-child { max-width: 6.5rem; }
    table.heat td.heatcell a.cell { padding: 0.5rem 0.3rem; min-width: 2rem; }
    .mv-row { grid-template-columns: minmax(0, 1fr) auto; gap: 0.5rem; padding: 0.55rem 0; }
    .against { width: 100%; text-align: center; margin-top: calc(-1 * var(--space-4)); }
    .section-head.read { flex-wrap: nowrap; }
    .read h2 { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .read .total { white-space: nowrap; }
    /* Rest the treemap's blocks under the finger: no grey flash, no long-press menu. */
    .tl, a.ln { -webkit-tap-highlight-color: transparent; }
    .mv-ctx { display: none; }
    .tooltip { display: none; }
  }
</style>
