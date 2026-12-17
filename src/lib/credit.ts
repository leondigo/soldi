// Where the *excess* of a repayment goes.
//
// A friend owes you 44,99 € and hands back 45,00 €. The 44,99 undoes the
// original expense (an offset), but the extra cent is not an undo of anything —
// it is money you now have that you never spent. It is booked as ordinary
// income in `credito restituito`, an income category the taxonomy already has
// (migration 0002).
//
// Looked up by name rather than by a schema flag: this is a plain income
// category the owner may rename, archive or fold into another. If it is gone,
// the excess row is created uncategorized and lands in the Inbox — never
// silently attached to the wrong category.
const CREDIT_RETURN = 'credito restituito';

export async function creditReturnCategoryId(db: D1Database): Promise<number | null> {
  const row = await db
    .prepare("SELECT id FROM categories WHERE name = ? AND kind = 'income' AND archived = 0")
    .bind(CREDIT_RETURN)
    .first<{ id: number }>();
  return row?.id ?? null;
}
