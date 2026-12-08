// Is the existing exclusion list read completely? The page reads the rows and,
// separately, the table's row count (same admin session and RLS). Only an
// exact match under the limit counts as complete. Anything unknown fails closed.

export function exclusionsComplete(rowsRead: number | null, tableCount: number | null, limit: number): { ok: true } | { ok: false; reason: string } {
  if (rowsRead === null || tableCount === null || !Number.isInteger(tableCount) || tableCount < 0) {
    return { ok: false, reason: "除外リストの件数を確認できませんでした。" };
  }
  if (tableCount > limit) return { ok: false, reason: `除外リストが ${limit} 件を超えていて、全件を照合できません。` };
  if (rowsRead !== tableCount) return { ok: false, reason: `除外リストを途中までしか読めませんでした（${rowsRead} / ${tableCount} 件）。` };
  return { ok: true };
}

/** The exclusion list was read recently enough to approve or copy. */
export function exclusionsFresh(checkedAt: string | undefined, now: Date, freshMinutes: number): boolean {
  if (!checkedAt) return false;
  const t = Date.parse(checkedAt);
  if (Number.isNaN(t)) return false;
  const age = now.getTime() - t;
  return age >= -60_000 && age <= freshMinutes * 60_000;
}
