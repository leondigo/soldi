/**
 * End-to-end check of reimbursements & advances (Phase 9) against a running
 * `wrangler dev`. Walks the two stories the feature exists for:
 *
 *   the wine bar — €80 fronted for four people, split €20 spending + €60 advance,
 *                  settled in cash twice and by a bank transfer three weeks later;
 *   the jacket   — €40 bought in April, refunded in May.
 *
 * plus a write-off, which is the only place "what does picking up the bill
 * actually cost me" becomes a real number.
 *
 * Run:  npm run dev   (in another shell)
 *       npm run verify:offsets
 *
 * Uses months in 2027 so it never collides with the seeded archive.
 */
const BASE = process.env.SOLDI_URL ?? 'http://127.0.0.1:8787';

let failures = 0;

function eq(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? '  ok ' : '  FAIL'} ${label}${ok ? '' : ` — got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`}`);
}

async function call(method: string, path: string, body?: unknown): Promise<any> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${method} ${path} → ${res.status} (not JSON): ${text.slice(0, 200)}`);
  }
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
  return json;
}

/**
 * Wipe the 2027 sandbox. Tracking ids by hand is not enough: a write-off CREATES
 * a row (the remainder in its new category) that the caller never sees, and a
 * leftover of those silently poisons the next run's month totals.
 */
async function clearSandbox(): Promise<void> {
  const res = await call('GET', '/api/transactions?from=2027-01-01&to=2027-12-31&limit=500');
  // A repayment split across several rows refuses a per-part delete: unlink it
  // (which merges the parts) first. The rows that vanish in the merge 404 below.
  for (const t of res.transactions) {
    if (t.offsets_id && t.split_group) {
      await fetch(`${BASE}/api/transactions/${t.id}/offset`, { method: 'DELETE' }).catch(() => {});
    }
  }
  for (const t of res.transactions) {
    await fetch(`${BASE}/api/transactions/${t.id}`, { method: 'DELETE' }).catch(() => {});
  }
}

async function summary(month: string) {
  return call('GET', `/api/reports/summary?month=${month}`);
}

// The database is not empty — the owner has real data, and may have real open
// advances. Every advance assertion is therefore a DELTA against a baseline taken
// at the start, never an absolute total.
let baseOutstanding = 0;
let baseCount = 0;
let baseNetWorthAdvances = 0;

async function outstandingDelta(): Promise<number> {
  return (await call('GET', '/api/advances')).outstanding - baseOutstanding;
}

async function main() {
  await clearSandbox();
  const base = await call('GET', '/api/advances');
  baseOutstanding = base.outstanding;
  baseCount = base.advances.length;
  baseNetWorthAdvances = (await call('GET', '/api/networth')).advances_outstanding;
  const { categories } = await call('GET', '/api/categories');
  const anticipi = categories.find((c: any) => c.is_advance === 1);
  const bere = categories.find((c: any) => c.name === 'bere');
  if (!anticipi || !bere) throw new Error('expected the seeded anticipi + bere categories');

  const accounts = await call('GET', '/api/accounts');
  const cash = accounts.find((a: any) => a.type === 'cash');
  let bank = accounts.find((a: any) => a.name === 'Verify Bank');
  if (!bank) bank = await call('POST', '/api/accounts', { name: 'Verify Bank', type: 'checking' });

  // ---------------------------------------------------------------- wine bar
  console.log('\nwine bar — €80 fronted, €20 of it actually yours');
  const bill = await call('POST', '/api/transactions', {
    account_id: bank.id,
    date: '2027-03-03',
    amount: -8000,
    payee: 'Enoteca — Marco, Luca, Giulia',
    splits: [
      { amount: -2000, category_id: bere.id },
      { amount: -6000, category_id: anticipi.id },
    ],
  });
  const advanceRow = bill.transactions.find((t: any) => t.category_id === anticipi.id);

  eq('March expenses are €20, not €80', (await summary('2027-03')).expenses, -2000);

  const open = await call('GET', '/api/advances');
  eq('one new open advance', open.advances.length - baseCount, 1);
  eq('€60 outstanding', open.outstanding - baseOutstanding, 6000);

  // Marco and Luca hand over cash on the night.
  await call('POST', `/api/advances/${advanceRow.id}/settle`, {
    amount: 2000, account_id: cash.id, date: '2027-03-03', payee: 'Marco',
  });
  await call('POST', `/api/advances/${advanceRow.id}/settle`, {
    amount: 2000, account_id: cash.id, date: '2027-03-03', payee: 'Luca',
  });
  eq('€20 still outstanding', await outstandingDelta(), 2000);

  // Giulia's transfer arrives three weeks later and lands in the Inbox like any
  // imported row — uncategorized, looking exactly like income.
  const giulia = await call('POST', '/api/transactions', {
    account_id: bank.id, date: '2027-03-22', amount: 2000,
    payee: 'GIULIA R', raw_description: 'SEPA GIULIA R',
  });

  const cands = await call('GET', `/api/advances/${advanceRow.id}/candidates`);
  eq('Giulia is the top candidate', cands.candidates[0]?.id, giulia.id);
  eq('and is flagged as an exact match', cands.candidates[0]?.reasons?.[0], 'exactly what is still owed');

  await call('POST', `/api/transactions/${giulia.id}/offset`, { target_id: advanceRow.id });
  eq('nothing outstanding', await outstandingDelta(), 0);

  const march = await summary('2027-03');
  eq('March expenses still €20', march.expenses, -2000);
  eq('none of the €60 became income', march.income, 0);
  eq('and none of it sits in the Inbox', march.by_category.length, 1);

  // ------------------------------------------------------------------ jacket
  console.log('\njacket — €40 in April, refunded in May');
  const jacket = await call('POST', '/api/transactions', {
    account_id: bank.id, date: '2027-04-02', amount: -4000,
    payee: 'Zara', category_id: bere.id,
  });
  eq('April expenses are €40', (await summary('2027-04')).expenses, -4000);

  const refund = await call('POST', '/api/transactions', {
    account_id: bank.id, date: '2027-05-10', amount: 4000, payee: 'Zara refund',
  });
  await call('POST', `/api/transactions/${refund.id}/offset`, { target_id: jacket.id });

  eq('April expenses drop to €0 retroactively', (await summary('2027-04')).expenses, 0);
  eq('May income is untouched by the refund', (await summary('2027-05')).income, 0);

  // --------------------------------------------------------------- write-off
  console.log('\nwrite-off — half repaid, the rest never comes');
  const solo = await call('POST', '/api/transactions', {
    account_id: bank.id, date: '2027-06-01', amount: -3000, payee: 'Cinema — Anna',
    splits: [
      { amount: -1000, category_id: bere.id },
      { amount: -2000, category_id: anticipi.id },
    ],
  });
  const soloAdvance = solo.transactions.find((t: any) => t.category_id === anticipi.id);

  await call('POST', `/api/advances/${soloAdvance.id}/settle`, {
    amount: 1000, account_id: cash.id, date: '2027-06-02', payee: 'Anna',
  });
  eq('June expenses are €10 while €10 is still owed', (await summary('2027-06')).expenses, -1000);

  const wo = await call('POST', `/api/advances/${soloAdvance.id}/write-off`, { category_id: bere.id });
  eq('€10 written off', wo.written_off, 1000);
  eq('the partly-repaid advance was split, not overwritten', wo.split, true);
  eq('June expenses become €20 — the loan was really spending', (await summary('2027-06')).expenses, -2000);
  eq('nothing outstanding', await outstandingDelta(), 0);

  // ------------------------------------------------- the rounded-up repayment
  // 44,99 € fronted, 45,00 € handed back. The cent is not a bigger refund — it
  // is income, and the advance must land exactly on zero.
  console.log(String.fromCharCode(10) + "rounded-up repayment — 44,99 € owed, 45,00 € back");
  const creditReturn = categories.find((c: any) => c.name === "credito restituito");
  if (!creditReturn) throw new Error("expected the seeded credito restituito category");

  const tab = await call("POST", "/api/transactions", {
    account_id: bank.id, date: "2027-07-04", amount: -4499,
    payee: "Sara", category_id: anticipi.id,
  });
  const back = await call("POST", "/api/transactions", {
    account_id: bank.id, date: "2027-07-09", amount: 4500, payee: "SARA B",
  });

  const rounded = await call("GET", `/api/advances/${tab.id}/candidates`);
  eq("the 45,00 € row is offered despite being bigger", rounded.candidates[0]?.id, back.id);
  eq("and says why", rounded.candidates[0]?.reasons?.[0], "rounded up — 0,01 € more than owed");

  const refused = await fetch(`${BASE}/api/transactions/${back.id}/offset`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ target_id: tab.id }),
  });
  eq("linking it refuses until the excess is accepted", refused.status, 400);

  const linked = await call("POST", `/api/transactions/${back.id}/offset`, {
    target_id: tab.id, allow_excess: true,
  });
  eq("1 cent was left over", linked.excess, 1);
  eq("the offset itself shrank to what was owed", linked.transaction.amount, 4499);
  eq("the advance is settled to the cent", await outstandingDelta(), 0);

  const july = await summary("2027-07");
  eq("July spent nothing — it was all a loan", july.expenses, 0);
  eq("the leftover cent is income", july.income, 1);
  eq("booked to credito restituito", july.income_by_category[0]?.category_id, creditReturn.id);

  // Same rule for cash handed over the counter, which never touches the Inbox.
  const coffee = await call("POST", "/api/transactions", {
    account_id: bank.id, date: "2027-07-20", amount: -1990,
    payee: "Bea", category_id: anticipi.id,
  });
  await call("POST", `/api/advances/${coffee.id}/settle`, {
    amount: 2000, account_id: cash.id, date: "2027-07-21", payee: "Bea", allow_excess: true,
  });
  eq("cash repayment settles the advance exactly", await outstandingDelta(), 0);
  eq("and 10 cents more became income", (await summary("2027-07")).income, 11);

  // ------------------------------------------------------------- invariants
  console.log('\ninvariants');
  const bad = await fetch(`${BASE}/api/transactions/${jacket.id}/offset`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ target_id: jacket.id }),
  });
  eq('a row cannot offset itself', bad.status, 400);

  const over = await call('POST', '/api/transactions', {
    account_id: bank.id, date: '2027-04-03', amount: 9900, payee: 'too much',
  });
  const overRes = await fetch(`${BASE}/api/transactions/${over.id}/offset`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ target_id: jacket.id }),
  });
  eq('you cannot get back more than you spent', overRes.status, 400);

  const wrongSign = await fetch(`${BASE}/api/transactions/${jacket.id}/offset`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ target_id: over.id }),
  });
  eq('an offset must point the other way', wrongSign.status, 400);

  // offsets_id is an enforced foreign key: every path that deletes a row must
  // move or release what points at it FIRST, or the delete fails outright.
  async function findRow(id: number): Promise<any> {
    const res = await call('GET', '/api/transactions?from=2027-01-01&to=2027-12-31&limit=500');
    return res.transactions.find((t: any) => t.id === id);
  }

  const delJacket = await fetch(`${BASE}/api/transactions/${jacket.id}`, { method: 'DELETE' });
  eq('a refunded purchase can be deleted', delJacket.status, 200);
  eq('…and its refund is released back to the Inbox', (await findRow(refund.id))?.offsets_id, null);

  const shoes = await call('POST', '/api/transactions', {
    account_id: bank.id, date: '2027-07-01', amount: -3000, payee: 'Shoes',
    splits: [
      { amount: -1000, category_id: bere.id },
      { amount: -2000, category_id: bere.id },
    ],
  });
  // Unsplit keeps the lowest id; refund the other one.
  const [keptPart, laterPart] = [...shoes.transactions].sort((a: any, b: any) => a.id - b.id);
  const shoesBack = await call('POST', '/api/transactions', {
    account_id: bank.id, date: '2027-07-05', amount: 2000, payee: 'Shoes refund',
  });
  await call('POST', `/api/transactions/${shoesBack.id}/offset`, { target_id: laterPart.id });
  const unsplit = await fetch(`${BASE}/api/transactions/${keptPart.id}/split`, { method: 'DELETE' });
  eq('a split with a refund on a later part can be merged', unsplit.status, 200);
  eq('…and the refund now offsets the merged row', (await findRow(shoesBack.id))?.offsets_id, keptPart.id);
  eq('July nets to the €10 kept', (await summary('2027-07')).expenses, -1000);

  // ------------------------------------------------- one night, one debt (7.2/7.3)
  console.log('\none night out — 22 + 10 + 8 € fronted, one debt, repaid in one go');
  const night = [] as any[];
  for (const [day, cents, payee] of [['01', -2200, 'Dinner'], ['02', -1000, 'Taxi'], ['03', -800, 'Round']] as const) {
    night.push(await call('POST', '/api/transactions', {
      account_id: bank.id, date: `2027-08-${day}`, amount: cents, payee, category_id: anticipi.id,
    }));
  }
  const [dinner, taxi, round] = night;
  for (const r of night) await call('PATCH', `/api/advances/${r.id}`, { debt: '  Night   out ' });
  const titled = await call('GET', '/api/advances');
  eq('the title is normalized and offered for autocomplete', titled.debts.includes('Night out'), true);
  eq('all three carry it', titled.advances.filter((a: any) => a.debt === 'Night out').length, 3);
  const notAdvance = await fetch(`${BASE}/api/advances/${shoesBack.id}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ debt: 'x' }),
  });
  eq('only an advance can carry a debt title', notAdvance.status, 404);
  eq('€40 outstanding', await outstandingDelta(), 4000);

  const transfer = await call('POST', '/api/transactions', {
    account_id: bank.id, date: '2027-08-10', amount: 4000, payee: 'NIGHT OUT PAYBACK',
  });
  const debtCands = await call('GET', `/api/advances/candidates?ids=${dinner.id},${taxi.id},${round.id}`);
  eq('the debt as a whole finds the transfer', debtCands.candidates[0]?.id, transfer.id);
  eq('as an exact match', debtCands.candidates[0]?.reasons?.[0], 'exactly what is still owed');

  const all3 = await call('POST', `/api/transactions/${transfer.id}/offset`, { target_ids: [dinner.id, taxi.id, round.id] });
  eq('the repayment became 3 parts', all3.parts, 3);
  eq('the original row is the first part', all3.transaction.amount, 2200);
  eq('nothing outstanding', await outstandingDelta(), 0);
  let aug = await summary('2027-08');
  eq('August spent nothing and earned nothing', [aug.expenses, aug.income], [0, 0]);

  const unsplitPart = await fetch(`${BASE}/api/transactions/${transfer.id}/split`, { method: 'DELETE' });
  eq('undo-split is refused on a repayment split', unsplitPart.status, 400);
  const delPart = await fetch(`${BASE}/api/transactions/${transfer.id}`, { method: 'DELETE' });
  eq('deleting one part is refused', delPart.status, 400);

  const parts = (await call('GET', '/api/transactions?from=2027-08-10&to=2027-08-10')).transactions;
  const laterPartId = parts.map((t: any) => t.id).filter((id: number) => id !== transfer.id)[0];
  const un = await call('DELETE', `/api/transactions/${laterPartId}/offset`);
  eq('unlinking any part merges the whole repayment back', [un.transaction.id, un.transaction.amount, un.transaction.split_group, un.transaction.offsets_id], [transfer.id, 4000, null, null]);
  eq('…and only one row is left', (await call('GET', '/api/transactions?from=2027-08-10&to=2027-08-10')).transactions.length, 1);
  eq('€40 outstanding again', await outstandingDelta(), 4000);

  console.log('\npartial — the owner chooses what it pays');
  const thirty = await call('POST', '/api/transactions', {
    account_id: bank.id, date: '2027-08-11', amount: 3000, payee: 'part payback',
  });
  const starved = await fetch(`${BASE}/api/transactions/${thirty.id}/offset`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ target_ids: [dinner.id, taxi.id, round.id] }),
  });
  eq('a ticked row the money never reaches is refused', starved.status, 400);
  await call('POST', `/api/transactions/${thirty.id}/offset`, { target_ids: [taxi.id, dinner.id] });
  const after30 = (await call('GET', '/api/advances')).advances;
  const rem = (id: number) => after30.find((a: any) => a.id === id)?.remaining;
  eq('filled in the order given: taxi full, dinner 20 of 22, round untouched', [rem(taxi.id), rem(dinner.id), rem(round.id)], [undefined, 200, 800]);
  await call('DELETE', `/api/transactions/${thirty.id}/offset`);
  await call('DELETE', `/api/transactions/${thirty.id}`);

  console.log('\nrounded up — 41 € back on 40 € owed');
  await call('DELETE', `/api/transactions/${transfer.id}`);
  const fortyOne = await call('POST', '/api/transactions', {
    account_id: bank.id, date: '2027-08-12', amount: 4100, payee: 'payback rounded',
  });
  const noExcess = await fetch(`${BASE}/api/transactions/${fortyOne.id}/offset`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ target_ids: [dinner.id, taxi.id, round.id] }),
  });
  eq('the excess must be accepted', noExcess.status, 400);
  const withExcess = await call('POST', `/api/transactions/${fortyOne.id}/offset`, {
    target_ids: [dinner.id, taxi.id, round.id], allow_excess: true,
  });
  eq('1 € left over', withExcess.excess, 100);
  aug = await summary('2027-08');
  eq('the euro is income, nothing else moved', [aug.expenses, aug.income], [0, 100]);
  eq('and the parts still sum to the money that arrived',
    (await call('GET', '/api/transactions?from=2027-08-12&to=2027-08-12')).transactions.reduce((s: number, t: any) => s + t.amount, 0), 4100);
  await call('DELETE', `/api/transactions/${fortyOne.id}/offset`);
  aug = await summary('2027-08');
  eq('unlinking takes the credito restituito part with it',
    aug.income_by_category.some((c: any) => c.category_id === creditReturn.id), false);
  eq('one row of 41 € again', (await call('GET', '/api/transactions?from=2027-08-12&to=2027-08-12')).transactions.map((t: any) => t.amount), [4100]);
  await call('DELETE', `/api/transactions/${fortyOne.id}`);

  console.log('\ncash for the whole debt');
  const cashSettle = await call('POST', '/api/advances/settle', {
    advance_ids: [round.id, taxi.id, dinner.id], amount: 4000, account_id: cash.id, date: '2027-08-15',
  });
  eq('one cash repayment settles all three', [cashSettle.remaining, await outstandingDelta()], [0, 0]);
  const cashRows = (await call('GET', '/api/transactions?from=2027-08-15&to=2027-08-15')).transactions;
  eq('as 3 linked parts named after the debt', cashRows.map((t: any) => [t.payee, Boolean(t.offsets_id)]), [['Night out', true], ['Night out', true], ['Night out', true]]);

  // -------------------------------------------------------------- net worth
  const nw = await call('GET', '/api/networth');
  eq('net worth is back to its baseline', nw.advances_outstanding, baseNetWorthAdvances);
  eq('assets = account balances + what is owed', nw.assets - nw.account_assets, nw.advances_outstanding);
}

main()
  .then(async () => {
    await clearSandbox();
    console.log(failures === 0 ? '\nall checks passed' : `\n${failures} CHECK(S) FAILED`);
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch(async (e) => {
    await clearSandbox().catch(() => {});
    console.error('\nerror:', e.message);
    process.exit(1);
  });
