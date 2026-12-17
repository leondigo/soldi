<script lang="ts">
  import { api, type Account, type Transaction } from '../lib/api';
  import { viewport } from '../lib/viewport.svelte';
  import { formatCents, parseAmountToCents, shortDate } from '../lib/format';

  // Internal type values are fixed (they drive net-worth grouping); labels are display-only.
  const TYPES = ['checking', 'savings', 'cash', 'investment', 'liability'] as const;
  const TYPE_LABELS: Record<(typeof TYPES)[number], string> = {
    checking: 'Current',
    savings: 'Savings',
    cash: 'Cash',
    investment: 'Investment',
    liability: 'Liability',
  };
  const COMPOUNDS = ['monthly', 'quarterly', 'yearly'] as const;

  let accounts = $state<Account[]>([]);
  let showAdd = $state(!viewport.narrow);
  let showArchived = $state(false);
  let error = $state('');
  let loaded = $state(false);

  let fName = $state('');
  let fType = $state<(typeof TYPES)[number]>('checking');
  let fOpening = $state('');
  let fRate = $state('');
  let fCompound = $state<(typeof COMPOUNDS)[number]>('yearly');
  let fDay = $state('1');

  async function load() {
    error = '';
    try {
      accounts = await api.accounts.list(showArchived);
      loaded = true;
    } catch (e) {
      error = (e as Error).message;
    }
  }

  $effect(() => {
    void showArchived;
    load();
  });

  async function add(e: SubmitEvent) {
    e.preventDefault();
    error = '';
    let opening = 0;
    try {
      if (fOpening.trim() !== '') opening = parseAmountToCents(fOpening);
    } catch {
      error = 'Opening balance must look like 1234,56';
      return;
    }
    const rate = fRate.trim() === '' ? null : Number(fRate.replace(',', '.'));
    const day = Number(fDay);
    if (rate !== null && (!Number.isInteger(day) || day < 1 || day > 31)) {
      error = 'Payout day must be a whole number between 1 and 31';
      return;
    }
    try {
      await api.accounts.create({
        name: fName,
        type: fType,
        opening_balance: opening,
        interest_rate: rate,
        interest_compound: rate === null ? null : fCompound,
        interest_day: rate === null ? 1 : day,
      });
      fName = '';
      fOpening = '';
      fRate = '';
      fDay = '1';
      await load();
    } catch (e2) {
      error = (e2 as Error).message;
    }
  }

  // ---- One account open at a time -------------------------------------------
  // Everything you can do to an account lives in the panel under its row, in real
  // fields. (It used to be a chain of browser pop-ups.)
  type Panel = 'reconcile' | 'rename' | 'opening' | 'interest' | 'adjustments' | 'archive';
  let openId = $state<number | null>(null);
  let panel = $state<Panel | null>(null);
  let text = $state(''); // the field of whichever panel is open
  let note = $state('');
  let iCompound = $state<(typeof COMPOUNDS)[number]>('yearly');
  let iDay = $state('1');

  const typed = (c: number) => (c / 100).toFixed(2).replace('.', ',');

  function toggleRow(a: Account, first: Panel | null = null) {
    error = '';
    const same = openId === a.id && (first === null || panel === first);
    openId = same ? null : a.id;
    panel = null;
    if (!same && first) show(a, first);
  }
  function rowTap(e: MouseEvent, a: Account) {
    if (!viewport.narrow || (e.target as HTMLElement).closest('button, a, input, select')) return;
    toggleRow(a);
  }

  function show(a: Account, p: Panel) {
    error = '';
    if (panel === p) {
      panel = null;
      return;
    }
    panel = p;
    note = '';
    if (p === 'reconcile') text = typed(a.balance);
    if (p === 'rename') text = a.name;
    if (p === 'opening') text = typed(a.opening_balance);
    if (p === 'interest') {
      text = a.interest_rate === null ? '' : String(a.interest_rate).replace('.', ',');
      iCompound = a.interest_compound ?? 'yearly';
      iDay = String(a.interest_day ?? 1);
    }
    if (p === 'adjustments') void loadAdjustments(a.id).catch((e) => (error = (e as Error).message));
    if (p === 'archive') archiveTo = accounts.find((x) => !x.archived && x.id !== a.id)?.id ?? null;
  }

  /** Run a change; on success fold the panel and reload, on failure say why in it. */
  async function apply(change: () => Promise<unknown>) {
    error = '';
    try {
      await change();
      panel = null;
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  const cents = (v: string): number | null => {
    try {
      return parseAmountToCents(v);
    } catch {
      return null;
    }
  };

  function saveName(a: Account) {
    const name = text.trim();
    if (!name) return void (error = 'The account needs a name');
    return apply(() => api.accounts.update(a.id, { name }));
  }
  function saveOpening(a: Account) {
    const v = cents(text);
    if (v === null) return void (error = 'Opening balance must look like 1234,56');
    return apply(() => api.accounts.update(a.id, { opening_balance: v }));
  }
  function saveInterest(a: Account) {
    const rate = text.trim() === '' ? null : Number(text.replace(',', '.'));
    if (rate !== null && Number.isNaN(rate)) return void (error = 'Interest rate must be a number');
    const day = Number(iDay);
    if (rate !== null && (!Number.isInteger(day) || day < 1 || day > 31)) {
      return void (error = 'Payout day must be a whole number between 1 and 31');
    }
    return apply(() =>
      api.accounts.update(a.id, {
        interest_rate: rate,
        interest_compound: rate === null ? null : iCompound,
        interest_day: rate === null ? (a.interest_day ?? 1) : day,
      })
    );
  }
  // Reconcile: type the real balance the bank/wallet shows; the server posts a
  // single excluded "Balance adjustment" for the difference so the app matches.
  function saveReconcile(a: Account) {
    const target = cents(text);
    if (target === null) return void (error = 'Balance must look like 1234,56');
    if (target === a.balance) return void (error = 'Already matches, nothing to adjust');
    return apply(() => api.accounts.reconcile(a.id, { target_balance: target, notes: note.trim() || undefined }));
  }

  // Archiving keeps the account in net-worth history, so whatever it still holds
  // must go somewhere first: moved to another account, or written off (an
  // excluded row — a dated step in net worth, never spending).
  let archiveTo = $state<number | null>(null);
  const others = $derived(accounts.filter((x) => !x.archived && x.id !== openId));
  const archive = (a: Account, to: number | null) =>
    apply(async () => {
      await api.accounts.archive(a.id, to);
      openId = null;
    });
  const unarchive = (a: Account) => apply(() => api.accounts.update(a.id, { archived: 0 }));

  const interestText = (a: Account) =>
    a.interest_rate === null ? '' : `${a.interest_rate}% ${a.interest_compound ?? ''} · day ${a.interest_day}`;

  // Per-account list of excluded/adjustment rows (the "unjustified edits" log).
  let adjustments = $state<Transaction[]>([]);

  async function loadAdjustments(accountId: number) {
    adjustments = [];
    const res = await api.transactions.list({ account_id: String(accountId), excluded: '1', sort: 'date_desc' });
    if (openId === accountId) adjustments = res.transactions;
  }

  async function unexclude(t: Transaction) {
    if (!confirm('Put this entry back into spending totals?')) return;
    try {
      await api.transactions.update(t.id, { excluded: 0 });
      if (openId !== null) await loadAdjustments(openId);
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function deleteAdjustment(t: Transaction) {
    if (!confirm('Delete this adjustment? The balance will move back.')) return;
    try {
      await api.transactions.remove(t.id);
      if (openId !== null) await loadAdjustments(openId);
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }
</script>

<div class="page-head">
  <h1>Accounts</h1>
  {#if viewport.narrow}
    <span class="spacer"></span>
    <button class="ghost" class:active={showAdd} onclick={() => (showAdd = !showAdd)} data-tour="account-add">＋ add</button>
  {/if}
</div>

{#if showAdd}
<div class="card" data-tour="account-form">
  <form class="row" onsubmit={add}>
    <input type="text" bind:value={fName} placeholder="Account name" required style="flex: 1; min-width: 10rem;" />
    <select bind:value={fType}>
      {#each TYPES as t}<option value={t}>{TYPE_LABELS[t]}</option>{/each}
    </select>
    <input type="text" bind:value={fOpening} placeholder="Opening balance (0,00)" data-tour="account-opening" style="width: 11rem;" inputmode="decimal" />
    <input type="text" bind:value={fRate} placeholder="Interest % p.a." style="width: 8rem;" inputmode="decimal" />
    {#if fRate.trim() !== ''}
      <select bind:value={fCompound} title="How often interest is paid out">
        {#each COMPOUNDS as co}<option value={co}>paid {co}</option>{/each}
      </select>
      <input
        type="number"
        bind:value={fDay}
        min="1"
        max="31"
        style="width: 6.5rem;"
        title="Day of the month the interest lands"
        placeholder="on day"
      />
    {/if}
    <button class="primary" type="submit">Add account</button>
  </form>
</div>
{/if}
{#if error && openId === null}<p class="error">{error}</p>{/if}

<div class="card">
  {#if loaded && accounts.length === 0}
    <p class="muted">No accounts yet. Start with the one your bank CSV comes from; an opening balance of 0 is fine, Reconcile fixes it later.</p>
  {:else if accounts.length > 0}
  <table class="data stack accts">
    <thead>
      <tr>
        <th>Name</th><th>Type</th><th class="num">Opening</th><th class="num">Balance</th><th class="num">Interest</th><th></th>
      </tr>
    </thead>
    <tbody>
      {#each accounts as a (a.id)}
        {@const isOpen = openId === a.id}
        <!-- Phone: name and balance; the whole row opens the panel. The name is a real
             button, so a keyboard gets there too. -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
        <tr class:old={a.archived} class:open={isOpen} onclick={(e) => rowTap(e, a)}>
          <td class="c-name"><button class="name" aria-expanded={isOpen} onclick={() => toggleRow(a)}>{a.name}{#if a.archived}<span class="muted"> (archived)</span>{/if}</button></td>
          <td class="muted c-type">{TYPE_LABELS[a.type] ?? a.type}</td>
          <td class="num c-open">{formatCents(a.opening_balance)}</td>
          <td class="num c-bal">{formatCents(a.balance)}</td>
          <td class="num c-int">{interestText(a) || '—'}</td>
          <td class="c-act">
            <button class="ghost" onclick={() => toggleRow(a, 'reconcile')}>Reconcile</button>
            <button class="ghost" aria-expanded={isOpen} onclick={() => toggleRow(a)}>{isOpen ? 'Close' : 'Edit'}</button>
          </td>
        </tr>
        {#if isOpen}
          <tr class="expand">
            <td colspan="6">
              <p class="about muted">{TYPE_LABELS[a.type] ?? a.type} · opened at {formatCents(a.opening_balance)}{interestText(a) ? ` · ${interestText(a)}` : ''}</p>
              <div class="acts">
                <button class="main" class:primary={panel === null || panel === 'reconcile'} onclick={() => show(a, 'reconcile')}>Reconcile</button>
                <button class:primary={panel === 'rename'} onclick={() => show(a, 'rename')}>Rename</button>
                <button class:primary={panel === 'interest'} onclick={() => show(a, 'interest')}>Interest</button>
                <button class:primary={panel === 'opening'} onclick={() => show(a, 'opening')}>Opening</button>
                <button class:primary={panel === 'adjustments'} onclick={() => show(a, 'adjustments')}>Adjustments</button>
                {#if a.archived}
                  <button onclick={() => unarchive(a)}>Unarchive</button>
                {:else}
                  <button class:primary={panel === 'archive'} onclick={() => show(a, 'archive')}>Archive</button>
                {/if}
              </div>

              {#if panel === 'reconcile'}
                {@const target = cents(text)}
                <form class="pn" onsubmit={(e) => { e.preventDefault(); saveReconcile(a); }}>
                  <label>Real balance <input type="text" inputmode="decimal" bind:value={text} /></label>
                  <label>Note <input type="text" bind:value={note} placeholder="optional" /></label>
                  <button class="primary" type="submit" disabled={target === null || target === a.balance}>
                    {target === null || target === a.balance ? 'Adjust' : `Adjust by ${target > a.balance ? '+' : ''}${formatCents(target - a.balance)}`}
                  </button>
                </form>
              {:else if panel === 'rename'}
                <form class="pn" onsubmit={(e) => { e.preventDefault(); saveName(a); }}>
                  <label>Name <input type="text" bind:value={text} /></label>
                  <button class="primary" type="submit">Save</button>
                </form>
              {:else if panel === 'opening'}
                <form class="pn" onsubmit={(e) => { e.preventDefault(); saveOpening(a); }}>
                  <label>Opening balance <input type="text" inputmode="decimal" bind:value={text} /></label>
                  <button class="primary" type="submit">Save</button>
                </form>
              {:else if panel === 'interest'}
                <form class="pn" onsubmit={(e) => { e.preventDefault(); saveInterest(a); }}>
                  <label>% a year <input type="text" inputmode="decimal" bind:value={text} placeholder="none" /></label>
                  {#if text.trim() !== ''}
                    <label>Paid
                      <select bind:value={iCompound}>{#each COMPOUNDS as co}<option value={co}>{co}</option>{/each}</select>
                    </label>
                    <label>On day <input type="text" inputmode="numeric" bind:value={iDay} /></label>
                  {/if}
                  <button class="primary" type="submit">Save</button>
                </form>
              {:else if panel === 'archive'}
                {#if a.balance === 0}
                  <p>It stays in net worth history.</p>
                  <button class="primary" onclick={() => archive(a, null)}>Archive {a.name}</button>
                {:else}
                  <p>It still {a.balance > 0 ? 'holds' : 'owes'} <strong>{formatCents(Math.abs(a.balance))}</strong>. Settle it today, then archive:</p>
                  <div class="pn">
                    {#if others.length > 0}
                      <label>{a.balance > 0 ? 'Move it to' : 'Pay it from'}
                        <select bind:value={archiveTo}>{#each others as o (o.id)}<option value={o.id}>{o.name}</option>{/each}</select>
                      </label>
                      <button class="primary" onclick={() => archive(a, archiveTo)} disabled={archiveTo === null}>{a.balance > 0 ? 'Move' : 'Pay'} &amp; archive</button>
                    {/if}
                    <button onclick={() => archive(a, null)}
                      title="One excluded row zeroes the balance: net worth steps by this amount today, spending is untouched">Write off &amp; archive</button>
                  </div>
                {/if}
              {:else if panel === 'adjustments'}
                {#if adjustments.length === 0}
                  <p class="muted">No adjustments or excluded entries</p>
                {:else}
                  {#each adjustments as t (t.id)}
                    <div class="adj">
                      <span class="muted">{shortDate(t.date)}</span>
                      <span class="what">{t.payee ?? '—'}{#if t.notes}<span class="muted"> · {t.notes}</span>{/if}</span>
                      <span class="num">{formatCents(t.amount)}</span>
                      <span class="adj-act">
                        <button class="ghost" onclick={() => unexclude(t)} title="Count this in spending totals again">Un-exclude</button>
                        <button class="ghost" onclick={() => deleteAdjustment(t)}>Delete</button>
                      </span>
                    </div>
                  {/each}
                {/if}
              {/if}
              {#if error}<p class="error">{error}</p>{/if}
            </td>
          </tr>
        {/if}
      {/each}
    </tbody>
  </table>
  {/if}
  {#if loaded}
    <button class="ghost old-toggle" aria-pressed={showArchived} onclick={() => (showArchived = !showArchived)}>{showArchived ? 'hide' : 'show'} archived</button>
  {/if}
</div>

<style>
  .name { background: none; border-radius: 0; padding: 0; text-transform: none; text-align: left; }
  .name:hover { background: none; text-decoration: underline; }
  tr.old td { opacity: 0.5; }
  .c-act { text-align: right; white-space: nowrap; }
  .old-toggle { margin-top: var(--space-5); padding-inline: 0; color: var(--muted); }
  .old-toggle:hover { background: none; }

  tr.expand td { padding-bottom: var(--space-9); }
  .about { margin: 0 0 var(--space-5); font-size: var(--text-small); display: none; }
  .acts { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .pn { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-4); margin-top: var(--space-7); }
  .pn label { display: grid; gap: 0.2rem; font-size: var(--text-small); color: var(--muted); }
  .pn input, .pn select { width: 11rem; }
  td p { margin: var(--space-7) 0 var(--space-4); }
  .adj { display: grid; grid-template-columns: 3.2rem minmax(0, 1fr) auto auto; gap: 0.2rem 0.6rem; align-items: center; margin-top: var(--space-4); font-size: 0.88rem; }
  .adj .num { font-variant-numeric: tabular-nums; }

  @media (max-width: 640px) {
    /* Closed, an account is its name and what is in it. */
    table.accts tr:not(.expand) { grid-template-columns: minmax(0, 1fr) auto; min-height: 52px; cursor: pointer; }
    table.accts tr.open { border-bottom: 0; }
    table.accts td.c-type, table.accts td.c-open, table.accts td.c-int, table.accts td.c-act { display: none; }
    .name { font-size: 1rem; width: 100%; }
    table.accts td.c-bal { font-size: 1rem; }
    table.accts tr.expand { padding: 0 0 var(--space-7); }
    .about { display: block; }
    .acts { display: grid; grid-template-columns: 1fr 1fr; }
    .acts button { min-height: 44px; }
    .acts .main, .acts button:last-child { grid-column: 1 / -1; }
    .pn label, .pn > button { flex: 1 1 100%; }
    .pn input, .pn select { width: 100%; }
    .pn > button { min-height: 44px; }
    .adj { grid-template-columns: 3rem minmax(0, 1fr) auto; }
    .adj-act { grid-column: 2 / -1; }
  }
</style>
