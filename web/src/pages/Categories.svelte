<script lang="ts">
  import { api, type Category, type CategoryGroup } from '../lib/api';

  let groups = $state<CategoryGroup[]>([]);
  let categories = $state<Category[]>([]);
  let showArchived = $state(false);
  let error = $state('');
  let loaded = $state(false);
  let starterBusy = $state(false);

  let fGroupName = $state('');
  // per-group "new category" inputs, keyed by group id
  let newCat = $state<Record<number, { name: string; kind: 'expense' | 'income'; shortcode: string }>>({});

  async function load() {
    error = '';
    try {
      const res = await api.categories.list(showArchived);
      groups = res.groups;
      categories = res.categories;
      loaded = true;
      for (const g of res.groups) {
        if (!newCat[g.id]) newCat[g.id] = { name: '', kind: 'expense', shortcode: '' };
      }
    } catch (e) {
      error = (e as Error).message;
    }
  }

  $effect(() => {
    void showArchived;
    load();
  });

  async function addGroup(e: SubmitEvent) {
    e.preventDefault();
    try {
      await api.categories.createGroup({ name: fGroupName });
      fGroupName = '';
      await load();
    } catch (e2) {
      error = (e2 as Error).message;
    }
  }

  async function addCategory(groupId: number, e: SubmitEvent) {
    e.preventDefault();
    const form = newCat[groupId];
    if (!form || !form.name.trim()) return;
    try {
      await api.categories.create({
        group_id: groupId,
        name: form.name,
        kind: form.kind,
        shortcode: form.shortcode.trim() || null,
      });
      newCat[groupId] = { name: '', kind: 'expense', shortcode: '' };
      await load();
    } catch (e2) {
      error = (e2 as Error).message;
    }
  }

  async function renameCategory(c: Category) {
    const name = prompt('Category name:', c.name);
    if (!name || name === c.name) return;
    try {
      await api.categories.update(c.id, { name });
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function editShortcode(c: Category) {
    const shortcode = prompt('Telegram shortcode (empty to clear):', c.shortcode ?? '');
    if (shortcode === null) return;
    try {
      await api.categories.update(c.id, { shortcode: shortcode.trim() || null });
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function toggleCategoryArchived(c: Category) {
    try {
      await api.categories.update(c.id, { archived: c.archived ? 0 : 1 });
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function renameGroup(g: CategoryGroup) {
    const name = prompt('Group name:', g.name);
    if (!name || name === g.name) return;
    try {
      await api.categories.updateGroup(g.id, { name });
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function toggleGroupArchived(g: CategoryGroup) {
    try {
      await api.categories.updateGroup(g.id, { archived: g.archived ? 0 : 1 });
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  // A fresh install has only the two built-in categories (advances, interest).
  // Until the user has one of their own, offer the starter set instead of a
  // blank page.
  const onlyBuiltIn = $derived(loaded && categories.every((c) => c.is_advance || c.is_interest));

  async function loadStarter() {
    starterBusy = true;
    error = '';
    try {
      await api.categories.loadStarter();
      await load();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      starterBusy = false;
    }
  }

  // Search narrows the page to matching categories. A group whose own name
  // matches keeps all its categories; other groups show only their matches and
  // vanish when they have none.
  let q = $state('');
  const needle = $derived(q.trim().toLowerCase());
  const hit = (s: string | null) => !!s && s.toLowerCase().includes(needle);
  const catsOf = (g: CategoryGroup) =>
    categories.filter(
      (c) => c.group_id === g.id && (!needle || hit(g.name) || hit(c.name) || hit(c.shortcode))
    );
  const shownGroups = $derived(needle ? groups.filter((g) => catsOf(g).length > 0 || hit(g.name)) : groups);
</script>

<div class="page-head"><h1>Categories</h1></div>

{#if onlyBuiltIn}
  <div class="card starter" data-tour="starter">
    <h2>Start with a ready-made set?</h2>
    <p class="muted">
      Everyday groups and categories (groceries, rent, salary…), plus a few rules that file obvious
      merchants like Netflix or Spotify on their own. Rename, move or archive any of them later.
    </p>
    <button class="primary" onclick={loadStarter} disabled={starterBusy}>
      {starterBusy ? 'Loading…' : 'Load starter categories'}
    </button>
  </div>
{/if}

<div class="card">
  <form class="row" onsubmit={addGroup} data-tour="group-form">
    <input type="text" bind:value={fGroupName} placeholder="New group (e.g. Food & drink)" required style="flex: 1; min-width: 12rem;" />
    <button class="primary" type="submit">Add group</button>
    <span class="spacer"></span>
    <label class="row" style="gap: 0.3rem;">
      <input type="checkbox" bind:checked={showArchived} />
      Show archived
    </label>
  </form>
  <input type="search" bind:value={q} placeholder="Search categories, groups, shortcodes" style="width: 100%; margin-top: 0.6rem;" />
  {#if error}<p class="error" style="margin: 0.5rem 0 0;">{error}</p>{/if}
</div>

{#if groups.length === 0}
  <p class="muted">No groups yet</p>
{:else if shownGroups.length === 0}
  <p class="muted">Nothing matches "{q.trim()}"</p>
{/if}

{#each shownGroups as g (g.id)}
  <div class="card" style={g.archived ? 'opacity: 0.6;' : ''}>
    <div class="section-head">
      <div class="section-head"><h2>{g.name}{#if g.archived}<span class="muted"> (archived)</span>{/if}</h2></div>
      <span class="spacer"></span>
      <button class="ghost" onclick={() => renameGroup(g)} title="Rename" aria-label="Rename">✎</button>
      <button class="ghost" onclick={() => toggleGroupArchived(g)} title={g.archived ? 'Unarchive' : 'Archive'} aria-label={g.archived ? 'Unarchive' : 'Archive'}>{g.archived ? '↺' : '⊘'}</button>
    </div>

    {#if catsOf(g).length > 0}
      <table class="data stack cats" style="margin-bottom: 0.6rem;">
        <thead>
          <tr><th>Category</th><th>Kind</th><th>Shortcode</th><th></th></tr>
        </thead>
        <tbody>
          {#each catsOf(g) as c (c.id)}
            <tr style={c.archived ? 'opacity: 0.5;' : ''}>
              <td class="c-name">{c.name}</td>
              <td class="muted c-kind">{c.kind}</td>
              <td class="muted c-short">{c.shortcode ?? '—'}</td>
              <td class="actions c-act" style="white-space: nowrap; text-align: right;">
                <button class="ghost" onclick={() => renameCategory(c)} title="Rename" aria-label="Rename">✎</button>
                <button class="ghost" onclick={() => editShortcode(c)} title="Shortcode" aria-label="Shortcode">#</button>
                <button class="ghost" onclick={() => toggleCategoryArchived(c)} title={c.archived ? 'Unarchive' : 'Archive'} aria-label={c.archived ? 'Unarchive' : 'Archive'}>{c.archived ? '↺' : '⊘'}</button>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}

    {#if newCat[g.id] && !needle}
      <form class="row" onsubmit={(e) => addCategory(g.id, e)}>
        <input type="text" bind:value={newCat[g.id]!.name} placeholder="New category" style="flex: 1; min-width: 9rem;" />
        <select bind:value={newCat[g.id]!.kind}>
          <option value="expense">expense</option>
          <option value="income">income</option>
        </select>
        <input type="text" bind:value={newCat[g.id]!.shortcode} placeholder="shortcode" style="width: 7rem;" />
        <button type="submit">Add</button>
      </form>
    {/if}
  </div>
{/each}

<style>
  .starter p {
    max-width: 60ch;
  }
  @media (max-width: 640px) {
    table.cats tr {
      grid-template-columns: 1fr auto auto;
      grid-template-areas:
        'name kind short'
        'act act act';
    }
    table.cats td.c-name { grid-area: name; }
    table.cats td.c-kind { grid-area: kind; font-size: 0.82rem; }
    table.cats td.c-short { grid-area: short; font-size: 0.82rem; }
    table.cats td.c-act { grid-area: act; white-space: normal !important; }
  }
</style>
