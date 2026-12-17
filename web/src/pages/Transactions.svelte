<script lang="ts">
  import { api, type Account, type Category, type CategoryGroup, type SplitPart, type Transaction } from '../lib/api';
  import { formatCents, formatEuros, parseAmountToCents, todayIso, currentMonth, shortDate, monthLabel, addMonths } from '../lib/format';
  import CategoryPicker from '../lib/CategoryPicker.svelte';
  import SplitEditor from '../lib/SplitEditor.svelte';
  import OffsetPicker from '../lib/OffsetPicker.svelte';
  import { tick } from 'svelte';
  import { viewport } from '../lib/viewport.svelte';
  import { swipeRight } from '../lib/swipe';

  let accounts = $state<Account[]>([]);
  let categories = $state<Category[]>([]);
  let groups = $state<CategoryGroup[]>([]);
  let rows = $state<Transaction[]>([]);
  let total = $state(0);
  let loaded = $state(false); // until the first answer, an empty list means nothing
  // What the whole filtered set adds up to (server-side, not just the loaded page).
  let summary = $state({ income: 0, expenses: 0 });
  let error = $state('');
  let notice = $state('');

  const PAGE = 200;

  // Filters — the Dashboard links in with ?uncategorized=1 or ?category=<id>
  const hashParams = new URLSearchParams(location.hash.split('?')[1] ?? '');
  type Range = 'month' | 'last30' | 'last90' | 'year' | 'all' | 'custom';
  const RANGES: { value: Range; label: string }[] = [
    { value: 'month', label: 'Month' },
    { value: 'last30', label: 'Last 30 days' },
    { value: 'last90', label: 'Last 90 days' },
    { value: 'year', label: 'This year' },
    { value: 'all', label: 'All time' },
    { value: 'custom', label: 'Custom…' },
  ];
  // Links from other screens say which period they mean (?month=, or ?range=all
  // for "this category over the whole window") — a category link that silently
  // landed on the current month showed an empty list for a row that had money.
  const hashRange = hashParams.get('range') as Range | null;
  let range = $state<Range>(
    hashParams.get('month') ? 'month' : hashRange && RANGES.some((r) => r.value === hashRange) ? hashRange : 'month'
  );
  let month = $state(hashParams.get('month') ?? currentMonth());
  let customFrom = $state(hashParams.get('from') ?? '');
  let customTo = $state(hashParams.get('to') ?? '');
  let filterAccount = $state(hashParams.get('account') ?? '');
  let filterCategory = $state(hashParams.get('category') ?? '');
  let direction = $state('');
  let filterExcluded = $state(''); // '' all · '0' hide excluded · '1' only excluded
  let search = $state(hashParams.get('q') ?? '');
  let onlyUncategorized = $state(hashParams.get('uncategorized') === '1');
  let sort = $state('date_desc');
  let groupBy = $state<'none' | 'day' | 'month'>('none');

  // Add-transaction form
  let fDate = $state(todayIso());
  let fAccount = $state('');
  let fSign = $state<-1 | 1>(-1);
  let fAmount = $state('');
  let fPayee = $state('');
  let fCategory = $state<number | null>(null);
  let fNotes = $state('');
  let formError = $state('');
  // The add form is folded everywhere: rows arrive by CSV and Telegram, typing
  // one in is the exception, and the form used to push the list a third of a
  // screen down. On a phone the filter selects fold too.
  let showAdd = $state(false);
  let showFilters = $state(!viewport.narrow);

  // Typing in the search box used to fire one request per keystroke, and a slow
  // early response could land after a fast later one.
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  function onSearch(v: string) {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => (search = v), 250);
  }

  const activeFilters = $derived(
    [filterAccount, filterCategory, direction, filterExcluded, search.trim(), onlyUncategorized ? '1' : ''].filter(Boolean).length
  );
  /** Cents belong to the rows; the phone's summary has one line to fit in. */
  const money = (c: number) => (viewport.narrow ? formatEuros(c) : formatCents(c));
  function clearFilters() {
    filterAccount = '';
    filterCategory = '';
    direction = '';
    filterExcluded = '';
    search = '';
    onlyUncategorized = false;
  }

  // Split: on the add form (splitMode) and inline on an existing row (splitId).
  let splitMode = $state(false);
  let splitId = $state<number | null>(null);
  let splitError = $state('');

  // Offsets: money coming back that UNDOES an earlier row — a refund, or a
  // friend paying you back. Opened per row; the picker lists recent expenses
  // with room left to absorb this amount. Deliberately an opt-in action rather
  // than a question the Inbox asks of every incoming row: most money arriving
  // really is ordinary income.
  let offsetId = $state<number | null>(null);

  async function linkOffset(tx: Transaction, targetIds: number[], allowExcess = false) {
    error = '';
    busy = true;
    try {
      await api.transactions.offset(tx.id, targetIds, allowExcess);
      offsetId = null;
      await loadRows(true);
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  async function unlinkOffset(tx: Transaction) {
    try {
      await api.transactions.unoffset(tx.id);
      await loadRows(true);
    } catch (e) {
      error = (e as Error).message;
    }
  }


  // Transfer form
  let showTransfer = $state(false);
  let tFrom = $state('');
  let tTo = $state('');
  let tAmount = $state('');
  let tDate = $state(todayIso());

  // Inline payee/notes editing
  let editId = $state<number | null>(null);
  // Phone only: the row whose tools are unfolded (CSS decides whether that shows).
  let openId = $state<number | null>(null);
  function rowTap(e: MouseEvent, id: number) {
    if ((e.target as HTMLElement).closest('input, button, a, select, .catpicker')) return;
    // Stacked rows, while selecting: a tap adds/removes the row, like any phone list.
    if (viewport.compact && selected.size > 0) {
      const tx = rows.find((r) => r.id === id);
      if (tx && !tx.transfer_group) toggleSelect(id, !selected.has(id));
      return;
    }
    openId = openId === id ? null : id;
  }
  let editPayee = $state('');
  let editNotes = $state('');
  let editDate = $state('');
  let editAccount = $state('');
  let editAmount = $state('');
  // The server refuses an amount change on these; say why instead of failing on save.
  const amountLock = (tx: Transaction) =>
    tx.transfer_group
      ? 'A transfer has two legs — delete it and enter it again'
      : tx.split_group
        ? 'One part of a split — undo the split to change the amount'
        : tx.offsets_id
          ? 'This row undoes another one — unlink it to change the amount'
          : '';
  // The row being edited or deleted. Its split parts / other transfer leg are
  // highlighted, because what happens to it happens to them too.
  let focusTx = $state<Transaction | null>(null);
  const isSibling = (tx: Transaction) =>
    focusTx !== null &&
    tx.id !== focusTx.id &&
    ((focusTx.split_group !== null && tx.split_group === focusTx.split_group) ||
      (focusTx.transfer_group !== null && tx.transfer_group === focusTx.transfer_group));

  // Bulk categorize
  let selected = $state<Set<number>>(new Set());
  let bulkCategory = $state<number | null>(null);
  let busy = $state(false);

  // The add form only offers categories matching the ± toggle; flipping the sign
  // drops a selection that no longer fits.
  const fKind = $derived(fSign === -1 ? 'expense' as const : 'income' as const);
  $effect(() => {
    if (fCategory !== null && categories.find((c) => c.id === fCategory)?.kind !== fKind) {
      fCategory = null;
    }
  });

  // Bulk selection: restrict the picker's categories when every selected row
  // points the same way; a mixed selection offers everything.
  const bulkKind = $derived.by(() => {
    const sel = rows.filter((r) => selected.has(r.id));
    if (sel.length === 0) return null;
    if (sel.every((r) => r.amount < 0)) return 'expense' as const;
    if (sel.every((r) => r.amount > 0)) return 'income' as const;
    return null;
  });

  function isoDaysAgo(n: number): string {
    const d = new Date(`${todayIso()}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
  }

  function rangeParams(): Record<string, string> {
    switch (range) {
      case 'month': return { month };
      case 'last30': return { from: isoDaysAgo(30) };
      case 'last90': return { from: isoDaysAgo(90) };
      case 'year': return { from: `${todayIso().slice(0, 4)}-01-01` };
      case 'all': return {};
      case 'custom': {
        const p: Record<string, string> = {};
        if (customFrom) p.from = customFrom;
        if (customTo) p.to = customTo;
        return p;
      }
    }
  }

  function listParams(offset: number): Record<string, string> {
    const params: Record<string, string> = onlyUncategorized ? {} : rangeParams();
    if (filterAccount) params.account_id = filterAccount;
    if (filterCategory) params.category_id = filterCategory;
    if (direction) params.direction = direction;
    if (filterExcluded) params.excluded = filterExcluded;
    if (search.trim()) params.q = search.trim();
    if (onlyUncategorized) params.uncategorized = '1';
    params.sort = sort;
    params.limit = String(PAGE);
    params.offset = String(offset);
    return params;
  }

  async function loadStatic() {
    try {
      const [acc, cat] = await Promise.all([api.accounts.list(), api.categories.list()]);
      accounts = acc;
      categories = cat.categories;
      groups = cat.groups;
      if (!fAccount && acc.length > 0) fAccount = String(acc[0]!.id);
    } catch (e) {
      error = (e as Error).message;
    }
  }

  // `keep` = refresh after editing a row: reload as many rows as are on screen
  // and keep the selection. Without it, changing one category after "load more"
  // threw the list back to its first page and dropped every ticked box.
  let loadSeq = 0;
  async function loadRows(keep = false) {
    if (!keep) error = '';
    const seq = ++loadSeq;
    try {
      const params = listParams(0);
      if (keep) params.limit = String(Math.min(500, Math.max(PAGE, rows.length)));
      const res = await api.transactions.list(params);
      if (seq !== loadSeq) return; // a newer request is already out
      rows = res.transactions;
      total = res.total;
      summary = res.summary;
      loaded = true;
      if (keep) {
        const ids = new Set(rows.map((r) => r.id));
        selected = new Set([...selected].filter((id) => ids.has(id)));
      } else {
        selected = new Set();
        notice = '';
      }
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function loadMore() {
    try {
      const res = await api.transactions.list(listParams(rows.length));
      rows = [...rows, ...res.transactions];
      total = res.total;
    } catch (e) {
      error = (e as Error).message;
    }
  }

  loadStatic();
  $effect(() => {
    void range, void month, void customFrom, void customTo, void filterAccount,
    void filterCategory, void direction, void filterExcluded, void search, void onlyUncategorized, void sort;
    loadRows();
  });

  function toggleSort(column: 'date' | 'amount') {
    if (column === 'date') sort = sort === 'date_desc' ? 'date_asc' : 'date_desc';
    else sort = sort === 'amount_asc' ? 'amount_desc' : 'amount_asc';
  }
  const sortArrow = (column: 'date' | 'amount') =>
    sort === `${column}_desc` ? ' ↓' : sort === `${column}_asc` ? ' ↑' : '';

  // Group rows for rendering. Transfers are excluded from subtotals — they are
  // not spending/income, just money moving between accounts.
  type Group = { key: string; label: string; rows: Transaction[]; net: number };
  const grouped = $derived.by((): Group[] => {
    if (groupBy === 'none') return [{ key: 'all', label: '', rows, net: 0 }];
    const out: Group[] = [];
    for (const tx of rows) {
      const key = groupBy === 'day' ? tx.date : tx.date.slice(0, 7);
      let g = out[out.length - 1];
      if (!g || g.key !== key) {
        const label = groupBy === 'day' ? dayLabel(tx.date) : monthLabel(key);
        g = { key, label, rows: [], net: 0 };
        out.push(g);
      }
      g.rows.push(tx);
      // Same definition the `spending` view uses server-side, so a month here
      // matches the Dashboard: advances are not spending, an offset is not income,
      // and a refunded row counts only for what it really cost.
      if (!tx.transfer_group && !tx.excluded && !tx.offsets_id && !tx.is_advance) {
        g.net += tx.amount + (tx.offset_sum ?? 0);
      }
    }
    return out;
  });

  function dayLabel(iso: string): string {
    const d = new Date(`${iso}T00:00:00Z`);
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
  }

  async function addTransaction(e: SubmitEvent) {
    e.preventDefault();
    formError = '';
    let amount: number;
    try {
      amount = fSign * Math.abs(parseAmountToCents(fAmount));
    } catch {
      formError = 'Amount must look like 12,50';
      return;
    }
    if (amount === 0) {
      formError = 'Amount must not be zero';
      return;
    }
    try {
      await api.transactions.create({
        account_id: Number(fAccount),
        date: fDate,
        amount,
        payee: fPayee.trim() || undefined,
        notes: fNotes.trim() || undefined,
        category_id: fCategory,
      });
      fAmount = '';
      fPayee = '';
      fNotes = '';
      await loadRows(true);
    } catch (err) {
      formError = (err as Error).message;
    }
  }

  // The add form's amount as signed cents; NaN while it is empty or malformed.
  const fAmountCents = $derived.by(() => {
    try {
      const cents = fSign * Math.abs(parseAmountToCents(fAmount));
      return cents === 0 ? NaN : cents;
    } catch {
      return NaN;
    }
  });

  // Add one purchase as several categorized parts (35 € Amazon = 20 sport + 15 shopping).
  async function addSplit(parts: SplitPart[]) {
    formError = '';
    splitError = '';
    busy = true;
    try {
      await api.transactions.createSplit({
        account_id: Number(fAccount),
        date: fDate,
        amount: fAmountCents,
        payee: fPayee.trim() || undefined,
        notes: fNotes.trim() || undefined,
        splits: parts,
      });
      fAmount = '';
      fPayee = '';
      fNotes = '';
      splitMode = false;
      await loadRows(true);
    } catch (e) {
      splitError = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  async function splitRow(tx: Transaction, parts: SplitPart[]) {
    splitError = '';
    busy = true;
    try {
      await api.transactions.split(tx.id, parts);
      splitId = null;
      await loadRows(true);
    } catch (e) {
      splitError = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  /** Merge every part of this row's split back into one transaction. */
  async function unsplitRow(tx: Transaction) {
    if (!confirm('Merge the parts of this split back into one transaction?')) return;
    try {
      await api.transactions.unsplit(tx.id);
      await loadRows(true);
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function addTransfer(e: SubmitEvent) {
    e.preventDefault();
    formError = '';
    let amount: number;
    try {
      amount = Math.abs(parseAmountToCents(tAmount));
    } catch {
      formError = 'Transfer amount must be a number like 100 or 52,30';
      return;
    }
    try {
      await api.transactions.transfer({
        from_account_id: Number(tFrom),
        to_account_id: Number(tTo),
        date: tDate,
        amount,
      });
      tAmount = '';
      showTransfer = false;
      await loadRows(true);
    } catch (err) {
      formError = (err as Error).message;
    }
  }

  async function setCategory(tx: Transaction, categoryId: number | null) {
    try {
      await api.transactions.update(tx.id, { category_id: categoryId });
      await loadRows(true);
    } catch (e) {
      error = (e as Error).message;
    }
  }

  // Flag/unflag any row as excluded: still counts toward the account balance,
  // but drops out of all spending/income/budget/analysis totals (like a transfer).
  async function toggleExclude(tx: Transaction) {
    try {
      await api.transactions.update(tx.id, { excluded: tx.excluded ? 0 : 1 });
      await loadRows(true);
    } catch (e) {
      error = (e as Error).message;
    }
  }

  function startEdit(tx: Transaction) {
    editId = tx.id;
    editPayee = tx.payee ?? '';
    editNotes = tx.notes ?? '';
    editDate = tx.date;
    editAccount = String(tx.account_id);
    editAmount = formatCents(Math.abs(tx.amount)).replace(/[^\d.,]/g, '');
    focusTx = tx;
  }

  function cancelEdit() {
    editId = null;
    focusTx = null;
  }

  async function saveEdit(tx: Transaction) {
    try {
      const data: Partial<Transaction> = { payee: editPayee.trim(), notes: editNotes.trim() };
      // Only send what changed: date/account carry sibling rules on the server.
      if (editDate !== tx.date) data.date = editDate;
      if (Number(editAccount) !== tx.account_id) data.account_id = Number(editAccount);
      if (!amountLock(tx)) {
        // The sign is the row's kind; a refund is an offset, not a flipped amount.
        const cents = Math.sign(tx.amount) * Math.abs(parseAmountToCents(editAmount));
        if (cents !== tx.amount) data.amount = cents;
      }
      await api.transactions.update(tx.id, data);
      cancelEdit();
      await loadRows(true);
    } catch (e) {
      error = (e as Error).message;
    }
  }

  function toggleSelect(id: number, checked: boolean) {
    const next = new Set(selected);
    if (checked) next.add(id);
    else next.delete(id);
    selected = next;
  }

  const selectableIds = $derived(rows.filter((r) => !r.transfer_group).map((r) => r.id));
  const allSelected = $derived(selectableIds.length > 0 && selectableIds.every((id) => selected.has(id)));

  function toggleSelectAll(checked: boolean) {
    selected = checked ? new Set(selectableIds) : new Set();
  }

  async function applyBulk() {
    if (selected.size === 0) return;
    busy = true;
    error = '';
    try {
      const asked = selected.size;
      const res = await api.transactions.bulkCategorize([...selected], bulkCategory);
      selected = new Set();
      notice = res.updated < asked
        ? `${res.updated} of ${asked} updated — the rest are refunds/offsets or point the other way (income vs expense)`
        : '';
      await loadRows(true);
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  async function remove(tx: Transaction) {
    const label = `${tx.date} ${tx.payee ?? tx.raw_description ?? ''} ${formatCents(tx.amount)}`;
    const warning = tx.transfer_group
      ? `Delete BOTH legs of this transfer?\n${label}`
      : tx.split_group && tx.source === 'import'
        ? `Delete this part of the split?\n${label}\nIts amount goes back into the first part, so the parts still match what the bank charged.`
        : `Delete this transaction?\n${label}`;
    // Paint the sibling highlight before the blocking confirm() freezes the page.
    focusTx = tx;
    await tick();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
    const ok = confirm(warning);
    focusTx = null;
    if (!ok) return;
    try {
      await api.transactions.remove(tx.id);
      await loadRows(true);
    } catch (e) {
      error = (e as Error).message;
    }
  }
</script>

{#if viewport.narrow}
  <!-- Phone: the month is the header, as on Dashboard and Budget. -->
  <div class="page-head">
    {#if onlyUncategorized}
      <h1>To categorize</h1>
    {:else if range === 'month'}
      <button class="ghost" onclick={() => (month = addMonths(month, -1))} aria-label="Previous month">←</button>
      <h1>{monthLabel(month)}</h1>
      <button class="ghost" onclick={() => (month = addMonths(month, 1))} aria-label="Next month">→</button>
    {:else}
      <h1>{range === 'custom' ? 'Custom dates' : RANGES.find((r) => r.value === range)?.label}</h1>
    {/if}
  </div>
{:else}
  <div class="page-head">
    <h1>Transactions</h1>
    <span class="spacer"></span>
    <button class="ghost toggle" class:active={showAdd} onclick={() => (showAdd = !showAdd)} data-tour="tx-add">+ add</button>
  </div>
{/if}

{#if showAdd}
<div class="card" data-tour="tx-add-form">
  <form class="row" onsubmit={addTransaction}>
    <input type="date" bind:value={fDate} required style="width: 10rem;" />
    <select bind:value={fAccount} required>
      {#each accounts as a (a.id)}<option value={String(a.id)}>{a.name}</option>{/each}
    </select>
    <span class="signtoggle" role="group" aria-label="Expense or income">
      <button type="button" class:active={fSign === -1} onclick={() => (fSign = -1)} title="Expense">−</button>
      <button type="button" class:active={fSign === 1} onclick={() => (fSign = 1)} title="Income">+</button>
    </span>
    <input type="text" bind:value={fAmount} placeholder="12,50" required style="width: 6rem;" inputmode="decimal" />
    <input type="text" bind:value={fPayee} placeholder="Payee" style="flex: 1; min-width: 8rem;" />
    {#if !splitMode}
      <CategoryPicker
        {categories}
        {groups}
        value={fCategory}
        kind={fKind}
        onchange={(id) => (fCategory = id)}
      />
    {/if}
    <input type="text" bind:value={fNotes} placeholder="Notes" style="width: 9rem;" />
    {#if !splitMode}
      <button class="primary" type="submit">Add</button>
    {/if}
    <button
      type="button"
      class="ghost"
      class:active={splitMode}
      onclick={() => { splitMode = !splitMode; splitError = ''; }}
      title="Split this amount across several categories">✂ Split</button
    >
    <button type="button" class="ghost" onclick={() => (showTransfer = !showTransfer)} data-tour="tx-transfer">Transfer…</button>
  </form>

  {#if splitMode}
    {#if Number.isNaN(fAmountCents)}
      <p class="muted" style="margin: 0.6rem 0 0;">Enter the total amount first, then split it below.</p>
    {:else}
      {#key fSign}
        <SplitEditor
          total={fAmountCents}
          {categories}
          {groups}
          {busy}
          error={splitError}
          onsave={addSplit}
          oncancel={() => (splitMode = false)}
        />
      {/key}
    {/if}
  {/if}

  {#if showTransfer}
    <form class="row" style="margin-top: 0.6rem;" onsubmit={addTransfer} data-tour="tx-transfer-form">
      <span class="muted">Transfer</span>
      <input type="date" bind:value={tDate} required style="width: 10rem;" />
      <select bind:value={tFrom} required>
        <option value="">from…</option>
        {#each accounts as a (a.id)}<option value={String(a.id)}>{a.name}</option>{/each}
      </select>
      <span class="muted">→</span>
      <select bind:value={tTo} required>
        <option value="">to…</option>
        {#each accounts as a (a.id)}<option value={String(a.id)}>{a.name}</option>{/each}
      </select>
      <input type="text" bind:value={tAmount} placeholder="100,00" required style="width: 7rem;" inputmode="decimal" />
      <button class="primary" type="submit">Move</button>
    </form>
  {/if}

  {#if formError}<p class="error" style="margin: 0.5rem 0 0;">{formError}</p>{/if}
</div>
{/if}

<div class="card">
  <!-- One bar: search always, the selects beside it (folded on a phone). -->
  <div class="row filters">
    <input type="search" value={search} oninput={(e) => onSearch(e.currentTarget.value)} placeholder={viewport.narrow ? 'Search' : 'Search payee, description, notes…'} aria-label="Search payee, description, notes" class="f-search" />
    {#if viewport.narrow}
      <button class="tool" class:primary={showFilters} aria-expanded={showFilters} onclick={() => (showFilters = !showFilters)}>filters{activeFilters > 0 ? ` · ${activeFilters}` : ''}</button>
      <button class="tool" class:primary={showAdd} aria-expanded={showAdd} aria-label="Add a transaction" onclick={() => (showAdd = !showAdd)} data-tour="tx-add">+</button>
    {/if}
    {#if showFilters}
      {#if !onlyUncategorized}
        <select bind:value={range} aria-label="Period">
          {#each RANGES as r (r.value)}<option value={r.value}>{r.label}</option>{/each}
        </select>
        {#if range === 'month' && !viewport.narrow}
          <span class="stepper">
            <button class="ghost" onclick={() => (month = addMonths(month, -1))} aria-label="Previous month">←</button>
            <input type="month" bind:value={month} aria-label="Month" />
            <button class="ghost" onclick={() => (month = addMonths(month, 1))} aria-label="Next month">→</button>
          </span>
        {:else if range === 'custom'}
          <span class="stepper">
            <input type="date" bind:value={customFrom} aria-label="From" />
            <span class="muted">→</span>
            <input type="date" bind:value={customTo} aria-label="To" />
          </span>
        {/if}
      {/if}
      <select bind:value={filterAccount} aria-label="Account">
        <option value="">All accounts</option>
        {#each accounts as a (a.id)}<option value={String(a.id)}>{a.name}</option>{/each}
      </select>
      <select bind:value={filterCategory} aria-label="Category">
        <option value="">All categories</option>
        {#each groups as g (g.id)}
          {@const cats = categories.filter((c) => c.group_id === g.id)}
          {#if cats.length > 0}
            <optgroup label={g.name}>
              {#each cats as c (c.id)}<option value={String(c.id)}>{c.name}</option>{/each}
            </optgroup>
          {/if}
        {/each}
      </select>
      <select bind:value={direction} aria-label="Direction">
        <option value="">In + out</option>
        <option value="expense">Expenses</option>
        <option value="income">Income</option>
        <option value="transfer">Transfers</option>
      </select>
      <select bind:value={filterExcluded} title="Rows flagged as excluded from totals" aria-label="Excluded rows">
        <option value="">Incl. excluded</option>
        <option value="0">Hide excluded</option>
        <option value="1">Only excluded</option>
      </select>
      <select bind:value={groupBy} aria-label="Group rows">
        <option value="none">No grouping</option>
        <option value="day">Group by day</option>
        <option value="month">Group by month</option>
      </select>
    {/if}
  </div>

  <!-- What the list adds up to. The figures cover every matching row, not just
       the ones loaded, and use the same definition as the Dashboard. -->
  <div class="sumline">
    {#if !viewport.narrow || activeFilters > 0}
    <span class="count">
      <strong>{total}</strong> {total === 1 ? 'transaction' : 'transactions'}{#if rows.length < total}<span class="muted"> · {rows.length} shown</span>{/if}
    </span>
    {/if}
    {#if summary.income !== 0 || summary.expenses !== 0}
      <span class="sums" title="Transfers, excluded rows, advances and refunds are not counted — same as the Dashboard">
        {#if summary.income !== 0}<span><span class="t-label">in</span> <strong class="pos">{money(summary.income)}</strong></span>{/if}
        {#if summary.expenses !== 0}<span><span class="t-label">out</span> <strong>{money(-summary.expenses)}</strong></span>{/if}
        {#if summary.income !== 0 && summary.expenses !== 0}
          <span><span class="t-label">net</span> <strong class:pos={summary.income + summary.expenses > 0} class:neg={summary.income + summary.expenses < 0}>{money(summary.income + summary.expenses)}</strong></span>
        {/if}
      </span>
    {/if}
    <span class="spacer"></span>
    {#if !viewport.narrow}
      <label class="row inboxonly">
        <input type="checkbox" bind:checked={onlyUncategorized} />
        Inbox only
      </label>
    {/if}
    {#if activeFilters > 0}
      <button class="ghost toggle" onclick={clearFilters}>✕ clear filters</button>
    {/if}
  </div>

  {#if selected.size > 0}
    <div class="row bulkbar">
      <strong>{selected.size} selected</strong>
      {#if viewport.compact && !allSelected}
        <button class="ghost" onclick={() => toggleSelectAll(true)}>all</button>
      {/if}
      <CategoryPicker
        {categories}
        {groups}
        value={bulkCategory}
        kind={bulkKind}
        placeholder="— pick or clear —"
        onchange={(id) => (bulkCategory = id)}
      />
      <button class="primary" onclick={applyBulk} disabled={busy}>Apply</button>
      <button class="ghost" onclick={() => (selected = new Set())}>Clear</button>
    </div>
  {/if}

  {#if error}<p class="error">{error}</p>{/if}
  {#if notice}<p class="muted">{notice}</p>{/if}

  {#if !loaded}
    <!-- nothing yet: "Nothing in December" would be a guess -->
  {:else if rows.length === 0}
    <p class="muted">
      {activeFilters > 0 ? 'Nothing matches these filters' : range === 'month' ? `Nothing in ${monthLabel(month)}` : 'No transactions'}
    </p>
  {:else}
    <div class="scroll-x">
      <table class="data stack tx">
        <thead>
          <tr>
            <th style="width: 1.5rem;">
              <input type="checkbox" checked={allSelected} onchange={(e) => toggleSelectAll(e.currentTarget.checked)} title="Select all" />
            </th>
            <th class="sortable" onclick={() => toggleSort('date')}>Date{sortArrow('date')}</th>
            <th>Account</th>
            <th>Payee / description</th>
            <th>Category</th>
            <th class="num sortable" onclick={() => toggleSort('amount')}>Amount{sortArrow('amount')}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {#each grouped as g (g.key)}
            {#if groupBy !== 'none'}
              <tr class="grouphead">
                <td colspan="5">{g.label}</td>
                <td class="num" class:pos={g.net > 0}>{formatCents(g.net)}</td>
                <td></td>
              </tr>
            {/if}
            {#each g.rows as tx (tx.id)}
              <!-- Phone: a row is two lines until tapped, then its tools unfold. The
                   tools are always visible on a wide screen, so no keyboard path is lost. -->
              <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
              <!-- Phone has no checkbox column: swipe a row right to select it. -->
              <tr
                class:excluded={tx.excluded}
                class:selected={selected.has(tx.id)}
                class:sibling={isSibling(tx)}
                class:editing={editId === tx.id}
                class:open={openId === tx.id || editId === tx.id || splitId === tx.id || offsetId === tx.id}
                onclick={(e) => rowTap(e, tx.id)}
                use:swipeRight={{
                  enabled: viewport.compact && !tx.transfer_group,
                  onSwipe: () => toggleSelect(tx.id, !selected.has(tx.id)),
                }}
              >
                <td class="c-chk">
                  {#if !tx.transfer_group}
                    <input
                      type="checkbox"
                      checked={selected.has(tx.id)}
                      onchange={(e) => toggleSelect(tx.id, e.currentTarget.checked)}
                    />
                  {/if}
                </td>
                <td class="muted c-date" style="white-space: nowrap;">
                  {#if editId === tx.id}
                    <input
                      class="cell-edit"
                      type="date"
                      bind:value={editDate}
                      disabled={tx.source === 'recurring'}
                      title={tx.source === 'recurring'
                        ? 'Posted by a recurring item — change its schedule in Recurring instead'
                        : tx.split_group
                          ? 'Moves every part of the split'
                          : tx.transfer_group
                            ? 'Moves both legs of the transfer'
                            : 'Date'}
                    />
                  {:else}
                    {shortDate(tx.date)}
                  {/if}
                </td>
                <td class="muted c-acct">
                  {#if editId === tx.id}
                    {@const archived = !accounts.some((a) => a.id === tx.account_id)}
                    <select
                      class="cell-edit"
                      bind:value={editAccount}
                      disabled={archived}
                      title={archived
                        ? 'This account is archived — its rows stay where they are'
                        : tx.split_group
                          ? 'Moves every part of the split'
                          : 'Account'}
                    >
                      {#if archived}<option value={String(tx.account_id)}>{tx.account_name}</option>{/if}
                      {#each accounts as a (a.id)}<option value={String(a.id)}>{a.name}</option>{/each}
                    </select>
                  {:else}
                    {tx.account_name}
                  {/if}
                </td>
                <td class="c-payee">
                  {#if editId === tx.id}
                    <span class="payee-edit">
                      <input class="cell-edit" type="text" bind:value={editPayee} placeholder="Payee" onkeydown={(e) => e.key === 'Enter' && saveEdit(tx)} />
                      <input class="cell-edit" type="text" bind:value={editNotes} placeholder="Notes" onkeydown={(e) => e.key === 'Enter' && saveEdit(tx)} />
                    </span>
                  {:else}
                    {tx.payee ?? tx.raw_description ?? ''}
                    {#if tx.excluded}<span class="badge" title="Excluded from all spending/income totals">excluded</span>{/if}
                    {#if tx.split_group}<span class="badge" title="One part of a split purchase — the parts sum to the original amount">split</span>{/if}
                    {#if tx.is_advance}<span class="badge" title="Money you fronted for someone else — kept out of all spending totals until it is repaid or written off">advance</span>{/if}
                    {#if tx.offsets_id}
                      <span class="badge" title="This money undoes an earlier transaction; it counts as neither income nor spending">↩ offset</span>
                    {:else if tx.is_advance && tx.offset_sum}
                      <span class="badge" title="Repaid so far; the rest is still owed to you">{formatCents(Math.abs(tx.amount + tx.offset_sum))} still owed</span>
                    {:else if tx.offset_sum}
                      <span class="badge" title="Partly or wholly paid back — spending counts the net amount">↩ {formatCents(-tx.offset_sum)} back</span>
                    {/if}
                    {#if tx.notes}<span class="muted"> · {tx.notes}</span>{/if}
                    {#if tx.payee && tx.raw_description && tx.payee !== tx.raw_description}
                      <span class="muted" title={tx.raw_description}> ⓘ</span>
                    {/if}
                  {/if}
                </td>
                <td class="c-cat">
                  {#if tx.transfer_group}
                    <span class="muted">transfer</span>
                  {:else if tx.offsets_id}
                    <span class="muted" title="Its identity is the link, not a category">
                      undoes {shortDate(tx.offset_target_date ?? '')}
                      {tx.offset_target_payee ?? tx.offset_target_category ?? ''}
                    </span>
                  {:else}
                    <CategoryPicker
                      {categories}
                      {groups}
                      value={tx.category_id}
                      kind={tx.amount < 0 ? 'expense' : 'income'}
                      placeholder="categorize…"
                      compact
                      onchange={(id) => setCategory(tx, id)}
                    />
                  {/if}
                </td>
                <td class="num c-amt" class:pos={tx.amount > 0}>
                  {#if editId === tx.id}
                    <span class="amt-edit">
                      <span>{tx.amount < 0 ? '−' : '+'}</span>
                      <input
                        class="cell-edit num"
                        type="text"
                        inputmode="decimal"
                        bind:value={editAmount}
                        disabled={!!amountLock(tx)}
                        title={amountLock(tx) || 'Amount'}
                        onkeydown={(e) => e.key === 'Enter' && saveEdit(tx)}
                      />
                    </span>
                  {:else if tx.offset_sum && !tx.is_advance}
                    <span class="struck muted">{formatCents(tx.amount)}</span>
                    <span>{formatCents(tx.amount + tx.offset_sum)}</span>
                  {:else}
                    {formatCents(tx.amount)}
                  {/if}
                </td>
                <td class="actions c-act" style="white-space: nowrap;">
                  {#if editId === tx.id}
                    <button class="primary" onclick={() => saveEdit(tx)}>save</button>
                    <button class="ghost" onclick={cancelEdit}>cancel</button>
                  {:else}
                    <button class="ghost" onclick={() => startEdit(tx)} title="Edit date, account, payee, notes, amount" aria-label="Edit">✎</button>
                    {#if !tx.transfer_group}
                      <button
                        class="ghost"
                        onclick={() => { splitId = splitId === tx.id ? null : tx.id; splitError = ''; }}
                        title="Split across categories"
                        aria-label="Split">✂</button>
                      {#if tx.split_group && !tx.offsets_id}
                        <button class="ghost" onclick={() => unsplitRow(tx)} title="Undo split — merge the parts back into one transaction" aria-label="Undo split">↺</button>
                      {/if}
                      <button class="ghost" onclick={() => toggleExclude(tx)} title={tx.excluded ? 'Include in totals' : 'Exclude from totals'} aria-label="Toggle excluded">{tx.excluded ? '◉' : '⊘'}</button>
                      {#if tx.offsets_id}
                        <button class="ghost" onclick={() => unlinkOffset(tx)} title={tx.split_group ? 'Unlink — this repayment covers several rows; all its parts merge back into one row in the Inbox' : 'Unlink — this stops undoing that transaction and returns to the Inbox'} aria-label="Unlink offset">↺</button>
                      {:else if tx.amount > 0}
                        <button
                          class="ghost"
                          class:active={offsetId === tx.id}
                          onclick={() => (offsetId = offsetId === tx.id ? null : tx.id)}
                          title="This money undoes an earlier expense — a refund, or someone paying you back"
                          aria-label="Offset an expense">↩</button>
                      {/if}
                    {/if}
                    <button class="ghost" onclick={() => remove(tx)} title="Delete" aria-label="Delete">✕</button>
                  {/if}
                </td>
              </tr>
              {#if offsetId === tx.id}
                <tr class="expand">
                  <td></td>
                  <td colspan="6">
                    <OffsetPicker
                      {tx}
                      {busy}
                      onlink={(targetIds, allowExcess) => linkOffset(tx, targetIds, allowExcess)}
                      oncancel={() => (offsetId = null)}
                    />
                  </td>
                </tr>
              {/if}
              {#if splitId === tx.id}
                <tr class="expand">
                  <td></td>
                  <td colspan="6">
                    <SplitEditor
                      total={tx.amount}
                      {categories}
                      {groups}
                      {busy}
                      error={splitError}
                      initial={[{ amount: tx.amount, category_id: tx.category_id }]}
                      onsave={(parts) => splitRow(tx, parts)}
                      oncancel={() => (splitId = null)}
                    />
                  </td>
                </tr>
              {/if}
            {/each}
          {/each}
        </tbody>
      </table>
    </div>
    {#if rows.length < total}
      <div style="text-align: center; margin-top: 0.75rem;">
        <button class="ghost" onclick={loadMore}>{Math.min(PAGE, total - rows.length)} more · {total - rows.length} left</button>
      </div>
    {/if}
  {/if}
</div>

<style>
  .signtoggle {
    display: inline-flex;
    border: 1px solid var(--baseline);
    border-radius: 8px;
    overflow: hidden;
  }
  .signtoggle button {
    border: none;
    border-radius: 0;
    background: transparent;
    padding: 0.4rem 0.7rem;
    color: var(--muted);
  }
  .signtoggle button.active {
    background: var(--accent);
    color: #fff;
  }
  button.ghost.active {
    background: var(--accent);
    color: #fff;
  }
  th.sortable {
    cursor: pointer;
    user-select: none;
  }
  tr.grouphead td {
    background: var(--grey-100);
    font-weight: 600;
    font-size: 0.85rem;
  }
  .bulkbar {
    background: var(--grey-100);
    padding: 0.5rem;
    border-radius: 8px;
    margin-bottom: 0.75rem;
    /* Stays in reach while you tick rows further down a long list. */
    position: sticky;
    top: 0.4rem;
    z-index: 4;
  }
  .filters { margin-bottom: var(--space-4); }
  .filters .f-search { flex: 1 1 14rem; min-width: 10rem; }
  .filters select { max-width: 11.5rem; }
  .stepper { display: inline-flex; align-items: center; gap: 0.15rem; }
  .stepper input[type='month'] { width: 9.5rem; }
  .stepper input[type='date'] { width: 9.5rem; }
  .sumline {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2) var(--space-8);
    margin-bottom: var(--space-4);
    font-size: var(--text-body-size);
  }
  .sumline .sums { display: inline-flex; flex-wrap: wrap; gap: var(--space-1) var(--space-7); }
  .sumline strong { font-variant-numeric: tabular-nums; }
  .sumline .inboxonly { gap: 0.3rem; font-size: var(--text-small); }
  /* Rows: the list is the page, so each row is as short as its text allows. */
  /* Row layout switches at 900px, not 640: an upright tablet gets the stacked
     phone rows (viewport.compact), the rest of the page stays desktop. */
  @media (min-width: 901px) {
    table.tx :global(td) { padding-block: 0.3rem; }
    table.tx td.c-payee { max-width: 26rem; }
  }
  @media (hover: hover) and (min-width: 901px) {
    /* The tools are for the row you are on; the other forty stay quiet. */
    table.tx td.c-act button { opacity: 0.3; }
    table.tx tr:hover td.c-act button,
    table.tx tr:focus-within td.c-act button,
    table.tx tr.open td.c-act button,
    table.tx td.c-act button.active { opacity: 1; }
  }
  .struck {
    text-decoration: line-through;
    margin-right: 0.35rem;
    font-size: 0.85em;
  }
  /* The other parts / leg of the row being edited or deleted: it happens to them too. */
  :global(table.tx) tr.sibling td { background: var(--grey-100); }
  :global(table.tx) tr.sibling td:first-child { box-shadow: inset 4px 0 0 var(--ink); }
  /* Inline edit: the cell's own text becomes a field in place, at the row's size. */
  .cell-edit { padding: 0.15rem 0.35rem; font-size: 0.9rem; line-height: 1.3; }
  input.cell-edit[type='date'] { width: 8rem; }
  select.cell-edit { max-width: 8rem; }
  .payee-edit { display: flex; gap: 0.3rem; min-width: 12rem; }
  /* width 0 + flex: the inputs fill the cell instead of widening the table. */
  .payee-edit input { flex: 1 1 0; width: 0; min-width: 0; }
  .amt-edit { display: inline-flex; align-items: center; gap: 0.2rem; }
  .amt-edit input { width: 5.5rem; text-align: right; }
  tr.excluded td {
    opacity: 0.55;
  }
  /* Phone and upright tablet: one transaction is a small grid — what and how
     much on the first line, when and where on the second, the category, then
     the tools. The first rules repeat app.css's phone-only table.data.stack
     base, so the rows also stack between 641 and 900px. */
  @media (max-width: 900px) {
    table.tx thead { display: none; }
    table.tx, table.tx tbody { display: block; }
    table.tx tr {
      display: grid;
      gap: 0.15rem var(--space-3);
      align-items: center;
      border-bottom: var(--border-thin);
    }
    table.tx :global(td) { display: block; padding: 0; border: 0; min-width: 0; }
    table.tx :global(td:empty) { display: none; }
    table.tx :global(td.num) { text-align: right; }
    table.tx :global(td.actions) { display: flex; flex-wrap: wrap; gap: 0.1rem; }
    table.tx tr.expand { display: block; padding: 0.3rem 0 0.6rem; }
    table.tx tr {
      grid-template-columns: auto minmax(0, 1fr) minmax(0, 1.5fr) auto;
      grid-template-areas:
        'payee payee payee amt'
        'date cat cat cat'
        'acct acct acct acct'
        'act act act act';
      /* Vertical scroll stays the browser's; sideways is the select swipe. */
      touch-action: pan-y;
    }
    /* Editing: the fields need room the read-only text did not — payee and notes
       get a line, date + amount the next, account + category the third. */
    table.tx tr.editing {
      grid-template-areas:
        'payee payee payee payee'
        'date date amt amt'
        'acct acct cat cat'
        'act act act act';
    }
    table.tx tr.editing select.cell-edit { max-width: none; width: 100%; }
    table.tx td.c-chk { display: none; }
    /* Selected: the thick black bar of the interaction colour, not a tint. */
    table.tx tr.selected { box-shadow: inset 5px 0 0 var(--ink); padding-left: 0.6rem; }
    table.tx tr:not(.expand):not(.grouphead) { cursor: pointer; }
    table.tx tr.open { background: var(--grey-100); }
    table.tx tr:not(.open) td.c-act, table.tx tr:not(.open) td.c-acct { display: none; }
    table.tx td.c-acct { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; }
    table.tx tr.grouphead { display: flex; justify-content: space-between; padding: 0.4rem 0.3rem; }
    table.tx td.c-payee { grid-area: payee; }
    table.tx td.c-amt { grid-area: amt; align-self: start; }
    table.tx td.c-date { grid-area: date; font-size: 0.82rem; }
    table.tx td.c-acct { grid-area: acct; font-size: 0.82rem; }
    table.tx td.c-cat { grid-area: cat; text-align: right; font-size: 0.9rem; }
    table.tx td.c-cat :global(.catpicker) { width: 100% !important; }
    table.tx td.c-cat :global(.catpicker input:not(:focus)) {
      color: var(--muted); text-align: right; padding: 0; font-size: 0.9rem;
    }
    table.tx tr { padding: 0.45rem 0; }
    table.tx td.c-act { grid-area: act; white-space: normal !important; }
  }
  @media (max-width: 640px) {
    .filters .f-search { flex: 1 1 0; min-width: 0; }
    .tool { min-height: 44px; }
    .filters select { max-width: none; flex: 1 1 calc(50% - var(--space-2)); }
    .stepper { flex: 1 1 100%; }
    .stepper input { flex: 1; width: auto !important; }
    .sumline { gap: var(--space-1) var(--space-6); }
    .sumline .spacer { display: none; }
    .sumline .sums { gap: var(--space-1) var(--space-4); font-size: var(--text-small); }
  }
  .badge {
    display: inline-block;
    margin-left: 0.4rem;
    padding: 0.05rem 0.35rem;
    font-size: 0.7rem;
    border-radius: 6px;
    background: var(--grey-200);
    color: var(--muted);
    vertical-align: middle;
  }
</style>
