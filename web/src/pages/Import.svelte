<script lang="ts">
  import {
    api,
    type Account,
    type ImportPreview,
    type ImportNeedsMapping,
    type ImportProfile,
    type ImportProfileInput,
    type ImportRow,
    type ImportRowType,
    type ImportResult,
  } from '../lib/api';
  import { formatCents, shortDate } from '../lib/format';

  let accounts = $state<Account[]>([]);
  let profiles = $state<ImportProfile[]>([]);
  let accountId = $state('');
  let profileId = $state(''); // '' = detect automatically
  let file = $state<File | null>(null);
  let preview = $state<ImportPreview | null>(null);
  let mapping = $state<ImportNeedsMapping | null>(null);
  let result = $state<ImportResult | null>(null);
  let error = $state('');
  let busy = $state(false);
  let showIssues = $state(false);

  // ── the mapping editor's state ───────────────────────────────────────────
  // One role per column is how a person reads a spreadsheet, so that is how the
  // editor is shaped: a row per column, not a field per profile property.
  type Role = 'skip' | 'date' | 'booking' | 'amount' | 'debit' | 'credit' | 'sign' | 'payee' | 'description';
  let roles = $state<Role[]>([]);
  let draft = $state<ImportProfileInput | null>(null);
  let profileName = $state('');
  let saveProfile = $state(true);

  async function loadAccounts() {
    try {
      accounts = await api.accounts.list();
      // Default to the first non-cash account (you import a bank statement, not cash).
      const bank = accounts.find((a) => a.type !== 'cash') ?? accounts[0];
      if (bank && !accountId) accountId = String(bank.id);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  async function loadProfiles() {
    try {
      profiles = (await api.import.profiles.list()).profiles;
    } catch (e) {
      error = (e as Error).message;
    }
  }
  loadAccounts();
  loadProfiles();

  async function fileToBase64(f: File): Promise<string> {
    const bytes = new Uint8Array(await f.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
    return btoa(bin);
  }

  function onFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    file = input.files?.[0] ?? null;
    preview = null;
    mapping = null;
    result = null;
  }

  /** Seed the role list from a sniffed (or saved) mapping. */
  function rolesFrom(p: ImportProfileInput, width: number): Role[] {
    const r: Role[] = new Array(width).fill('skip');
    const set = (i: number | null, role: Role) => { if (i !== null && i >= 0 && i < width) r[i] = role; };
    for (const i of p.cols_description.split(',').map(Number)) set(i, 'description');
    set(p.col_payee, 'payee');
    set(p.col_amount, p.amount_mode === 'sign_column' ? 'amount' : 'amount');
    set(p.col_debit, 'debit');
    set(p.col_credit, 'credit');
    set(p.col_sign, 'sign');
    set(p.col_booking_date, 'booking');
    set(p.col_date, 'date');
    return r;
  }

  /** Fold the role list back into a profile the API will accept. */
  function profileFromRoles(): ImportProfileInput | null {
    if (!draft) return null;
    const find = (role: Role) => {
      const i = roles.indexOf(role);
      return i === -1 ? null : i;
    };
    const debit = find('debit');
    const credit = find('credit');
    const sign = find('sign');
    const amount = find('amount');
    const amount_mode: ImportProfileInput['amount_mode'] =
      debit !== null && credit !== null ? 'debit_credit' : sign !== null ? 'sign_column' : 'single';
    const payee = find('payee');
    // The payee column is part of the description too — it is the text a rule
    // most often matches on, and leaving it out would put every row in Inbox.
    const description = roles
      .map((r, i) => (r === 'description' || (r === 'payee' && i === payee) ? i : -1))
      .filter((i) => i >= 0);
    return {
      ...draft,
      col_date: find('date') ?? draft.col_date,
      col_booking_date: find('booking'),
      amount_mode,
      col_amount: amount_mode === 'debit_credit' ? null : amount,
      col_debit: amount_mode === 'debit_credit' ? debit : null,
      col_credit: amount_mode === 'debit_credit' ? credit : null,
      col_sign: amount_mode === 'sign_column' ? sign : null,
      col_payee: payee,
      cols_description: description.join(','),
      name: profileName.trim() || draft.name || 'Untitled format',
    };
  }

  const mappingReady = $derived(roles.includes('date') && (roles.includes('amount') || (roles.includes('debit') && roles.includes('credit'))));

  async function runPreview(withProfile?: ImportProfileInput, savedId?: number) {
    error = '';
    result = null;
    if (!file) { error = 'Choose a CSV file first.'; return; }
    if (!accountId) { error = 'Choose an account.'; return; }
    busy = true;
    try {
      const file_b64 = await fileToBase64(file);
      const res = await api.import.preview({
        account_id: Number(accountId),
        file_b64,
        ...(savedId !== undefined ? { profile_id: savedId } : profileId ? { profile_id: Number(profileId) } : {}),
        ...(withProfile ? { profile: withProfile } : {}),
      });
      if (res.needs_mapping) {
        mapping = res;
        draft = res.draft;
        roles = rolesFrom(res.draft, res.columns.length);
        profileName = '';
        preview = null;
      } else {
        preview = res;
        mapping = null;
      }
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  /** Try the corrected mapping — saving it first when asked, so the next
      import of this bank needs no clicks at all. */
  async function applyMapping() {
    const p = profileFromRoles();
    if (!p) return;
    error = '';
    busy = true;
    try {
      if (saveProfile) {
        if (!profileName.trim()) { error = 'Give the format a name, or untick "remember".'; return; }
        const saved = await api.import.profiles.create(p);
        await loadProfiles();
        busy = false;
        await runPreview(undefined, saved.id);
        return;
      }
      busy = false;
      await runPreview(p);
    } catch (e) {
      error = (e as Error).message;
      busy = false;
    }
  }

  async function removeProfile(p: ImportProfile) {
    if (!confirm(`Forget the "${p.name}" format?`)) return;
    try {
      await api.import.profiles.remove(p.id);
      await loadProfiles();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function runCommit() {
    if (!preview) return;
    error = '';
    busy = true;
    try {
      // Only import the non-duplicate rows; keep each row's (possibly overridden) type.
      const rows: ImportRow[] = preview.rows
        .filter((r) => !r.duplicate)
        .map((r) => ({ date: r.date, booking_date: r.booking_date ?? null, amount: r.amount, payee: r.payee, raw_description: r.raw_description, source_line: r.source_line, occurrence: r.occurrence, type: r.type }));
      // Chunked: one Worker invocation gets 1,000 D1 queries. Safe to split because
      // each row carries its occurrence index from preview (the dedupe key).
      const total: ImportResult = { imported: 0, skipped_duplicates: 0, withdrawals_as_transfers: 0, auto_categorized: 0, to_inbox: 0 };
      for (let i = 0; i < rows.length; i += 200) {
        const part = await api.import.commit({
          account_id: preview.account.id,
          import_profile_id: preview.import_profile_id,
          rows: rows.slice(i, i + 200),
        });
        for (const k of Object.keys(total) as (keyof ImportResult)[]) total[k] += part[k];
      }
      result = total;
      preview = null;
      file = null;
      await loadProfiles(); // row counts move, and with them the dialect freeze
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  function setType(row: ImportRow, t: ImportRowType) {
    row.type = t; // $state deep reactivity updates the summary counts below
  }

  const freshRows = $derived(preview ? preview.rows.filter((r) => !r.duplicate) : []);
  const counts = $derived({
    transfer: freshRows.filter((r) => r.type === 'transfer').length,
    expense: freshRows.filter((r) => r.type === 'expense').length,
    income: freshRows.filter((r) => r.type === 'income').length,
  });
</script>

<div class="page-head"><h1>Import CSV</h1></div>

<div class="card">
  {#if accounts.length === 0}
    <p class="muted" data-tour="import-no-account">
      Nothing to import into yet — a CSV lands in an account.
      <a href="#/accounts">Create one first →</a>
    </p>
  {:else}
  <div class="row">
    <label class="row" style="gap: 0.4rem;" data-tour="import-account">
      Into account
      <select bind:value={accountId}>
        {#each accounts as a (a.id)}<option value={String(a.id)}>{a.name}</option>{/each}
      </select>
    </label>
    {#if profiles.length > 0}
      <label class="row" style="gap: 0.4rem;">
        Format
        <select bind:value={profileId}>
          <option value="">detect automatically</option>
          {#each profiles as p (p.id)}<option value={String(p.id)}>{p.name}</option>{/each}
        </select>
      </label>
    {/if}
    <input type="file" accept=".csv,text/csv" onchange={onFile} data-tour="import-file" />
    <button class="primary" onclick={() => runPreview()} disabled={busy || !file}>Preview</button>
  </div>
  {/if}
  {#if error}<p class="error" style="margin: 0.6rem 0 0;">{error}</p>{/if}
</div>

{#if result}
  <div class="card">
    <strong>Done</strong> · {result.imported} imported · {result.skipped_duplicates} duplicates skipped ·
    {result.withdrawals_as_transfers} withdrawals → Cash · {result.auto_categorized} by rules ·
    <a href="#/inbox">{result.to_inbox} to Inbox</a>
  </div>
{/if}

<!-- ── the mapping editor ────────────────────────────────────────────────── -->
{#if mapping && draft}
  <div class="card">
    <strong>New format</strong>
    <p class="muted" style="margin: 0.3rem 0 0.8rem;">Check the guesses, then preview. Nothing is written until you confirm.</p>

    {#each mapping.warnings as w}
      <p class="error" style="margin: 0 0 0.5rem;">{w}</p>
    {/each}

    <div class="row muted" style="gap: 1rem; margin-bottom: 0.8rem; flex-wrap: wrap;">
      <span>{mapping.record_count} records · {mapping.data_rows} look like data</span>
      <span>encoding <code>{mapping.encoding}</code></span>
      <span>separator <code>{mapping.delimiter === '\t' ? 'tab' : mapping.delimiter}</code></span>
      <span>header on line {mapping.header_row || '—'}</span>
    </div>

    <div class="scroll-x">
      <table class="data stack cols">
        <thead>
          <tr><th>Column</th><th>What it holds</th><th>Is</th></tr>
        </thead>
        <tbody>
          {#each mapping.columns as col (col.index)}
            <tr>
              <td class="c-col"><strong>{col.header || `column ${col.index}`}</strong></td>
              <td class="muted c-samp" style="max-width: 30rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                {col.samples.join(' · ') || '(always empty)'}
              </td>
              <td class="c-role">
                <select bind:value={roles[col.index]}>
                  <option value="skip">ignore</option>
                  <option value="date">date — the day you spent it</option>
                  <option value="booking">date — the day the bank cleared it</option>
                  <option value="amount">amount (signed)</option>
                  <option value="debit">amount out</option>
                  <option value="credit">amount in</option>
                  <option value="sign">in/out marker</option>
                  <option value="payee">payee</option>
                  <option value="description">description</option>
                </select>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>

    <div class="row" style="gap: 1rem; margin-top: 0.9rem; flex-wrap: wrap;">
      <label class="row" style="gap: 0.4rem;">
        Dates read as
        <select bind:value={draft.date_format}>
          <option value="iso">2026-06-30</option>
          <option value="dmy">30.06.2026 · 30/06/2026</option>
          <option value="mdy">06/30/2026</option>
          <option value="ymd">2026/06/30</option>
        </select>
      </label>
      <label class="row" style="gap: 0.4rem;">
        Decimals
        <select bind:value={draft.decimal_separator}>
          <option value="comma">1.234,56</option>
          <option value="dot">1,234.56</option>
          <option value="auto">work it out per value</option>
        </select>
      </label>
      <label class="row" style="gap: 0.4rem;">
        <input type="checkbox" checked={draft.invert_sign === 1} onchange={(e) => (draft!.invert_sign = e.currentTarget.checked ? 1 : 0)} />
        Flip the sign (this export writes expenses as positive)
      </label>
    </div>

    {#if roles.includes('sign')}
      <label class="row" style="gap: 0.4rem; margin-top: 0.6rem;">
        Values in the marker column that mean money <em>out</em>
        <input bind:value={draft.sign_out_tokens} placeholder="S,Soll,D,Dare" class="wide" />
      </label>
    {/if}

    <label class="row" style="gap: 0.4rem; margin-top: 0.6rem;">
      Cash withdrawals say
      <input
        value={draft.withdrawal_patterns ?? ''}
        oninput={(e) => (draft!.withdrawal_patterns = e.currentTarget.value.trim() || null)}
        placeholder="geldautomat, bancomat, atm — blank for the built-in list"
        class="wide"
      />
    </label>
    <p class="muted" style="margin: 0.2rem 0 0; font-size: 0.85em;">Matches become transfers to Cash, not spending.</p>

    <div class="row" style="margin-top: 0.9rem; gap: 0.6rem; flex-wrap: wrap;">
      <label class="row" style="gap: 0.4rem;">
        <input type="checkbox" bind:checked={saveProfile} />
        Remember this format as
      </label>
      <input bind:value={profileName} placeholder="e.g. Sparkasse current account" disabled={!saveProfile} />
      <button class="primary" onclick={applyMapping} disabled={busy || !mappingReady}>Preview</button>
      <button class="ghost" onclick={() => (mapping = null)}>Cancel</button>
    </div>
    {#if !mappingReady}
      <p class="muted" style="margin: 0.4rem 0 0;">Needs a date column and a signed amount or an out/in pair.</p>
    {/if}
  </div>
{/if}

{#if preview}
  <div class="card">
    <div class="row" style="justify-content: space-between; margin-bottom: 0.75rem;">
      <span>
        <strong>{preview.summary.total}</strong> rows ·
        <code>{preview.source.kind === 'adapter' ? preview.source.label : preview.source.name}</code> ·
        <span class="muted">{preview.summary.duplicates} already imported</span>
      </span>
      <span class="muted">
        {counts.expense} expense · {counts.income} income · {counts.transfer} transfer · {preview.summary.auto_categorized} by rules
      </span>
    </div>

    {#if preview.issues.length > 0}
      <p class="error" style="margin: 0 0 0.75rem;">
        {preview.issues.length} of {preview.summary.scanned} records unreadable, skipped. One footer line is normal; many means a wrong mapping.
        <button class="ghost" onclick={() => (showIssues = !showIssues)}>{showIssues ? 'hide' : 'show them'}</button>
      </p>
      {#if showIssues}
        <ul class="muted" style="margin: 0 0 0.75rem; font-size: 0.85em;">
          {#each preview.issues as it (it.record)}
            <li>line {it.record}: {it.reason} — <code>{it.line}</code></li>
          {/each}
        </ul>
      {/if}
    {/if}

    <div class="scroll-x">
      <table class="data stack prev">
        <thead>
          <tr><th>Date</th><th>Payee / description</th><th class="num">Amount</th><th>Type</th><th>Rule suggests</th></tr>
        </thead>
        <tbody>
          {#each preview.rows as row, i (i)}
            <tr style={row.duplicate ? 'opacity: 0.45;' : ''}>
              <td class="muted c-date" style="white-space: nowrap;">{shortDate(row.date)}</td>
              <td class="c-payee">{row.payee ?? row.raw_description}</td>
              <td class="num c-amt" class:pos={row.amount > 0}>{formatCents(row.amount)}</td>
              <td class="c-type">
                {#if row.duplicate}
                  <span class="muted">duplicate</span>
                {:else}
                  <select value={row.type} onchange={(e) => setType(row, e.currentTarget.value as ImportRowType)}>
                    <option value="expense">expense</option>
                    <option value="income">income</option>
                    <option value="transfer">transfer → Cash</option>
                  </select>
                {/if}
              </td>
              <td class="muted c-sugg">
                {#if !row.duplicate && row.type === 'expense'}
                  {#if row.suggested_category}{row.suggested_category}{:else}<span style="opacity: 0.6;">→ Inbox</span>{/if}
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>

    <div class="row" style="margin-top: 0.9rem;">
      <button class="primary" onclick={runCommit} disabled={busy || freshRows.length === 0}>
        Import {freshRows.length} row{freshRows.length === 1 ? '' : 's'}
      </button>
      <button class="ghost" onclick={() => (preview = null)}>Cancel</button>
    </div>
  </div>
{/if}

{#if profiles.length > 0 && !preview && !mapping}
  <div class="card">
    <strong>Saved formats</strong>
    <p class="muted" style="margin: 0.3rem 0 0.6rem;">Matching files are read without asking. Encoding and separator lock once rows are imported.</p>
    <table class="data stack fmts">
      <tbody>
        {#each profiles as p (p.id)}
          <tr>
            <td class="c-name"><strong>{p.name}</strong></td>
            <td class="muted c-meta">
              {p.encoding} · separator <code>{p.delimiter === '\t' ? 'tab' : p.delimiter}</code> ·
              {p.date_format} dates
              {#if p.row_count}· <strong>{p.row_count}</strong> rows (locked){/if}
            </td>
            <td class="num c-del"><button class="ghost" onclick={() => removeProfile(p)}>✕</button></td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}

<style>
  input.wide { min-width: 14rem; flex: 1; }
  @media (max-width: 640px) {
    table.cols tr {
      grid-template-columns: 1fr;
      grid-template-areas: 'col' 'samp' 'role';
    }
    table.cols td.c-col { grid-area: col; }
    table.cols td.c-samp { grid-area: samp; font-size: 0.82rem; max-width: none !important; }
    table.cols td.c-role { grid-area: role; }
    table.cols td.c-role select { width: 100%; }

    table.prev tr {
      grid-template-columns: 1fr auto;
      grid-template-areas:
        'payee amt'
        'date type'
        'sugg sugg';
    }
    table.prev td.c-payee { grid-area: payee; }
    table.prev td.c-amt { grid-area: amt; }
    table.prev td.c-date { grid-area: date; font-size: 0.82rem; }
    table.prev td.c-type { grid-area: type; text-align: right; }
    table.prev td.c-sugg { grid-area: sugg; font-size: 0.82rem; }

    table.fmts tr {
      grid-template-columns: 1fr auto;
      grid-template-areas: 'name del' 'meta meta';
    }
    table.fmts td.c-name { grid-area: name; }
    table.fmts td.c-del { grid-area: del; }
    table.fmts td.c-meta { grid-area: meta; font-size: 0.82rem; }
  }
</style>
