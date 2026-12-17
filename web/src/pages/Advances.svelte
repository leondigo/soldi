<script lang="ts">
  // "Owed to me" — the screen that makes advances maintainable.
  //
  // The model (see migrations/0010) is the easy part; the hard part is MATCHING a
  // €20 cash entry or an anonymous SEPA transfer weeks later back to the dinner it
  // belongs to. So the direction is inverted: the Inbox never interrogates
  // incoming money (a positive row is far more often ordinary income), and instead
  // you come here — where you already know who owes you — and the app brings the
  // candidate money to you.
  import { api, type Advance, type AdvanceCandidate, type Category, type CategoryGroup } from '../lib/api';
  import { formatCents, parseAmountToCents, shortDate, todayIso } from '../lib/format';
  import CategoryPicker from '../lib/CategoryPicker.svelte';

  let advances = $state<Advance[]>([]);
  let debtTitles = $state<string[]>([]);
  let outstanding = $state(0);
  let status = $state<'open' | 'settled' | 'all'>('open');
  let categories = $state<Category[]>([]);
  let groups = $state<CategoryGroup[]>([]);
  let accounts = $state<{ id: number; name: string; type: string }[]>([]);
  let error = $state('');
  let loading = $state(true);

  // One line per DEBT (TODO 7.2): advances sharing a title are one thing owed —
  // 22 + 10 + 8 € for one night out. An untitled advance is a debt of its own.
  type Debt = { key: string; title: string | null; items: Advance[]; remaining: number; total: number };
  const keyOf = (a: Advance) => (a.debt ? `d:${a.debt}` : `a:${a.id}`);
  const debts = $derived.by(() => {
    const m = new Map<string, Advance[]>();
    for (const a of advances) (m.get(keyOf(a)) ?? m.set(keyOf(a), []).get(keyOf(a))!).push(a);
    return [...m.entries()]
      .map(([key, items]): Debt => {
        items.sort((x, y) => x.date.localeCompare(y.date) || x.id - y.id);
        return {
          key,
          title: items[0]!.debt,
          items,
          remaining: items.reduce((s, a) => s + a.remaining, 0),
          total: items.reduce((s, a) => s + Math.abs(a.amount), 0),
        };
      })
      .sort((x, y) => y.items.at(-1)!.date.localeCompare(x.items.at(-1)!.date));
  });
  /** Open items, oldest first — the order a repayment fills them. */
  const openIds = (d: Debt) => d.items.filter((a) => a.remaining > 0).map((a) => a.id);

  let expanded = $state<string | null>(null);
  let candidates = $state<AdvanceCandidate[]>([]);
  let candidatesFor = $state<string | null>(null);

  // manual repayment form (cash handed to you, not in the ledger yet)
  let payAmount = $state('');
  let payAccount = $state<number | null>(null);
  let payDate = $state(todayIso());
  let payPayee = $state('');

  let writeOffFor = $state<string | null>(null);
  // Inside an open debt, one thing at a time: the repayment, or the rare actions.
  let panel = $state<'pay' | 'more' | null>(null);

  async function load() {
    error = '';
    try {
      const [list, cats, accs] = await Promise.all([
        api.advances.list(status),
        api.categories.list(),
        api.accounts.list(),
      ]);
      advances = list.advances;
      debtTitles = list.debts;
      outstanding = list.outstanding;
      categories = cats.categories;
      groups = cats.groups;
      accounts = accs;
      if (payAccount === null) payAccount = accs.find((a) => a.type === 'cash')?.id ?? accs[0]?.id ?? null;
    } catch (e) {
      error = (e as Error).message;
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void status;
    load();
  });

  async function loadCandidates(d: Debt) {
    candidates = [];
    candidatesFor = null;
    if (d.remaining === 0) return;
    try {
      candidates = (await api.advances.candidates(openIds(d))).candidates;
      candidatesFor = d.key;
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function toggle(d: Debt) {
    writeOffFor = null;
    panel = null;
    if (expanded === d.key) {
      expanded = null;
      return;
    }
    expanded = d.key;
    payAmount = String((d.remaining / 100).toFixed(2)).replace('.', ',');
    payPayee = '';
    await loadCandidates(d);
  }

  /** Run an action, reload, and keep `keep` (a debt key) open if it is still owed. */
  async function act(fn: () => Promise<unknown>, keep = expanded) {
    error = '';
    try {
      await fn();
      await load();
      panel = null;
      const still = debts.find((d) => d.key === keep);
      if (still && still.remaining > 0) {
        expanded = keep;
        await loadCandidates(still);
      } else {
        expanded = null;
      }
    } catch (e) {
      error = (e as Error).message;
    }
  }

  /**
   * A repayment rounded up to the next euro (44,99 € owed, 45,00 € handed back)
   * is normal, so those rows are proposed as candidates too. Only what was owed
   * undoes the advances; the surplus is booked as income in `credito restituito`.
   */
  function excessOver(remaining: number, amount: number): number {
    return Math.max(0, amount - remaining);
  }

  function confirmExcess(remaining: number, amount: number): boolean {
    const excess = excessOver(remaining, amount);
    if (excess === 0) return true;
    return confirm(
      `Only ${formatCents(remaining)} is owed.\n\n` +
        `${formatCents(remaining)} will settle it and the remaining ` +
        `${formatCents(excess)} will be booked as income (credito restituito).`
    );
  }

  function link(cnd: AdvanceCandidate, d: Debt) {
    if (!confirmExcess(d.remaining, cnd.amount)) return;
    return act(() => api.transactions.offset(cnd.id, openIds(d), excessOver(d.remaining, cnd.amount) > 0));
  }

  function unlink(o: Advance['offsets'][number]) {
    if (
      o.split_group &&
      !confirm('This repayment covers several advances. Unlinking it unlinks all of its parts and returns it to the Inbox as one row.')
    ) {
      return;
    }
    return act(() => api.transactions.unoffset(o.id));
  }

  function settle(d: Debt) {
    let cents: number;
    try {
      cents = parseAmountToCents(payAmount);
    } catch {
      error = 'enter an amount like 20 or 20,00';
      return;
    }
    if (cents <= 0 || payAccount === null) return;
    if (!confirmExcess(d.remaining, cents)) return;
    return act(() =>
      api.advances.settle(openIds(d), {
        amount: cents,
        account_id: payAccount!,
        date: payDate,
        payee: payPayee.trim() || undefined,
        allow_excess: excessOver(d.remaining, cents) > 0,
      })
    );
  }

  const writeOff = (d: Debt, categoryId: number | null) => {
    if (categoryId === null) return;
    writeOffFor = null;
    return act(async () => {
      for (const id of openIds(d)) await api.advances.writeOff(id, categoryId);
    });
  };

  /** Retitle one item; the line it belongs to may change, so follow it. */
  function retitle(a: Advance, value: string) {
    const debt = value.trim() || null;
    if (debt === a.debt) return;
    return act(() => api.advances.setDebt(a.id, debt), debt ? `d:${debt.replace(/\s+/g, ' ')}` : `a:${a.id}`);
  }

  const oldestAge = (d: Debt) => Math.max(...d.items.filter((a) => a.remaining > 0).map((a) => a.age_days));
  const offsetsOf = (d: Debt) =>
    d.items
      .flatMap((a) => a.offsets.map((o) => ({ ...o, for: a.payee })))
      .sort((x, y) => x.date.localeCompare(y.date) || x.id - y.id);

  function ageLabel(days: number): string {
    if (days === 0) return 'today';
    if (days === 1) return '1 day';
    if (days < 60) return `${days} days`;
    return `${Math.round(days / 30)} months`;
  }
</script>

<div class="page-head">
  <h1>Owed to me</h1>
  {#if outstanding > 0}<strong class="sum">{formatCents(outstanding)}</strong>{/if}
</div>

<div class="row filters">
  {#each ['open', 'settled', 'all'] as s}
    <button class:primary={status === s} onclick={() => (status = s as typeof status)}>
      {s === 'open' ? 'Open' : s === 'settled' ? 'Settled' : 'All'}
    </button>
  {/each}
</div>

<datalist id="debt-titles">
  {#each debtTitles as t}<option value={t}></option>{/each}
</datalist>

{#if loading}
  <p class="muted">Loading…</p>
{:else if advances.length === 0}
  <div class="card">
    <p class="muted" style="margin: 0;">
      {status === 'open'
        ? 'Nobody owes you anything.'
        : 'Nothing yet. Split a bill into your share plus an advance part to start one.'}
    </p>
  </div>
{/if}

{#each debts as d (d.key)}
  {@const one = d.items.length === 1 ? d.items[0] : null}
  {@const paid = offsetsOf(d)}
  {@const isOpen = expanded === d.key}
  <div class="debt" class:settled={d.remaining === 0}>
    <button class="head" aria-expanded={isOpen} onclick={() => toggle(d)}>
      <span class="who">{d.title ?? one?.payee ?? '(no name)'}</span>
      <span class="amount">{d.remaining > 0 ? formatCents(d.remaining) : 'settled'}</span>
      <span class="meta muted">
        {#if d.remaining > 0}{ageLabel(oldestAge(d))}{:else}{shortDate(d.items.at(-1)!.date)}{/if}
        {#if !one}· {d.items.length} items{:else if d.title && one.payee}· {one.payee}{/if}
      </span>
      <span class="meta muted of">{#if d.remaining === 0 || d.remaining < d.total}of {formatCents(d.total)}{/if}</span>
    </button>

    {#if isOpen}
      <div class="body">
        <!-- What it is made of, and what has already come back. -->
        <ul class="lines" class:plain={paid.length === 0}>
          {#each d.items as a (a.id)}
            <li>
              <span class="muted">{shortDate(a.date)}</span>
              <span class="nm">{a.payee ?? '—'} <span class="muted">{a.account_name}</span></span>
              <span class="amt">{formatCents(Math.abs(a.amount))}</span>
              <span></span>
            </li>
          {/each}
          {#each paid as o (o.id)}
            <li>
              <span class="muted">{shortDate(o.date)}</span>
              <span class="nm">paid back{o.payee ? ` by ${o.payee}` : ''} <span class="muted">{o.account_name}{#if !one && o.for}{` → ${o.for}`}{/if}</span></span>
              <span class="amt pos">−{formatCents(o.amount)}</span>
              <button class="ghost" aria-label="Unlink this repayment"
                title={o.split_group ? 'Unlink this repayment. It covers several advances, so all its parts unlink together' : 'Unlink this repayment'}
                onclick={() => unlink(o)}>✕</button>
            </li>
          {/each}
        </ul>

        <div class="row actions">
          {#if d.remaining > 0}
            <button class="primary" aria-expanded={panel === 'pay'} onclick={() => (panel = panel === 'pay' ? null : 'pay')}>Got paid back</button>
          {/if}
          <button class="ghost" aria-expanded={panel === 'more'} onclick={() => (panel = panel === 'more' ? null : 'more')}>more {panel === 'more' ? '▴' : '▾'}</button>
        </div>

        {#if panel === 'pay' && d.remaining > 0}
          <div class="panel">
            {#if candidatesFor !== d.key}
              <p class="muted">Looking through your accounts…</p>
            {:else if candidates.length > 0}
              <p class="q">Is it one of these?</p>
              <ul class="lines cands">
                {#each candidates as cnd (cnd.id)}
                  <li>
                    <span class="muted">{shortDate(cnd.date)}</span>
                    <span class="nm">
                      {cnd.payee ?? cnd.raw_description ?? '—'} <span class="muted">{cnd.account_name}</span>
                      <span class="muted why">{cnd.reasons.join(' · ')}</span>
                    </span>
                    <span class="amt pos">
                      {formatCents(cnd.amount)}
                      {#if excessOver(d.remaining, cnd.amount) > 0}
                        <span class="muted why">{formatCents(excessOver(d.remaining, cnd.amount))} extra becomes income</span>
                      {/if}
                    </span>
                    <button onclick={() => link(cnd, d)}>This is it</button>
                  </li>
                {/each}
              </ul>
            {:else}
              <p class="muted">Nothing in your accounts looks like it yet.</p>
            {/if}
            <p class="q">{candidates.length > 0 ? 'Or add it by hand' : 'Add it by hand'} <span class="muted">for cash{one ? '' : '; it pays the oldest items first'}</span></p>
            <form class="row pay" onsubmit={(e) => { e.preventDefault(); settle(d); }}>
              <input type="text" aria-label="Amount" inputmode="decimal" bind:value={payAmount} style="width: 6rem;" />
              <select aria-label="Into which account" bind:value={payAccount}>
                {#each accounts as acc}<option value={acc.id}>{acc.name}</option>{/each}
              </select>
              <input type="date" aria-label="Date" bind:value={payDate} />
              <input type="text" aria-label="Who paid" bind:value={payPayee} placeholder="who paid" style="width: 9rem;" />
              <button class="primary" type="submit">Add</button>
            </form>
          </div>
        {:else if panel === 'more'}
          <div class="panel">
            <p class="q">Person or occasion <span class="muted">items with the same name become one debt</span></p>
            {#each d.items as a (a.id)}
              <label class="row retitle">
                {#if !one}<span class="muted">{a.payee ?? '—'}</span>{/if}
                <input type="text" class="title-in" list="debt-titles" aria-label={`Person or occasion for ${a.payee ?? 'this advance'}`}
                  value={a.debt ?? ''} onchange={(e) => retitle(a, e.currentTarget.value)} />
              </label>
            {/each}
            {#if d.remaining > 0}
              <p class="q">Never coming back? <span class="muted">what's unpaid becomes your spending</span></p>
              {#if writeOffFor === d.key}
                <div class="row">
                  <span class="muted">Book {formatCents(d.remaining)} as</span>
                  <CategoryPicker
                    {categories}
                    {groups}
                    kind="expense"
                    allowClear={false}
                    placeholder="— category —"
                    onchange={(id) => writeOff(d, id)}
                  />
                  <button class="ghost" onclick={() => (writeOffFor = null)}>cancel</button>
                </div>
              {:else}
                <button onclick={() => (writeOffFor = d.key)}>Write off {formatCents(d.remaining)}…</button>
              {/if}
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </div>
{/each}

<style>
  .sum { margin-left: auto; font-size: var(--text-xl); font-weight: var(--weight-black); line-height: 1; letter-spacing: var(--tracking-tight); font-variant-numeric: tabular-nums; }
  .filters { margin-bottom: var(--space-7); }

  /* One row per debt: who and how much, with the age as small print below. */
  .debt { border-bottom: var(--border-thin); }
  .settled .head { color: var(--muted); }
  .head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.1rem 1rem;
    width: 100%;
    background: none;
    border-radius: 0;
    padding: 0.75rem 0;
    text-align: left;
    text-transform: none;
  }
  .head:hover { background: var(--grey-100); }
  .who { font-size: 1.05rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .amount { font-size: 1.05rem; text-align: right; font-variant-numeric: tabular-nums; }
  .meta { font-size: 0.82rem; font-variant-numeric: tabular-nums; }
  .of { text-align: right; }

  .body { padding: 0 0 1.2rem; }
  .lines { list-style: none; margin: 0; padding: 0; font-size: 0.9rem; }
  .lines li { display: grid; grid-template-columns: 3.2rem minmax(0, 1fr) auto 2.4rem; gap: 0.6rem; align-items: baseline; padding: 0.25rem 0; }
  .lines.plain li { grid-template-columns: 3.2rem minmax(0, 1fr) auto; }
  .lines.plain li > span:last-child { display: none; }
  .lines.cands li { grid-template-columns: 3.2rem minmax(0, 1fr) auto auto; padding: 0.4rem 0; }
  .amt { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .why { display: block; font-size: 0.8rem; white-space: normal; }
  .actions { margin-top: 0.8rem; }
  .panel { margin-top: 0.4rem; }
  .q { margin: 1rem 0 0.4rem; }
  .q .muted { font-size: 0.82rem; margin-left: 0.3rem; }
  .retitle { margin-bottom: 0.4rem; }
  .title-in { width: 16rem; }
  @media (max-width: 640px) {
    .actions button, .panel button { min-height: 44px; }
    .lines.cands li { grid-template-columns: 3rem minmax(0, 1fr) auto; }
    .lines.cands button { grid-column: 2 / -1; }
    .title-in { width: 100%; }
    .pay > input, .pay > select { flex: 1 1 calc(50% - 0.3rem); min-width: 0; width: auto !important; }
    .pay > button { flex: 1 1 100%; }
  }
</style>
