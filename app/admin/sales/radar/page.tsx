import RadarWorkspace from "@/components/admin/radar/RadarWorkspace";
import styles from "@/components/admin/admin.module.css";
import { requireAdminPage } from "@/lib/admin/auth";
import { loadExclusions } from "@/lib/admin/exclusions";
import { RADAR_LIMITS } from "@/lib/radar/model";
import { dncKeysFromExclusions } from "@/lib/radar/review";
import { createAuthClient } from "@/lib/supabase/server";

// Business Radar (#z6s89a): internal, admin-only research workspace. It reads
// the existing 除外リスト (sales_exclusions) read-only so those businesses are
// never prepared again; it writes nothing on the server and sends nothing.
// The list must be read completely: on an error, or when there are more rows
// than the limit, nothing can be approved, copied or prepared (fail closed).

export default async function RadarPage() {
  await requireAdminPage();
  let externalDncKeys: string[] = [];
  let problem: string | null = null;
  try {
    const rows = await loadExclusions(await createAuthClient(), RADAR_LIMITS.maxExclusions + 1);
    if (rows.length > RADAR_LIMITS.maxExclusions) problem = `除外リストが ${RADAR_LIMITS.maxExclusions} 件を超えていて、全件を照合できません。`;
    else externalDncKeys = dncKeysFromExclusions(rows);
  } catch {
    problem = "除外リストを読み込めませんでした。";
  }
  return (
    <>
      {problem && (
        <p className={styles.error} role="alert">
          {problem}確認できるまで、承認・コピー・連絡準備はできません。再読み込みしてください。
        </p>
      )}
      <RadarWorkspace externalDncKeys={externalDncKeys} dncUnavailable={problem !== null} />
    </>
  );
}
