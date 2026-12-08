"use server";

import { requireAdmin } from "@/lib/admin/auth";
import { memoryUsage, runSnsSearch, type SnsSearchResult } from "@/lib/radar/sns/search";

// Business Radar SNS search (admin only). Read-only: it writes nothing to the
// database, stores no post, and sends nothing. Demo data unless
// RADAR_SNS_LIVE=1 and the platform's token are set on the server.
const usage = memoryUsage();

export async function searchSns(input: unknown): Promise<SnsSearchResult> {
  await requireAdmin();
  return runSnsSearch(input, {
    env: { RADAR_SNS_LIVE: process.env.RADAR_SNS_LIVE, VERCEL_ENV: process.env.VERCEL_ENV, THREADS_ACCESS_TOKEN: process.env.THREADS_ACCESS_TOKEN, X_BEARER_TOKEN: process.env.X_BEARER_TOKEN },
    fetchImpl: fetch,
    usage,
    now: new Date(),
  });
}
