<script lang="ts">
  import { api, type Category, type CategoryGroup, type SplitPart, type Transaction } from '../lib/api';
  import { formatCents, shortDate } from '../lib/format';
  import CategoryPicker from '../lib/CategoryPicker.svelte';
  import SplitEditor from '../lib/SplitEditor.svelte';
  import OffsetPicker from '../lib/OffsetPicker.svelte';

  let rows = $state<Transaction[]>([]);
  let loaded = $state(false); // "Inbox zero" only once we know, not while loading
  let categories = $state<Category[]>([]);
  let groups = $state<CategoryGroup[]>([]);
  let error = $state('');
  let busy = $state(false);
  let notice = $state('');

  // Inline "make a rule" state: which row is creating a rule, and the editable token.
  let ruleFor = $state<number | null>(null);
  let ruleToken = $state('');
  let ruleRename = $state('');
  let ruleCategory = $state<number | null>(null);

  // Inline payee editing
  let editId = $state<number | null>(null);
  let editPayee = $state('');

  // An imported shared bill lands HERE, so this is where it gets split into your
  // share plus an `anticipi` part — not on some other screen.
  let splitId = $state<number | null>(null);
  let splitError = $state('');

  // Money coming back. Offered as a quiet alternative to the category picker,
  // never as a question asked first: a positive row is far more often ordinary
  // income than a refund.
  let offsetId = $state<number | null>(null);

  async function splitRow(tx: Transaction, parts: SplitPart[]) {
    splitError = '';
    busy = true;
    try {
      await api.transactions.split(tx.id, parts);
      splitId = null;
      await load();
    } catch (e) {
      splitError = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  async function linkOffset(tx: Transaction, targetIds: number[], allowExcess = false) {
    error = '';
    busy = true;
    try {
      await api.transactions.offset(tx.id, targetIds, allowExcess);
      offsetId = null;
      await load(); // it is no longer uncategorized — it leaves the inbox
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  // Suggest the distinctive part of the bank string as a rule pattern: the partner
  // name (before " | "), first 1–2 words, minus trailing store codes. Editable by the user.
  function suggestToken(raw: string | null): string {
    if (!raw) return '';
    const partner = raw.split('|')[0]!.trim();
    const words = partner.split(/\s+/).filter((w) => !/^\d+$/.test(w));
    return words.slice(0, 2).join(' ').toLowerCase();
  }

  async function load() {
    error = '';
    try {
      const [cat, res] = await Promise.all([
        api.categories.list(),
        api.transactions.list({ uncategorized: '1', limit: '500' }),
      ]);
      categories = cat.categories;
      groups = cat.groups;
      rows = res.transactions;
      loaded = true;
    } catch (e) {
      error = (e as Error).message;
    }
  }
  load();

  async function categorize(tx: Transaction, categoryId: number | null) {
    if (categoryId === null) return;
    try {
      await api.transactions.update(tx.id, { category_id: categoryId });
      rows = rows.filter((r) => r.id !== tx.id); // leaves the inbox
    } catch (e) {
      error = (e as Error).message;
    }
  }

  function startRule(tx: Transaction) {
    ruleFor = tx.id;
    ruleToken = suggestToken(tx.raw_description ?? tx.payee);
    ruleRename = '';
    ruleCategory = null;
  }

  function startEdit(tx: Transaction) {
    editId = tx.id;
    editPayee = tx.payee ?? '';
  }

  async function savePayee(tx: Transaction) {
    try {
      await api.transactions.update(tx.id, { payee: editPayee.trim() });
      const row = rows.find((r) => r.id === tx.id);
      if (row) row.payee = editPayee.trim() || null;
      editId = null;
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function saveRule(tx: Transaction) {
    if (ruleCategory === null) { error = 'Pick a category first, then make the rule.'; return; }
    if (!ruleToken.trim()) { error = 'Rule pattern cannot be empty.'; return; }
    busy = true;
    error = '';
    try {
      await api.rules.create({
        pattern: ruleToken.trim(),
        category_id: ruleCategory,
        payee_rename: ruleRename.trim() || null,
      });
      // Categorize (and rename) this row too, then sweep the rest of the inbox with the new rule.
      await api.transactions.update(tx.id, {
        category_id: ruleCategory,
        ...(ruleRename.trim() ? { payee: ruleRename.trim() } : {}),
      });
      const r = await api.rules.reapply();
      ruleFor = null;
      notice = `Rule saved. It categorized ${r.categorized + 1} transaction${r.categorized === 0 ? '' : 's'}.`;
      await load();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  async function reapplyAll() {
    busy = true;
    error = '';
    try {
      const r = await api.rules.reapply();
      notice = `Re-applied rules: ${r.categorized} categorized, ${r.still_uncategorized} still in the inbox.`;
      await load();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<div class="page-head"><h1>Inbox</h1></div>

<div class="card" data-tour="inbox-count">
  <div class="row" style="justify-content: space-between;">
    <span><strong>{rows.length}</strong> uncategorized</span>
    <button class="ghost" onclick={reapplyAll} disabled={busy}>Re-apply rules</button>
  </div>
  {#if notice}<p class="muted" style="margin: 0.5rem 0 0;">{notice}</p>{/if}
  {#if error}<p class="error" style="margin: 0.5rem 0 0;">{error}</p>{/if}
</div>

<div class="card">
  {#if rows.length === 0}
    <p class="muted" data-tour={loaded ? 'inbox-empty' : undefined}>Inbox zero</p>
  {:else}
    <div class="scroll-x">
      <table class="data stack inbox">
        <thead>
          <tr><th>Date</th><th>Account</th><th>Description</th><th class="num">Amount</th><th>Category</th><th></th></tr>
        </thead>
        <tbody>
          {#each rows as tx, i (tx.id)}
            <tr>
              <td class="muted c-date" style="white-space: nowrap;">{shortDate(tx.date)}</td>
              <td class="muted c-acct">{tx.account_name}</td>
              <td class="c-desc">
                {#if editId === tx.id}
                  <span class="row" style="gap: 0.3rem;">
                    <input type="text" bind:value={editPayee} placeholder="Payee" style="width: 12rem;" />
                    <button class="primary" onclick={() => savePayee(tx)}>Save</button>
                    <button class="ghost" onclick={() => (editId = null)}>Cancel</button>
                  </span>
                {:else}
                  {tx.payee ?? tx.raw_description ?? ''}
                  {#if tx.payee && tx.raw_description && tx.payee !== tx.raw_description}
                    <span class="muted" title={tx.raw_description}> ⓘ</span>
                  {/if}
                  <button class="ghost" onclick={() => startEdit(tx)} title="Rename payee" aria-label="Rename payee">✎</button>
                {/if}
              </td>
              <td class="num c-amt" class:pos={tx.amount > 0}>{formatCents(tx.amount)}</td>
              <td class="c-cat" data-tour={i === 0 ? 'inbox-category' : undefined}>
                <CategoryPicker
                  {categories}
                  {groups}
                  value={tx.category_id}
                  kind={tx.amount < 0 ? 'expense' : 'income'}
                  placeholder="—"
                  allowClear={false}
                  onchange={(id) => categorize(tx, id)}
                />
              </td>
              <td class="actions c-act" style="white-space: nowrap;">
                <button
                  class="ghost"
                  class:active={splitId === tx.id}
                  onclick={() => { splitId = splitId === tx.id ? null : tx.id; offsetId = null; splitError = ''; }}
                  title="Split across categories — e.g. your share plus an advance you fronted for other people"
                  aria-label="Split">✂</button>
                {#if tx.amount > 0}
                  <button
                    class="ghost"
                    class:active={offsetId === tx.id}
                    onclick={() => { offsetId = offsetId === tx.id ? null : tx.id; splitId = null; }}
                    title="This money undoes an earlier expense — a refund, or someone paying you back"
                    aria-label="Offset an expense">↩</button>
                {/if}
                <button class="ghost" title="Always categorize like this" onclick={() => startRule(tx)} data-tour={i === 0 ? 'inbox-rule' : undefined}>＋rule</button>
              </td>
            </tr>
            {#if splitId === tx.id}
              <tr class="expand">
                <td></td>
                <td colspan="5">
                  <SplitEditor
                    total={tx.amount}
                    {categories}
                    {groups}
                    {busy}
                    error={splitError}
                    initial={[{ amount: tx.amount, category_id: null }]}
                    onsave={(parts) => splitRow(tx, parts)}
                    oncancel={() => (splitId = null)}
                  />
                </td>
              </tr>
            {/if}
            {#if offsetId === tx.id}
              <tr class="expand">
                <td></td>
                <td colspan="5">
                  <OffsetPicker
                    {tx}
                    {busy}
                    onlink={(targetIds, allowExcess) => linkOffset(tx, targetIds, allowExcess)}
                    oncancel={() => (offsetId = null)}
                  />
                </td>
              </tr>
            {/if}
            {#if ruleFor === tx.id}
              <tr class="expand">
                <td></td>
                <td colspan="5">
                  <div class="row" style="gap: 0.4rem; background: var(--grey-100); padding: 0.5rem; border-radius: 6px;">
                    <span class="muted">rows containing</span>
                    <input type="text" bind:value={ruleToken} style="width: 12rem;" placeholder="pattern" />
                    <span class="muted">rename to</span>
                    <input type="text" bind:value={ruleRename} style="width: 9rem;" placeholder="(optional)" />
                    <span class="muted">as</span>
                    <CategoryPicker
                      {categories}
                      {groups}
                      value={ruleCategory}
                      kind={tx.amount < 0 ? 'expense' : 'income'}
                      placeholder="— pick category —"
                      allowClear={false}
                      onchange={(id) => (ruleCategory = id)}
                    />
                    <button class="primary" disabled={busy} onclick={() => saveRule(tx)}>
                      Save rule
                    </button>
                    <button class="ghost" onclick={() => (ruleFor = null)}>Cancel</button>
                  </div>
                </td>
              </tr>
            {/if}
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  @media (max-width: 640px) {
    table.inbox tr {
      grid-template-columns: 1fr auto;
      grid-template-areas:
        'desc amt'
        'date acct'
        'cat cat'
        'act act';
    }
    table.inbox td.c-desc { grid-area: desc; }
    table.inbox td.c-amt { grid-area: amt; align-self: start; }
    table.inbox td.c-date { grid-area: date; font-size: 0.82rem; }
    table.inbox td.c-acct { grid-area: acct; font-size: 0.82rem; text-align: right; }
    table.inbox td.c-cat { grid-area: cat; }
    table.inbox td.c-cat :global(.catpicker) { width: 100% !important; }
    table.inbox td.c-act { grid-area: act; white-space: normal !important; }
  }
</style>
