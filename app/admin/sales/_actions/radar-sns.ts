"use server";

import { headers } from "next/headers";
import { requireAdmin } from "@/lib/admin/auth";
import { memoryUsage, runSnsSearch, type SnsSearchResult } from "@/lib/radar/sns/search";

// Business Radar SNS search (admin only). Read-only: it writes nothing to the
// database, stores no post, logs nothing and sends nothing. Demo data unless
// RADAR_SNS_LIVE=1, a token, a non-production local dev server and a loopback
// request host all hold (lib/radar/sns/providers.ts liveBlockReason).
const usage = memoryUsage();

export async function searchSns(input: unknown): Promise<SnsSearchResult> {
  await requireAdmin();
  const host = (await headers()).get("host") ?? undefined;
  return runSnsSearch(input, {
    env: {
      RADAR_SNS_LIVE: process.env.RADAR_SNS_LIVE,
      THREADS_ACCESS_TOKEN: process.env.THREADS_ACCESS_TOKEN,
      X_BEARER_TOKEN: process.env.X_BEARER_TOKEN,
      NODE_ENV: process.env.NODE_ENV,
      VERCEL: process.env.VERCEL,
      VERCEL_ENV: process.env.VERCEL_ENV,
      REQUEST_HOST: host,
    },
    fetchImpl: fetch,
    usage,
    now: new Date(),
  });
}
