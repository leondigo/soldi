/**
 * End-to-end check of editing a transaction's date and account (TODO §7.1)
 * against a running `wrangler dev`:
 *
 *   - a plain row moves date and account;
 *   - siblings come along: every split part, both transfer legs;
 *   - a transfer leg may change its own account, never onto the other leg's;
 *   - a row posted by the recurring engine refuses a date change;
 *   - archived accounts are closed in both directions;
 *   - deleting a part of an IMPORTED split folds its amount back into the keyed
 *     row (both when the deleted part is a sibling and when it is the keyed row
 *     itself); a manual split part just goes.
 *
 * Run:  npm run dev   (in another shell)
 *       npm run verify:edit
 *
 * Throwaway accounts, dates in 2028; everything it made is deleted at the end.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.env.SOLDI_URL ?? 'http://127.0.0.1:8787';

let failures = 0;
function eq(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? '  ok ' : '  FAIL'} ${label}${ok ? '' : ` — got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`}`);
}

async function api(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${BASE}/api/${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

// Through a file, not --command: on Windows the shell re-splits the arguments.
function sql(statements: string): void {
  const path = join(tmpdir(), `soldi-verify-edit-${process.pid}.sql`);
  writeFileSync(path, statements, 'utf8');
  try {
    execFileSync('npx', ['wrangler', 'd1', 'execute', 'soldi', '--local', '--file', path], {
      stdio: 'pipe',
      shell: process.platform === 'win32',
    });
  } finally {
    unlinkSync(path);
  }
}

async function row(id: number): Promise<any> {
  const res = await api('GET', `transactions?from=2028-01-01&to=2028-12-31&limit=500`);
  return res.body.transactions.find((t: any) => t.id === id) ?? null;
}

async function account(name: string): Promise<number> {
  const res = await api('POST', 'accounts', { name, type: 'checking', opening_balance: 0 });
  if (res.status !== 201 && res.status !== 200) {
    console.error(`could not create a test account (${res.status}) — is \`npm run dev\` running?`);
    process.exit(1);
  }
  return res.body.id;
}

async function manual(account_id: number, date: string, amount: number, payee: string): Promise<number> {
  const res = await api('POST', 'transactions', { account_id, date, amount, payee });
  return (res.body.transaction ?? res.body).id;
}

console.log('Editing date and account — end to end\n');

const A = await account('ZZ edit A');
const B = await account('ZZ edit B');
const C = await account('ZZ edit C');
const D = await account('ZZ edit archived');
const accountIds = [A, B, C, D];

try {
  const cats = (await api('GET', 'categories')).body;
  const expense = (Array.isArray(cats) ? cats : cats.categories).filter((c: any) => c.kind === 'expense' && !c.is_advance);
  const [X, Y] = [expense[0].id, expense[1].id];

  console.log('A plain row');
  const plain = await manual(A, '2028-03-10', -1500, 'ZZ plain');
  eq('date + account in one PATCH', (await api('PATCH', `transactions/${plain}`, { date: '2028-03-12', account_id: B })).status, 200);
  const p = await row(plain);
  eq('moved', [p.date, p.account_id], ['2028-03-12', B]);

  console.log('\nA manual split: every part comes along');
  const whole = await manual(A, '2028-03-15', -3000, 'ZZ split');
  const split = await api('POST', `transactions/${whole}/split`, {
    splits: [{ amount: -1000, category_id: X }, { amount: -2000, category_id: Y }],
  });
  const [s1, s2] = split.body.transactions.map((t: any) => t.id);
  await api('PATCH', `transactions/${s2}`, { date: '2028-03-16' });
  eq('date on part 2 moves part 1', (await row(s1)).date, '2028-03-16');
  await api('PATCH', `transactions/${s1}`, { account_id: C });
  eq('account on part 1 moves part 2', (await row(s2)).account_id, C);
  await api('DELETE', `transactions/${s2}`);
  eq('deleting a manual part removes that money', (await row(s1)).amount, -1000);

  console.log('\nA transfer');
  const tr = await api('POST', 'transactions/transfer', { from_account_id: A, to_account_id: B, date: '2028-03-20', amount: 5000 });
  const legs = (await api('GET', 'transactions?from=2028-03-20&to=2028-03-20&limit=50')).body.transactions.filter(
    (t: any) => t.transfer_group && t.transfer_group === (tr.body.transfer_group ?? t.transfer_group) && [A, B].includes(t.account_id)
  );
  const out = legs.find((t: any) => t.amount < 0);
  const inn = legs.find((t: any) => t.amount > 0);
  await api('PATCH', `transactions/${out.id}`, { date: '2028-03-21' });
  eq('date moves both legs', (await row(inn.id)).date, '2028-03-21');
  eq('a leg may change its own account', (await api('PATCH', `transactions/${out.id}`, { account_id: C })).status, 200);
  eq('…but not onto the other leg', (await api('PATCH', `transactions/${out.id}`, { account_id: B })).status, 400);
  eq('the other leg stayed put', (await row(inn.id)).account_id, B);

  console.log('\nA recurring-posted row');
  sql(`INSERT INTO transactions (account_id, date, amount, payee, source) VALUES (${A}, '2028-04-01', -999, 'ZZ recurring', 'recurring');`);
  const rec = (await api('GET', 'transactions?from=2028-04-01&to=2028-04-01&limit=50')).body.transactions.find((t: any) => t.payee === 'ZZ recurring');
  eq('date change refused', (await api('PATCH', `transactions/${rec.id}`, { date: '2028-04-03' })).status, 400);
  eq('payee still editable', (await api('PATCH', `transactions/${rec.id}`, { payee: 'ZZ recurring renamed' })).status, 200);
  eq('account still editable', (await api('PATCH', `transactions/${rec.id}`, { account_id: B })).status, 200);

  console.log('\nArchived accounts');
  eq('archive the empty account', (await api('POST', `accounts/${D}/archive`, {})).status, 200);
  eq('nothing moves onto it', (await api('PATCH', `transactions/${plain}`, { account_id: D })).status, 400);

  console.log('\nAn imported split');
  sql(
    `INSERT INTO transactions (account_id, date, amount, payee, raw_description, source, import_hash, source_line)
     VALUES (${A}, '2028-05-02', -3000, 'ZZ imported', 'ZZ IMPORTED', 'import', 'zz-verify-edit-${Date.now()}', 'ZZ;line');`
  );
  const keyed = (await api('GET', 'transactions?from=2028-05-02&to=2028-05-02&limit=50')).body.transactions.find((t: any) => t.payee === 'ZZ imported').id;
  const sp = await api('POST', `transactions/${keyed}/split`, {
    splits: [{ amount: -1000, category_id: X }, { amount: -2000, category_id: Y }],
  });
  const other = sp.body.transactions.find((t: any) => t.id !== keyed).id;
  await api('DELETE', `transactions/${other}`);
  const k1 = await row(keyed);
  eq('deleting a sibling folds it into the keyed row', [k1.amount, k1.split_group], [-3000, null]);

  const sp2 = await api('POST', `transactions/${keyed}/split`, {
    splits: [{ amount: -1000, category_id: X }, { amount: -2000, category_id: Y, notes: 'ZZ heir' }],
  });
  const heir = sp2.body.transactions.find((t: any) => t.id !== keyed).id;
  await api('DELETE', `transactions/${keyed}`);
  const k2 = await row(keyed);
  eq('deleting the keyed part keeps the keyed row…', k2 !== null, true);
  eq('…with the whole amount and the heir\'s category', [k2?.amount, k2?.category_id, k2?.notes], [-3000, Y, 'ZZ heir']);
  eq('…and the heir is gone', await row(heir), null);
} finally {
  sql(
    `DELETE FROM transactions WHERE account_id IN (${accountIds.join(', ')});
     DELETE FROM accounts WHERE id IN (${accountIds.join(', ')});`
  );
}

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
