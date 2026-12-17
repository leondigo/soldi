<script lang="ts">
  import { api, type Category, type CategoryGroup, type Rule, type RuleTestResult } from '../lib/api';
  import { formatCents, shortDate } from '../lib/format';
  import CategoryPicker from '../lib/CategoryPicker.svelte';

  let rules = $state<Rule[]>([]);
  let categories = $state<Category[]>([]);
  let groups = $state<CategoryGroup[]>([]);
  let error = $state('');
  let notice = $state('');
  let busy = $state(false);

  // Add-rule form
  let nPattern = $state('');
  let nRegex = $state(false);
  let nCategory = $state<number | null>(null);
  let nPayee = $state('');
  let nPriority = $state('0');

  // Test-against-history
  let tPattern = $state('');
  let tRegex = $state(false);
  let test = $state<RuleTestResult | null>(null);

  // Search: pattern, category or payee rename. Client-side — every rule is
  // already loaded, and it's the only way to find one on a 5,000px phone page.
  let q = $state('');
  const shown = $derived.by(() => {
    const n = q.trim().toLowerCase();
    if (!n) return rules;
    return rules.filter((r) =>
      [r.pattern, r.category_name, r.payee_rename].some((s) => s && s.toLowerCase().includes(n))
    );
  });

  async function load() {
    error = '';
    try {
      const [r, cat] = await Promise.all([api.rules.list(), api.categories.list()]);
      rules = r.rules;
      categories = cat.categories;
      groups = cat.groups;
    } catch (e) {
      error = (e as Error).message;
    }
  }
  load();

  async function addRule(e: SubmitEvent) {
    e.preventDefault();
    error = '';
    if (!nPattern.trim() || nCategory === null) { error = 'Pattern and category are required.'; return; }
    busy = true;
    try {
      await api.rules.create({
        pattern: nPattern.trim(),
        category_id: nCategory,
        is_regex: nRegex ? 1 : 0,
        payee_rename: nPayee.trim() || null,
        priority: Number(nPriority) || 0,
      });
      nPattern = ''; nPayee = ''; nRegex = false; nPriority = '0'; nCategory = null;
      await load();
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }

  async function patch(rule: Rule, data: Partial<Rule>) {
    try {
      await api.rules.update(rule.id, data);
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function remove(rule: Rule) {
    if (!confirm(`Delete rule "${rule.pattern}" → ${rule.category_name}?`)) return;
    try {
      await api.rules.remove(rule.id);
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function runTest(e: SubmitEvent) {
    e.preventDefault();
    error = '';
    if (!tPattern.trim()) return;
    busy = true;
    try {
      test = await api.rules.test({ pattern: tPattern.trim(), is_regex: tRegex ? 1 : 0 });
    } catch (err) {
      error = (err as Error).message;
      test = null;
    } finally {
      busy = false;
    }
  }

  async function reapplyAll() {
    busy = true;
    error = '';
    try {
      const r = await api.rules.reapply();
      notice = `Re-applied: ${r.categorized} categorized, ${r.still_uncategorized} still uncategorized.`;
      await load();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<div class="page-head"><h1>Rules</h1></div>

<div class="card">
  <form class="row" onsubmit={addRule} data-tour="rule-form">
    <input type="text" bind:value={nPattern} placeholder="pattern (e.g. netto)" title="Matched against the bank description, by priority then longest pattern; first match wins. A rule only touches rows with no category." style="flex: 1; min-width: 8rem;" />
    <label class="row" style="gap: 0.3rem;"><input type="checkbox" bind:checked={nRegex} /> regex</label>
    <CategoryPicker
      {categories}
      {groups}
      value={nCategory}
      allowClear={false}
      onchange={(id) => (nCategory = id)}
    />
    <input type="text" bind:value={nPayee} placeholder="rename payee (optional)" style="width: 11rem;" />
    <input type="text" bind:value={nPriority} placeholder="prio" style="width: 4rem;" inputmode="numeric" />
    <button class="primary" type="submit" disabled={busy}>Add rule</button>
    <button type="button" class="ghost" onclick={reapplyAll} disabled={busy}>Re-apply all</button>
  </form>
  {#if notice}<p class="muted" style="margin: 0.5rem 0 0;">{notice}</p>{/if}
  {#if error}<p class="error" style="margin: 0.5rem 0 0;">{error}</p>{/if}
</div>

<div class="card" data-tour="rule-test">
  <strong>Test against history</strong>
  <form class="row" style="margin-top: 0.5rem;" onsubmit={runTest}>
    <input type="text" bind:value={tPattern} placeholder="pattern to test" style="flex: 1; min-width: 8rem;" />
    <label class="row" style="gap: 0.3rem;"><input type="checkbox" bind:checked={tRegex} /> regex</label>
    <button class="primary" type="submit" disabled={busy}>Test</button>
  </form>
  {#if test}
    <p style="margin: 0.6rem 0 0.3rem;">
      <strong>{test.total_matches}</strong> match — {test.uncategorized} uncategorized ·
      already labeled:
      {#each Object.entries(test.by_category) as [name, n]}<span class="muted">{name} ({n}) </span>{:else}<span class="muted">none</span>{/each}
    </p>
    {#if Object.keys(test.by_category).length > 1}
      <p class="error" style="margin: 0 0 0.3rem;">Spans several categories: ambiguous</p>
    {/if}
    <div class="scroll-x">
      <table class="data">
        <tbody>
          {#each test.sample as t (t.id)}
            <tr>
              <td class="muted" style="white-space: nowrap;">{shortDate(t.date)}</td>
              <td>{t.raw_description ?? t.payee ?? ''}</td>
              <td class="num" class:pos={t.amount > 0}>{formatCents(t.amount)}</td>
              <td class="muted">{t.category_name ?? '—'}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<div class="card">
  {#if rules.length === 0}
    <p class="muted">No rules yet.</p>
  {:else}
    <div class="row" style="margin-bottom: 0.6rem;">
      <input type="search" bind:value={q} placeholder="Search pattern, category, rename" style="flex: 1; min-width: 10rem;" />
      {#if q.trim()}<span class="muted t-small">{shown.length} of {rules.length}</span>{/if}
    </div>
    {#if shown.length === 0}<p class="muted">Nothing matches "{q.trim()}"</p>{/if}
    <div class="scroll-x">
      <table class="data stack rules">
        <thead>
          <tr><th>Pattern</th><th>Category</th><th>Rename</th><th class="num">Prio</th><th class="num">Hits</th><th>On</th><th></th></tr>
        </thead>
        <tbody>
          {#each shown as r (r.id)}
            <tr style={r.active ? '' : 'opacity: 0.5;'}>
              <td class="c-pat"><code>{r.pattern}</code>{#if r.is_regex}<span class="muted"> ·rx</span>{/if}</td>
              <td class="c-cat">
                <CategoryPicker
                  {categories}
                  {groups}
                  value={r.category_id}
                  allowClear={false}
                  compact
                  onchange={(id) => id !== null && patch(r, { category_id: id })}
                />
              </td>
              <td class="muted c-ren">{r.payee_rename ?? ''}</td>
              <td class="num c-prio">{r.priority || ''}</td>
              <td class="num c-hits">{r.hit_count || ''}</td>
              <td class="c-on">
                <input type="checkbox" checked={r.active === 1} onchange={(e) => patch(r, { active: e.currentTarget.checked ? 1 : 0 })} />
              </td>
              <td class="c-del"><button class="ghost" onclick={() => remove(r)} title="Delete" aria-label="Delete">✕</button></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  @media (max-width: 640px) {
    table.rules tr {
      grid-template-columns: 1fr auto auto;
      /* Two lines a rule, not three: the category sits beside the stats. */
      grid-template-areas:
        'pat on del'
        'cat prio hits'
        'ren ren ren';
    }
    table.rules td.c-pat { grid-area: pat; }
    table.rules td.c-on { grid-area: on; }
    table.rules td.c-del { grid-area: del; }
    table.rules td.c-cat { grid-area: cat; }
    table.rules td.c-cat :global(.catpicker) { width: 100% !important; }
    table.rules td.c-ren { grid-area: ren; font-size: 0.82rem; }
    table.rules td.c-prio { grid-area: prio; font-size: 0.82rem; color: var(--muted); }
    table.rules td.c-prio:not(:empty)::before { content: 'prio '; }
    table.rules td.c-hits { grid-area: hits; font-size: 0.82rem; color: var(--muted); }
    table.rules td.c-hits:not(:empty)::after { content: ' hits'; }
  }
</style>
