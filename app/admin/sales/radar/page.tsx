import RadarWorkspace from "@/components/admin/radar/RadarWorkspace";
import styles from "@/components/admin/admin.module.css";
import { requireAdminPage } from "@/lib/admin/auth";
import { loadExclusions } from "@/lib/admin/exclusions";
import { dncKeysFromExclusions } from "@/lib/radar/review";
import { createAuthClient } from "@/lib/supabase/server";

// Business Radar (#z6s89a): internal, admin-only research workspace. It reads
// the existing 除外リスト (sales_exclusions) read-only so those businesses are
// never prepared again; it writes nothing on the server and sends nothing.

export default async function RadarPage() {
  await requireAdminPage();
  let externalDncKeys: string[] = [];
  let exclusionsError = false;
  try {
    externalDncKeys = dncKeysFromExclusions(await loadExclusions(await createAuthClient()));
  } catch {
    exclusionsError = true;
  }
  return (
    <>
      {exclusionsError && (
        <p className={styles.error} role="alert">
          除外リストを読み込めませんでした。確認できるまで承認（連絡準備）はできません。再読み込みしてください。
        </p>
      )}
      <RadarWorkspace externalDncKeys={externalDncKeys} dncUnavailable={exclusionsError} />
    </>
  );
}
