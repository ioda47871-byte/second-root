import Link from "next/link";
import RadarWorkspace from "@/components/admin/radar/RadarWorkspace";
import styles from "@/components/admin/admin.module.css";
import { requireAdminPage } from "@/lib/admin/auth";
import { loadExclusions } from "@/lib/admin/exclusions";
import { RADAR_LIMITS } from "@/lib/radar/model";
import { exclusionsComplete } from "@/lib/radar/exclusions-check";
import { dncKeysFromExclusions } from "@/lib/radar/review";
import { createAuthClient } from "@/lib/supabase/server";

// Business Radar (#z6s89a): internal, admin-only research workspace. It reads
// the existing 除外リスト (sales_exclusions) read-only so those businesses are
// never prepared again; it writes nothing on the server and sends nothing.
// The list must be read completely: the rows read must equal the table's row
// count (same admin session, RLS). On an error, a mismatch, or more rows than
// the limit, nothing can be approved, copied or prepared (fail closed). The
// read time is passed down; after RADAR_LIMITS.dncFreshMinutes the page must
// be reloaded before approving or copying.

export default async function RadarPage() {
  await requireAdminPage();
  let externalDncKeys: string[] = [];
  let problem: string | null = null;
  try {
    const supabase = await createAuthClient();
    const { count, error } = await supabase.from("sales_exclusions").select("id", { count: "exact", head: true });
    const rows = error ? null : await loadExclusions(supabase, RADAR_LIMITS.maxExclusions + 1);
    const check = exclusionsComplete(rows?.length ?? null, error ? null : count, RADAR_LIMITS.maxExclusions);
    if (!check.ok) problem = check.reason;
    else if (!rows) problem = "除外リストを読み込めませんでした。";
    else externalDncKeys = dncKeysFromExclusions(rows);
  } catch {
    problem = "除外リストを読み込めませんでした。";
  }
  return (
    <>
      <p className={styles.muted}>
        <Link href="/admin/sales/radar/sns">SNS検索（Threads・X・Instagram）を開く →</Link>
      </p>
      {problem && (
        <p className={styles.error} role="alert">
          {problem}確認できるまで、承認・コピー・連絡準備はできません。再読み込みしてください。
        </p>
      )}
      <RadarWorkspace externalDncKeys={externalDncKeys} dncUnavailable={problem !== null} dncCheckedAt={new Date().toISOString()} />
    </>
  );
}
