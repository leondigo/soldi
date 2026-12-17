<script lang="ts">
  // Part-to-whole ring + legend. Slices are drawn as dashed strokes on one
  // circle, which gives an exact 2px surface gap between neighbours for free.
  //
  // Colours are the fixed categorical slots (--cat-1..8), assigned in order and
  // NEVER cycled: anything past the 7th slice folds into a grey "Other", so two
  // slices can never share a hue. Three of the light-mode slots sit under 3:1
  // against the surface, so the legend carries the name AND the amount — colour
  // is never the only way to read a value.
  import { formatCents } from './format';

  type Slice = { id: string | number; label: string; value: number; href?: string; title?: string; color?: string };

  let {
    slices,
    size = 190,
    centerLabel = 'total',
    max = 7,
    legend = true,
    compact = false,
  }: {
    /** Positive values only; sorted biggest-first by the caller or here. */
    slices: Slice[];
    size?: number;
    centerLabel?: string;
    /** Slices past this many are folded into "Other". */
    max?: number;
    /** Off when the ring sits beside a list that already names the slices. */
    legend?: boolean;
    /** Phone: names and shares beside the ring; tapping a slice or its name puts
     *  the amount in the middle. Tiny slices are reached through their name. */
    compact?: boolean;
  } = $props();

  // A mouse hovers, a finger picks. Touch also fires enter/leave, so those only
  // count when a real mouse sent them.
  let pointed = $state<string | number | null>(null);
  let picked = $state<string | number | null>(null);
  const hovered = $derived(pointed ?? picked);
  const enter = (e: PointerEvent, id: string | number) => { if (e.pointerType === 'mouse') pointed = id; };
  const leave = () => (pointed = null);
  const pick = (id: string | number) => (picked = picked === id ? null : id);
  const short = (t: string) => (t.length > 14 ? `${t.slice(0, 13).trimEnd()}…` : t);

  const sorted = $derived([...slices].filter((s) => s.value > 0).sort((a, b) => b.value - a.value));
  const shown = $derived.by((): Slice[] => {
    if (sorted.length <= max) return sorted;
    const head = sorted.slice(0, max - 1);
    const rest = sorted.slice(max - 1);
    return [
      ...head,
      { id: '__other', label: `Other (${rest.length})`, value: rest.reduce((s, r) => s + r.value, 0) },
    ];
  });
  const total = $derived(shown.reduce((s, x) => s + x.value, 0));
  // A caller that draws the same series elsewhere (the grouped bars) passes its
  // own colour so the two can never disagree.
  const color = (i: number, s: Slice) =>
    s.color ?? (s.id === '__other' ? 'var(--cat-other)' : `var(--cat-${(i % 8) + 1})`);

  // Ring geometry. r is chosen so the stroke sits inside the viewBox.
  const W = $derived(compact ? 17 : 20); // stroke width
  const r = $derived((size - W) / 2 - 1);
  const C = $derived(2 * Math.PI * r);
  const GAP = 2; // px of surface between neighbouring arcs

  type Arc = { s: Slice; color: string; len: number; offset: number; pctText: string };
  const arcs = $derived.by((): Arc[] => {
    const out: Arc[] = [];
    let acc = 0;
    shown.forEach((s, i) => {
      const frac = total > 0 ? s.value / total : 0;
      const full = frac * C;
      out.push({
        s,
        color: color(i, s),
        // A single 100% slice gets no gap — it would draw a nick in a full ring.
        len: Math.max(0.5, shown.length > 1 ? full - GAP : full),
        offset: -acc,
        pctText: `${Math.round(frac * 100)}%`,
      });
      acc += full;
    });
    return out;
  });

  const active = $derived(arcs.find((a) => a.s.id === hovered) ?? null);
  const pctOf = (v: number) => (total > 0 ? Math.round((v / total) * 100) : 0);
</script>

<div class="donut-wrap" class:compact>
  {#if total === 0}
    <p class="muted" style="margin:0;">Nothing to show.</p>
  {:else}
    <svg
      viewBox={`0 0 ${size} ${size}`}
      style={`width:${size}px;height:${size}px;flex:none;`}
      role="img"
      aria-label={`${centerLabel} ${formatCents(total)} split by ${shown.length} slices`}
    >
      <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
        {#each arcs as a (a.s.id)}
          <circle
            class="arc"
            class:dim={hovered !== null && hovered !== a.s.id}
            cx={size / 2}
            cy={size / 2}
            {r}
            fill="none"
            stroke={a.color}
            stroke-width={hovered === a.s.id ? W + 4 : W}
            stroke-dasharray={`${a.len} ${C - a.len}`}
            stroke-dashoffset={a.offset}
            onpointerenter={(e) => enter(e, a.s.id)}
            onpointerleave={leave}
            onclick={() => pick(a.s.id)}
            role="presentation"
          ><title>{a.s.label} — {formatCents(a.s.value)} ({a.pctText})</title></circle>
        {/each}
      </g>
      <text class="c-value" x={size / 2} y={size / 2 - 2} text-anchor="middle">
        {formatCents(active ? active.s.value : total)}
      </text>
      <text class="c-label" x={size / 2} y={size / 2 + 15} text-anchor="middle">
        {active ? short(active.s.label) : centerLabel}
      </text>
    </svg>

    {#if legend && compact}
    <ul class="picks">
      {#each arcs as a (a.s.id)}
        <li>
          <button class:on={picked === a.s.id} class:dim={hovered !== null && hovered !== a.s.id} aria-pressed={picked === a.s.id} onclick={() => pick(a.s.id)}>
            <span class="sw" style={`background:${a.color}`}></span>
            <span class="pn">{a.s.label}</span>
            <span class="pc">{a.pctText}</span>
          </button>
        </li>
      {/each}
    </ul>
    {:else if legend}
    <ul class="legend-list">
      {#each arcs as a (a.s.id)}
        <li
          class:dim={hovered !== null && hovered !== a.s.id}
          onpointerenter={(e) => enter(e, a.s.id)}
          onpointerleave={leave}
        >
          <span class="sw" style={`background:${a.color}`}></span>
          {#if a.s.href}
            <a class="nm" href={a.s.href} title={a.s.title}>{a.s.label}</a>
          {:else}
            <span class="nm" title={a.s.title}>{a.s.label}</span>
          {/if}
          <span class="amt">{formatCents(a.s.value)}</span>
          <span class="pc">{pctOf(a.s.value)}%</span>
        </li>
      {/each}
    </ul>
    {/if}
  {/if}
</div>

<style>
  .donut-wrap { display: flex; gap: 1.1rem; align-items: center; flex-wrap: wrap; }
  .arc { transition: stroke-width 0.12s ease, opacity 0.12s ease; cursor: default; }
  .arc.dim, li.dim, button.dim { opacity: 0.45; }
  .c-value { font-size: 15px; font-weight: 650; fill: var(--ink); font-variant-numeric: tabular-nums; }
  .c-label { font-size: 11px; fill: var(--muted); }

  .legend-list { list-style: none; margin: 0; padding: 0; min-width: 210px; flex: 1; }
  .legend-list li {
    display: grid;
    grid-template-columns: 10px minmax(0, 1fr) auto 2.6rem;
    gap: 0.5rem;
    align-items: center;
    padding: 0.16rem 0;
    font-size: 0.88rem;
  }
  .compact { flex-wrap: nowrap; gap: var(--space-5); }
  .picks { list-style: none; margin: 0; padding: 0; flex: 1; min-width: 0; }
  .picks button { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto; gap: 0.45rem; align-items: center; width: 100%; min-height: 34px; padding: 0.15rem 0; background: none; border-radius: 0; text-align: left; text-transform: none; font-size: 0.82rem; line-height: 1.15; }
  .picks button.on { font-weight: var(--weight-black); }
  .pn { overflow-wrap: anywhere; }
  .sw { width: 10px; height: 10px; border-radius: 3px; }
  .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: inherit; }
  a.nm:hover { color: var(--accent); }
  .amt { font-variant-numeric: tabular-nums; }
  .pc { font-variant-numeric: tabular-nums; color: var(--muted); text-align: right; }
</style>
