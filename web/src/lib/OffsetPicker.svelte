<script lang="ts">
  // Pick the earlier expense(s) that this incoming money UNDOES — a refund, or a
  // friend paying you back. Used inline on a row, from both Transactions and the
  // Inbox, so the two screens can never drift apart.
  //
  // Every row with room left is offered, and several can be ticked (TODO 7.3):
  // 40 € back on a 22 + 10 + 8 € night out. The money fills the ticked rows FULLY
  // IN THE ORDER TICKED, the last one partially — so you choose what a partial
  // repayment pays (30 € on 22 + 10 = 22 paid, 8 of 10). The server does the same
  // arithmetic (src/lib/offsets.ts) and splits the repayment, one part per row.
  //
  // Two deterministic shortcuts, no guessing: a debt title (7.2) ticks every
  // open row of that debt, oldest first; and when some 2–4 rows add up to the
  // repayment exactly, that set is offered.
  //
  // What is left once every ticked row is full is the rounded-up repayment
  // (44,99 € comes back as 45,00 €): linking asks first, and the surplus is
  // booked as income in `credito restituito`.
  import { api, type Transaction } from './api';
  import { formatCents, shortDate } from './format';

  let {
    tx,
    busy = false,
    onlink,
    oncancel,
  }: {
    /** The positive row being linked. */
    tx: Transaction;
    busy?: boolean;
    onlink: (targetIds: number[], allowExcess: boolean) => void;
    oncancel: () => void;
  } = $props();

  /** Cents of this expense not yet undone by something. */
  const capacityOf = (t: Transaction) => Math.abs(t.amount + (t.offset_sum ?? 0));

  let targets = $state<Transaction[]>([]);
  let picked = $state<number[]>([]);
  let query = $state('');
  let error = $state('');
  let loading = $state(true);

  async function load() {
    const since = new Date(Date.parse(tx.date) - 180 * 86400000).toISOString().slice(0, 10);
    try {
      const res = await api.transactions.list({
        direction: 'expense',
        from: since,
        to: tx.date,
        limit: '300',
      });
      targets = res.transactions.filter((t) => t.id !== tx.id && capacityOf(t) > 0);
    } catch (e) {
      error = (e as Error).message;
    } finally {
      loading = false;
    }
  }
  load();

  const byId = $derived(new Map(targets.map((t) => [t.id, t])));

  /** What the money pays on each ticked row, in tick order — mirrors lib/offsets.ts. */
  const fill = $derived.by(() => {
    let left = tx.amount;
    const pays = new Map<number, number>();
    for (const id of picked) {
      const take = Math.min(capacityOf(byId.get(id)!), left);
      pays.set(id, take);
      left -= take;
    }
    return { pays, excess: left, starved: [...pays.values()].some((v) => v === 0) };
  });

  function toggle(t: Transaction) {
    picked = picked.includes(t.id) ? picked.filter((id) => id !== t.id) : [...picked, t.id];
  }

  const oldestFirst = (rows: Transaction[]) =>
    [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id).map((t) => t.id);

  /** Open debts among the candidates: one chip each, ticks all its rows. */
  const debts = $derived.by(() => {
    const m = new Map<string, Transaction[]>();
    for (const t of targets) if (t.debt) (m.get(t.debt) ?? m.set(t.debt, []).get(t.debt)!).push(t);
    return [...m.entries()].map(([title, rows]) => ({
      title,
      ids: oldestFirst(rows),
      owed: rows.reduce((s, t) => s + capacityOf(t), 0),
    }));
  });

  /**
   * A set of 2–4 rows whose open amounts add up to the repayment exactly. Only
   * the 20 most recent rows are searched (a few thousand sums) — the payback is
   * almost always for something recent. Fewest rows wins, then most recent.
   */
  const exact = $derived.by(() => {
    const pool = targets.slice(0, 20);
    const caps = pool.map(capacityOf);
    const n = pool.length;
    for (let size = 2; size <= 4; size++) {
      const idx: number[] = [];
      const walk = (start: number, sum: number): number[] | null => {
        if (idx.length === size) return sum === tx.amount ? [...idx] : null;
        for (let i = start; i < n; i++) {
          if (sum + caps[i]! > tx.amount) continue;
          idx.push(i);
          const hit = walk(i + 1, sum + caps[i]!);
          idx.pop();
          if (hit) return hit;
        }
        return null;
      };
      const hit = walk(0, 0);
      if (hit) {
        const ids = oldestFirst(hit.map((i) => pool[i]!));
        // Don't offer what a debt chip already offers.
        if (debts.some((d) => d.ids.join() === ids.join())) return null;
        return ids;
      }
    }
    return null;
  });

  const choices = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const others = targets.filter(
      (t) =>
        !picked.includes(t.id) &&
        (!q || `${t.payee ?? ''} ${t.raw_description ?? ''} ${t.category_name ?? ''} ${t.debt ?? ''}`.toLowerCase().includes(q))
    );
    // Ticked rows stay on top, in the order they will be paid.
    return [...picked.map((id) => byId.get(id)!), ...others.slice(0, 12)];
  });

  function link() {
    const owed = tx.amount - fill.excess;
    if (
      fill.excess > 0 &&
      !confirm(
        `Only ${formatCents(owed)} is owed there.\n\n` +
          `${formatCents(owed)} will undo ${picked.length > 1 ? 'those expenses' : 'that expense'} and the remaining ` +
          `${formatCents(fill.excess)} will be booked as income (credito restituito).`
      )
    ) {
      return;
    }
    onlink(picked, fill.excess > 0);
  }
</script>

<div class="offset-panel">
  <div class="row">
    <strong>{formatCents(tx.amount)} undoes which expense?</strong>
    <input type="text" bind:value={query} placeholder="search payee, category or debt" class="q" />
    <button class="ghost" onclick={oncancel}>cancel</button>
  </div>

  {#if error}<p class="error">{error}</p>{/if}

  {#if loading}
    <p class="muted" style="margin: 0.4rem 0 0;">Looking…</p>
  {:else if targets.length === 0}
    <p class="muted" style="margin: 0.4rem 0 0;">Nothing in the last 6 months is still open</p>
  {:else}
    {#if debts.length > 0 || exact}
      <div class="row hints">
        {#each debts as d (d.title)}
          <button class="ghost chip" onclick={() => (picked = d.ids)} title="Tick every open item of this debt, oldest first">
            {d.title} · {d.ids.length} · {formatCents(d.owed)}
          </button>
        {/each}
        {#if exact}
          <button class="ghost chip" onclick={() => (picked = exact!)} title="These open amounts add up to the repayment exactly">
            {exact.map((id) => formatCents(capacityOf(byId.get(id)!))).join(' + ')} add up exactly
          </button>
        {/if}
      </div>
    {/if}

    <ul class="offset-list">
      {#each choices as t (t.id)}
        {@const on = picked.includes(t.id)}
        <li>
          <button class="ghost pick" class:on disabled={busy} onclick={() => toggle(t)} aria-pressed={on}>
            <span class="tick">{on ? '✓' : ''}</span>
            <span class="muted">{shortDate(t.date)}</span>
            <span>{t.payee ?? t.raw_description ?? '—'}</span>
            <span class="muted">{t.debt ?? t.category_name ?? 'uncategorized'}</span>
            <span class="spacer"></span>
            {#if on}
              <span class="muted" class:error={fill.pays.get(t.id) === 0}>
                {fill.pays.get(t.id) === 0 ? 'nothing left for this' : `pays ${formatCents(fill.pays.get(t.id)!)}`}
              </span>
            {/if}
            <span class="num">{formatCents(-capacityOf(t))}</span>
          </button>
        </li>
      {/each}
    </ul>

    <div class="row foot">
      {#if picked.length > 0}
        <span class="muted">
          {formatCents(tx.amount - fill.excess)} of {formatCents(tx.amount)} assigned{fill.excess > 0
            ? ` · ${formatCents(fill.excess)} left over becomes income`
            : ''}
        </span>
        <span class="spacer"></span>
        <button class="primary" disabled={busy || fill.starved} onclick={link}>
          Link {picked.length > 1 ? `${picked.length} rows` : ''}
        </button>
      {:else}
        <span class="muted" style="font-size: 0.8rem;">
          Tick one or more — they are paid in the order ticked. Booked to each transaction's month and category, not today's.
        </span>
      {/if}
    </div>
  {/if}
</div>

<style>
  .offset-panel {
    padding: 0.6rem 0;
  }
  .offset-list {
    list-style: none;
    margin: 0.5rem 0 0;
    padding: 0;
  }
  .offset-list button.pick {
    display: flex;
    gap: 0.6rem;
    width: 100%;
    text-align: left;
    padding: 0.3rem 0.45rem;
  }
  .offset-list button.pick:hover {
    background: var(--grey-100);
  }
  .offset-list button.pick.on {
    background: var(--grey-100);
    font-weight: 600;
  }
  .tick {
    width: 1rem;
  }
  .hints {
    margin-top: 0.5rem;
    flex-wrap: wrap;
  }
  .foot {
    margin-top: 0.5rem;
  }
  .q { width: 14rem; }
  @media (max-width: 640px) {
    .q { width: 100%; flex: 1 1 100%; }
    .offset-list button.pick { flex-wrap: wrap; gap: 0.2rem 0.5rem; }
    .offset-list button.pick .spacer { display: none; }
    .offset-list button.pick .num { margin-left: auto; }
  }
</style>
