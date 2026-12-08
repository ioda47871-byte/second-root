import SnsSearchPanel from "@/components/admin/radar/SnsSearchPanel";
import { requireAdminPage } from "@/lib/admin/auth";

// Business Radar: SNS search (Threads → X → Instagram). Admin only. Results
// are shown in this tab only and never saved; only anonymous counts are kept
// in the tab. Demo data unless live search is configured on the server.

export default async function RadarSnsPage() {
  await requireAdminPage();
  return <SnsSearchPanel live={process.env.RADAR_SNS_LIVE === "1" && process.env.VERCEL_ENV !== "production"} />;
}
