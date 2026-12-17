<script lang="ts">
  import type { Category, CategoryGroup } from './api';

  let {
    categories,
    groups,
    value = null,
    kind = null,
    placeholder = '— category —',
    allowClear = true,
    width = '14rem',
    compact = false,
    onchange,
  }: {
    categories: Category[];
    groups: CategoryGroup[];
    value?: number | null;
    /** Only offer categories of this kind (derive from the transaction sign). null = all. */
    kind?: 'expense' | 'income' | null;
    placeholder?: string;
    /** Offer a "—" row that sets the value back to null. */
    allowClear?: boolean;
    width?: string;
    /** For table rows: show the category name alone (the group is in the tooltip
     *  and the dropdown) and no box until hovered — forty boxed inputs down a
     *  column outweigh the payees and amounts they annotate. */
    compact?: boolean;
    onchange: (id: number | null) => void;
  } = $props();

  const uid = `catpicker-${Math.random().toString(36).slice(2, 8)}`;

  let open = $state(false);
  let query = $state('');
  let highlight = $state(0);
  let inputEl = $state<HTMLInputElement | undefined>();
  let panelEl = $state<HTMLDivElement | undefined>();
  let panelStyle = $state('');

  const groupNameById = $derived(new Map(groups.map((g) => [g.id, g.name])));
  const selected = $derived(value === null ? null : (categories.find((c) => c.id === value) ?? null));
  const label = (c: Category) => `${groupNameById.get(c.group_id) ?? ''} / ${c.name}`;

  // Groups in their sort order, each with its kind- and query-filtered categories.
  const sections = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return groups
      .map((g) => ({
        group: g,
        cats: categories.filter(
          (c) =>
            c.group_id === g.id &&
            (kind === null || c.kind === kind) &&
            (q === '' || c.name.toLowerCase().includes(q) || g.name.toLowerCase().includes(q))
        ),
      }))
      .filter((s) => s.cats.length > 0);
  });

  // Flat list the keyboard walks; null is the clear row (only offered before typing).
  const options = $derived.by(() => {
    const flat: (Category | null)[] = sections.flatMap((s) => s.cats);
    return allowClear && query.trim() === '' ? [null, ...flat] : flat;
  });
  const indexOf = (c: Category | null) => options.indexOf(c);

  // The panel is position:fixed so it escapes overflow-x:auto table wrappers.
  function positionPanel() {
    const r = inputEl?.getBoundingClientRect();
    if (!r) return;
    const maxH = 280;
    const below = window.innerHeight - r.bottom;
    // Pin the panel inside the viewport: a picker at the right edge of a
    // phone would otherwise open half off-screen.
    const width = Math.min(Math.max(r.width, 220), window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    const base = `left: ${left}px; min-width: ${width}px; max-width: ${window.innerWidth - 16}px;`;
    panelStyle =
      below > maxH || below >= r.top
        ? `${base} top: ${r.bottom + 2}px; max-height: ${Math.min(maxH, below - 8)}px;`
        : `${base} bottom: ${window.innerHeight - r.top + 2}px; max-height: ${Math.min(maxH, r.top - 8)}px;`;
  }

  function openPanel() {
    if (open) return;
    query = '';
    highlight = 0;
    open = true;
    positionPanel();
  }

  function pick(c: Category | null) {
    open = false;
    inputEl?.blur();
    onchange(c ? c.id : null);
  }

  function onKeydown(e: KeyboardEvent) {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault();
        openPanel();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      highlight = Math.min(highlight + 1, options.length - 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      highlight = Math.max(highlight - 1, 0);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (highlight >= 0 && highlight < options.length) pick(options[highlight] ?? null);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      open = false;
      inputEl?.blur();
    } else if (e.key === 'Tab') {
      open = false;
    }
  }

  // Follow the trigger while the page scrolls/resizes (scrolling inside the panel is fine).
  $effect(() => {
    if (!open) return;
    const follow = (e?: Event) => {
      if (e && panelEl && e.target instanceof Node && panelEl.contains(e.target)) return;
      positionPanel();
    };
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    return () => {
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
    };
  });

  // Keep the highlighted row in view while arrowing through a long list.
  $effect(() => {
    if (!open || !panelEl) return;
    panelEl.querySelector(`[data-idx="${highlight}"]`)?.scrollIntoView({ block: 'nearest' });
  });
</script>

<span class="catpicker" class:compact style={`width: ${width};`} title={compact && selected ? label(selected) : undefined}>
  <input
    bind:this={inputEl}
    type="text"
    role="combobox"
    aria-expanded={open}
    aria-autocomplete="list"
    aria-controls={uid}
    value={open ? query : selected ? (compact ? selected.name : label(selected)) : ''}
    placeholder={open ? (selected ? label(selected) : 'search…') : placeholder}
    onfocus={openPanel}
    onclick={openPanel}
    oninput={(e) => {
      query = e.currentTarget.value;
      highlight = 0;
      if (!open) openPanel();
    }}
    onkeydown={onKeydown}
    onblur={() => (open = false)}
  />
  {#if open}
    <div class="panel" id={uid} role="listbox" bind:this={panelEl} style={panelStyle}>
      {#if options.length === 0}
        <div class="empty muted">no match</div>
      {/if}
      {#if allowClear && query.trim() === ''}
        <div
          class="opt clear"
          role="option"
          tabindex="-1"
          aria-selected={value === null}
          data-idx="0"
          class:hi={highlight === 0}
          onmousedown={(e) => {
            e.preventDefault();
            pick(null);
          }}
        >
          — none —
        </div>
      {/if}
      {#each sections as s (s.group.id)}
        <div class="ghead">{s.group.name}</div>
        {#each s.cats as c (c.id)}
          {@const i = indexOf(c)}
          <div
            class="opt"
            role="option"
            tabindex="-1"
            aria-selected={value === c.id}
            data-idx={i}
            class:hi={highlight === i}
            class:sel={value === c.id}
            onmousedown={(e) => {
              e.preventDefault();
              pick(c);
            }}
          >
            {c.name}
          </div>
        {/each}
      {/each}
    </div>
  {/if}
</span>

<style>
  .catpicker {
    display: inline-block;
    max-width: 100%;
  }
  .catpicker input {
    width: 100%;
  }
  .catpicker.compact input {
    text-overflow: ellipsis;
    padding-block: 0.2rem;
  }
  .catpicker.compact input:not(:focus):not(:hover) {
    border-color: transparent;
    background: transparent;
    box-shadow: none;
  }
  /* Nothing filed yet: the one state in the column that asks for a click. */
  .catpicker.compact input:placeholder-shown:not(:focus) {
    border: 1px dashed var(--muted);
  }
  .panel {
    position: fixed;
    z-index: 50;
    overflow-y: auto;
    background: var(--surface);
    border: var(--border-heavy);
    border-radius: 8px;
    box-shadow: var(--shadow-lg);
    padding: 0.25rem 0;
  }
  .ghead {
    position: sticky;
    top: 0;
    background: var(--surface);
    color: var(--muted);
    font-size: 0.72rem;
    font-weight: 600;
    padding: 0.35rem 0.6rem 0.15rem;
  }
  .opt {
    padding: 0.3rem 0.6rem 0.3rem 1.1rem;
    cursor: pointer;
    white-space: nowrap;
  }
  .opt.clear {
    padding-left: 0.6rem;
    color: var(--muted);
  }
  .opt.hi {
    background: var(--accent);
    color: #fff;
  }
  .opt.sel:not(.hi) {
    font-weight: 600;
  }
  .empty {
    padding: 0.4rem 0.6rem;
  }
</style>
