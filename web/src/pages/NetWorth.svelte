<script lang="ts">
  import { api } from '../lib/api';
  import { formatCents, currentMonth, monthLabel } from '../lib/format';
  import { viewport } from '../lib/viewport.svelte';
  import { lineScale, axisLabel, shortMonth } from '../lib/chart';

  let loaded = $state(false);
  let hasAccounts = $state(false);
  // Money you fronted for other people. It left your accounts, so balances are
  // already down, but it is owed back — carrying it here is what makes
  // income − expenses tie out to the change in balances. See migrations/0010.
  let advancesOutstanding = $state(0);
  let total = $state(0);
  let history = $state<{ month: string; total: number }[]>([]);
  let projection = $state<{ month: string; total: number; low: number; high: number }[]>([]);
  let horizon = $state(6);
  let error = $state('');
  let showTable = $state(false);

  async function load() {
    error = '';
    try {
      const [nw, proj] = await Promise.all([api.networth.get(12), api.networth.projection(horizon)]);
      hasAccounts = nw.accounts.length > 0;
      advancesOutstanding = nw.advances_outstanding;
      total = nw.total;
      history = nw.history;
      projection = proj.months.map((m) => ({ month: m.month, total: m.total, low: m.low, high: m.high }));
      loaded = true;
    } catch (e) {
      error = (e as Error).message;
    }
  }

  $effect(() => {
    void horizon;
    load();
  });

  // ---- Chart: one series (net worth); solid = actual, dashed = projected ----
  // Narrower viewBox on a phone so axis type renders at its nominal size.
  const W = $derived(viewport.narrow ? 360 : 720);
  const H = $derived(viewport.narrow ? 200 : 240);
  // Left holds only the first value label, which the line would otherwise start under.
  const M = { top: 16, right: 8, bottom: 22, left: 26 };
  const plotW = $derived(W - M.left - M.right);
  const plotH = $derived(H - M.top - M.bottom);

  type Point = { month: string; total: number; projected: boolean; low?: number; high?: number };
  const points = $derived.by((): Point[] => [
    ...history.map((h) => ({ ...h, projected: false })),
    ...projection.filter((p) => p.month > currentMonth()).map((p) => ({ ...p, projected: true })),
  ]);

  // A line need not start at zero. Anchoring a 23k–42k net worth at 0 squeezed
  // the whole story into the top third of the plot; the domain now hugs the
  // data and snaps outward to round ticks. Zero is kept only when the data
  // already comes close to it, where cutting it off would exaggerate the slope.
  const yDomain = $derived.by(() => {
    if (points.length === 0) return lineScale(0, 10000);
    const values = points.flatMap((p) => [p.total, p.low ?? p.total, p.high ?? p.total]);
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    return lineScale(lo >= 0 && lo < hi * 0.4 ? 0 : lo, hi);
  });
  const x = (i: number) => M.left + (points.length <= 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);
  const y = (v: number) => M.top + plotH - ((v - yDomain.min) / (yDomain.max - yDomain.min)) * plotH;

  function linePath(pts: { i: number; total: number }[]): string {
    return pts.map((p, k) => `${k === 0 ? 'M' : 'L'} ${x(p.i).toFixed(1)} ${y(p.total).toFixed(1)}`).join(' ');
  }
  const actualPts = $derived(points.map((p, i) => ({ ...p, i })).filter((p) => !p.projected));
  // Projection path starts at the last actual point so the line is continuous.
  const projPts = $derived.by(() => {
    const all = points.map((p, i) => ({ ...p, i }));
    const proj = all.filter((p) => p.projected);
    const lastActual = all.filter((p) => !p.projected).at(-1);
    return lastActual && proj.length > 0 ? [lastActual, ...proj] : proj;
  });

  // Uncertainty band: shaded area between the low and high projected net-worth
  // lines. Anchored at the last actual point (zero width there) so it fans out.
  const bandArea = $derived.by(() => {
    const all = points.map((p, i) => ({ ...p, i }));
    const proj = all.filter((p) => p.projected);
    if (proj.length === 0) return '';
    const lastActual = all.filter((p) => !p.projected).at(-1);
    const seq = [
      ...(lastActual ? [{ i: lastActual.i, low: lastActual.total, high: lastActual.total }] : []),
      ...proj.map((p) => ({ i: p.i, low: p.low ?? p.total, high: p.high ?? p.total })),
    ];
    const top = seq.map((p, k) => `${k === 0 ? 'M' : 'L'} ${x(p.i).toFixed(1)} ${y(p.high).toFixed(1)}`).join(' ');
    const bottom = seq.slice().reverse().map((p) => `L ${x(p.i).toFixed(1)} ${y(p.low).toFixed(1)}`).join(' ');
    return `${top} ${bottom} Z`;
  });

  const yTicks = $derived(yDomain.ticks);
  const labelEvery = $derived(Math.max(1, Math.ceil(points.length / 12)));

  let tip = $state<{ x: number; y: number; p: Point } | null>(null);
  function showTip(e: PointerEvent, p: Point, i: number) {
    const box = (e.currentTarget as SVGElement).closest('.chartwrap')!.getBoundingClientRect();
    const scale = box.width / W;
    tip = { x: x(i) * scale, y: y(p.total) * scale, p };
  }

  // The figure above the chart: where the projection ends, or the month under the
  // finger. On a phone that is the only tooltip.
  const end = $derived(projection.at(-1) ?? null);
  const read = $derived(
    viewport.narrow && tip ? tip.p : end ? { month: end.month, total: end.total, projected: true } : null
  );
</script>

<h1 class="sr">Net worth</h1>

{#if error}<p class="error">{error}</p>{/if}

{#if loaded}
<div class="tiles two">
  <div class="tile">
    <div class="label">Net worth</div>
    <div class="value">{formatCents(total)}</div>
  </div>
  {#if advancesOutstanding !== 0}
    <a class="tile" href="#/advances">
      <div class="label">Owed to me</div>
      <div class="value">{formatCents(advancesOutstanding)}</div>
    </a>
  {/if}
</div>

<div class="card">
  <div class="proj">
    {#if read && hasAccounts}
      <div class="tile">
        <div class="label">{read.projected ? 'Projected · ' : ''}{monthLabel(read.month)}</div>
        <div class="value">{formatCents(read.total)}</div>
      </div>
    {/if}
    <span class="spacer"></span>
    <div class="seg" role="group" aria-label="How far ahead to project">
      {#each [3, 6, 12] as n (n)}
        <button class:on={horizon === n} aria-pressed={horizon === n} aria-label={`${n} months`} onclick={() => (horizon = n)}>{n}m</button>
      {/each}
    </div>
  </div>

  {#if !hasAccounts}
    <p class="muted"><a href="#/accounts">Add an account →</a></p>
  {:else if points.length === 0}
    <p class="muted">No data yet</p>
  {:else if showTable}
    <table class="data">
      <thead><tr><th>Month</th><th class="num">Net worth</th><th></th></tr></thead>
      <tbody>
        {#each points as p (p.month)}
          <tr>
            <td>{monthLabel(p.month)}</td>
            <td class="num">{formatCents(p.total)}</td>
            <td class="muted">{p.projected ? 'projected' : ''}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {:else}
    <div class="chartwrap" style="position: relative;" role="group" aria-label="Net worth over time" onpointerleave={() => (tip = null)}>
      <svg class="plot" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Net worth history and projection">
        {#each yTicks as t (t)}
          <line x1="0" x2={W} y1={y(t)} y2={y(t)} stroke="var(--grid)" stroke-width="1" />
          <text class="ax" x="0" y={y(t) - 4}>{axisLabel(t)}</text>
        {/each}
        <line x1="0" x2={W} y1={M.top + plotH} y2={M.top + plotH} stroke="var(--baseline)" stroke-width="1" />

        {#if bandArea}
          <path d={bandArea} fill="var(--accent)" fill-opacity="0.12" stroke="none" />
        {/if}
        {#if actualPts.length > 0}
          <path d={linePath(actualPts)} fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
        {/if}
        {#if projPts.length > 1}
          <path d={linePath(projPts)} fill="none" stroke="var(--accent)" stroke-width="2" stroke-dasharray="5 4" stroke-linejoin="round" stroke-linecap="round" />
        {/if}

        {#each points as p, i (p.month)}
          {#if i % labelEvery === 0}
            <text class="ax" x={x(i)} y={H - 6} text-anchor="middle">{shortMonth(p.month)}</text>
          {/if}
          <rect
            role="presentation"
            x={points.length <= 1 ? M.left : x(i) - plotW / (points.length - 1) / 2}
            y={M.top}
            width={points.length <= 1 ? plotW : plotW / (points.length - 1)}
            height={plotH}
            fill="transparent"
            onpointerenter={(e) => showTip(e, p, i)}
            onpointermove={(e) => showTip(e, p, i)}
          />
        {/each}

        {#if tip}
          {@const i = points.indexOf(tip.p)}
          <line x1={x(i)} x2={x(i)} y1={M.top} y2={M.top + plotH} stroke="var(--baseline)" stroke-width="1" />
          <circle cx={x(i)} cy={y(tip.p.total)} r="4.5" fill="var(--accent)" stroke="var(--surface)" stroke-width="2" />
        {/if}
      </svg>
      {#if tip}
        <div class="tooltip" style={`left: ${tip.x + 12}px; top: ${Math.max(tip.y - 40, 0)}px;`}>
          <div class="tt-title">{monthLabel(tip.p.month)}{tip.p.projected ? ' · projected' : ''}</div>
          <strong>{formatCents(tip.p.total)}</strong>
        </div>
      {/if}
    </div>
  {/if}
  {#if hasAccounts && points.length > 0}
    <div class="row" style="margin-top: var(--space-5);">
      <button class="ghost toggle" onclick={() => (showTable = !showTable)}>{showTable ? 'chart' : 'table'}</button>
    </div>
  {/if}
</div>
{/if}

<style>
  a.tile { color: inherit; }
  .tiles.two { grid-template-columns: repeat(2, minmax(0, max-content)); column-gap: var(--space-14); }
  .proj { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-4); margin-bottom: var(--space-7); }
  .seg { display: inline-flex; gap: 2px; }
  .seg button { padding: 0.35rem 0.7rem; font-size: var(--text-small); }
  .seg button.on { background: var(--ink); color: var(--white); }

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
  .tt-title { font-weight: 600; margin-bottom: 0.15rem; }

  @media (max-width: 640px) {
    .tooltip { display: none; }
    .tiles.two { grid-template-columns: 1fr 1fr; column-gap: var(--space-7); }
    .seg button { min-height: 40px; }
    /* A finger along the chart reads months; up and down still scrolls the page. */
    .chartwrap { touch-action: pan-y; }
  }
</style>
