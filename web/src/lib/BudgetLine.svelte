<script lang="ts">
  // Spent against budget in one bar that carries its own numbers: "1.116 € spent"
  // on the left, "of 1.308 €" beside the black mark that is the budget. Under it,
  // the bar fills toward the mark. Past it, the mark moves inside and the extra is red.
  // Labels keep clear of the fill's end; they are also drawn twice, dark below and
  // white clipped to the fill, so a narrow screen never makes one unreadable.
  import { formatCents, formatEuros } from './format';
  let { spent, budget }: { spent: number; budget: number } = $props();
  const used = $derived(Math.max(0, spent));
  const scale = $derived(Math.max(used, budget, 1));
  const fill = $derived((used / scale) * 100);
  const mark = $derived((Math.max(0, budget) / scale) * 100);
  // Far past the budget there is no room left of the mark: the labels trade sides.
  const far = $derived(mark < 62);
  // Nearly spent: the budget's label steps inside the fill instead of straddling its end.
  const tight = $derived(fill > 64 && fill < mark);
</script>

{#snippet labels()}
  {#if far}
    <span class="lb" style={`left: calc(${mark}% + 10px)`}>of {formatEuros(budget)}</span>
    <span class="lb" style="right: 10px">{formatEuros(used)} spent</span>
  {:else}
    <span class="lb" style={`left: calc(${fill < 30 ? fill : 0}% + 10px)`}>{formatEuros(used)} spent</span>
    <span class="lb" style={`right: calc(${100 - (tight ? fill : mark)}% + 10px)`}>of {formatEuros(budget)}</span>
  {/if}
{/snippet}

<div class="bl" role="img" aria-label={`${formatCents(used)} spent of a budget of ${formatCents(budget)}`}>
  {@render labels()}
  <div class="on" style={`clip-path: inset(0 ${100 - fill}% 0 0)`}>
    <span class="in" style={`width: ${Math.min(fill, mark)}%`}></span>
    {@render labels()}
  </div>
  <span class="mark" style={`left: ${mark}%`}></span>
</div>

<style>
  .bl { position: relative; height: 34px; border-radius: var(--radius-sm); background: var(--grey-200); overflow: hidden; color: var(--ink); font-size: 0.85rem; line-height: 34px; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .on { position: absolute; inset: 0; background: var(--bad); color: var(--white); }
  .in { position: absolute; inset: 0 auto 0 0; background: var(--accent); }
  .lb { position: absolute; top: 0; }
  .mark { position: absolute; top: 0; bottom: 0; width: 4px; margin-left: -4px; background: var(--ink); }
</style>
