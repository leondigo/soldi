<script lang="ts">
  // Splits one amount across several categories. Used twice: inside the
  // add-transaction form, and inline on an existing row.
  //
  // Amounts are typed as unsigned magnitudes — the sign comes from the whole,
  // so a €35 expense can only ever be split into expenses. Nothing is saved
  // until the parts account for every cent (`remaining === 0`); we never
  // silently distribute a leftover.
  import { untrack } from 'svelte';
  import CategoryPicker from './CategoryPicker.svelte';
  import type { Category, CategoryGroup, SplitPart } from './api';
  import { formatCents, parseAmountToCents } from './format';

  let {
    total,
    categories,
    groups,
    initial = [],
    busy = false,
    error = '',
    onsave,
    oncancel,
  }: {
    /** The signed cents being split. */
    total: number;
    categories: Category[];
    groups: CategoryGroup[];
    initial?: { amount: number; category_id: number | null }[];
    busy?: boolean;
    error?: string;
    onsave: (parts: SplitPart[]) => void;
    oncancel: () => void;
  } = $props();

  type Line = { amount: string; category_id: number | null };

  const centsToInput = (cents: number) =>
    cents === 0 ? '' : `${Math.floor(Math.abs(cents) / 100)},${String(Math.abs(cents) % 100).padStart(2, '0')}`;

  // `initial` seeds the lines once; the editor owns them from then on.
  let lines = $state<Line[]>(
    untrack(() =>
      initial.length >= 2
        ? initial.map((p) => ({ amount: centsToInput(p.amount), category_id: p.category_id }))
        : [
            { amount: '', category_id: initial[0]?.category_id ?? null },
            { amount: '', category_id: null },
          ]
    )
  );

  const sign = $derived(total < 0 ? -1 : 1);
  const kind = $derived(total < 0 ? ('expense' as const) : ('income' as const));

  // NaN marks an unparseable field; empty means "not filled in yet" (0).
  const parsed = $derived(
    lines.map((l) => {
      if (l.amount.trim() === '') return 0;
      try {
        return Math.abs(parseAmountToCents(l.amount));
      } catch {
        return NaN;
      }
    })
  );
  const bad = $derived(parsed.some((n) => Number.isNaN(n)));
  const assigned = $derived(parsed.reduce((sum, n) => sum + (Number.isNaN(n) ? 0 : n), 0));
  const remaining = $derived(Math.abs(total) - assigned);
  const valid = $derived(!bad && lines.length >= 2 && remaining === 0 && parsed.every((n) => n > 0));

  function addLine() {
    lines = [...lines, { amount: '', category_id: null }];
  }

  function removeLine(i: number) {
    lines = lines.filter((_, j) => j !== i);
  }

  /** Pour whatever is unassigned into this line — the usual last step. */
  function fillRest(i: number) {
    const own = Number.isNaN(parsed[i]!) ? 0 : parsed[i]!;
    lines[i]!.amount = centsToInput(own + remaining);
  }

  function save() {
    if (!valid) return;
    onsave(lines.map((l, i) => ({ amount: sign * parsed[i]!, category_id: l.category_id })));
  }
</script>

<div class="splitbox">
  <div class="row" style="justify-content: space-between;">
    <strong>Split {formatCents(total)}</strong>
    <span class="muted" class:error={remaining !== 0 || bad}>
      {#if bad}
        amount must look like 12,50
      {:else if remaining === 0}
        fully assigned
      {:else}
        {formatCents(sign * remaining)} left
      {/if}
    </span>
  </div>

  {#each lines as line, i (i)}
    <div class="row" style="margin-top: 0.4rem;">
      <input
        type="text"
        bind:value={lines[i]!.amount}
        placeholder="0,00"
        style="width: 6rem;"
        inputmode="decimal"
      />
      <button
        type="button"
        class="ghost"
        onclick={() => fillRest(i)}
        disabled={remaining === 0}
        title="Assign the remaining amount to this part">rest</button
      >
      <CategoryPicker
        {categories}
        {groups}
        value={line.category_id}
        {kind}
        placeholder="— category —"
        onchange={(id) => (lines[i]!.category_id = id)}
      />
      <button
        type="button"
        class="ghost"
        onclick={() => removeLine(i)}
        disabled={lines.length <= 2}
        aria-label="Remove part">✕</button
      >
    </div>
  {/each}

  <div class="row" style="margin-top: 0.5rem;">
    <button type="button" class="ghost" onclick={addLine}>+ Add part</button>
    <span style="flex: 1;"></span>
    <button type="button" class="primary" onclick={save} disabled={!valid || busy}>Save split</button>
    <button type="button" class="ghost" onclick={oncancel}>Cancel</button>
  </div>

  {#if error}<p class="error" style="margin: 0.5rem 0 0;">{error}</p>{/if}
</div>

<style>
  .splitbox {
    background: var(--grey-100);
    border-radius: 8px;
    padding: 0.6rem;
    margin-top: 0.6rem;
  }
  @media (max-width: 640px) {
    .splitbox :global(.catpicker) { flex: 1 1 100%; width: 100% !important; }
  }
</style>
