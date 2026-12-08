import { assessPost } from "./classify";
import { demoSearch } from "./fixtures";
import { SNS_LIMITS, SNS_PLATFORMS, SNS_PROFILES, type SnsAssessment, type SnsPlatform, type SnsPost, type SnsProfileId } from "./model";
import { liveBlockedInProduction, liveEnabled, liveRequested, liveSearch, type FetchLike, type LiveEnv } from "./providers";

export type SnsSearchInput = { profileId: SnsProfileId; platform: SnsPlatform; presetId: string };

export type SnsResultItem = { post: SnsPost; assessment: SnsAssessment };

export type SnsSearchSummary = { total: number; candidates: number; excluded: Record<string, number> };

export type SnsSearchResult =
  | { ok: true; mode: "demo" | "live"; items: SnsResultItem[]; summary: SnsSearchSummary }
  | { ok: false; error: string };

/**
 * Per-process daily counter. It is checked and incremented synchronously
 * before the first await, so concurrent requests in one process cannot pass
 * the limit together. It does NOT survive a restart and is not shared between
 * server instances: the authoritative cost cap is the provider-side one
 * (X: prepaid credits, no auto-recharge, a spending limit; Threads: Meta's own
 * query quota). Live search is also refused in production.
 */
export type UsageCounter = { used(day: string): number; add(day: string): void };

export function memoryUsage(): UsageCounter {
  const m = new Map<string, number>();
  return {
    used: (day) => m.get(day) ?? 0,
    add: (day) => {
      for (const k of m.keys()) if (k !== day) m.delete(k);
      m.set(day, (m.get(day) ?? 0) + 1);
    },
  };
}

export function parseSearchInput(input: unknown): SnsSearchInput | null {
  if (!input || typeof input !== "object") return null;
  const { profileId, platform, presetId } = input as Record<string, unknown>;
  if (profileId !== "second-root" && profileId !== "bonitoworks") return null;
  if (typeof platform !== "string" || !(SNS_PLATFORMS as readonly string[]).includes(platform)) return null;
  if (typeof presetId !== "string") return null;
  const preset = SNS_PROFILES[profileId].presets.find((p) => p.id === presetId);
  if (!preset || !preset.platforms.includes(platform as SnsPlatform)) return null;
  return { profileId, platform: platform as SnsPlatform, presetId };
}

export function summarize(items: SnsResultItem[]): SnsSearchSummary {
  const excluded: Record<string, number> = {};
  for (const { assessment } of items) if (assessment.excluded) excluded[assessment.excluded] = (excluded[assessment.excluded] ?? 0) + 1;
  return { total: items.length, candidates: items.filter((i) => i.assessment.candidate).length, excluded };
}

export async function runSnsSearch(
  raw: unknown,
  deps: { env: LiveEnv; fetchImpl: FetchLike; usage: UsageCounter; now: Date },
): Promise<SnsSearchResult> {
  const input = parseSearchInput(raw);
  if (!input) return { ok: false, error: "検索の条件が正しくありません。" };
  const profile = SNS_PROFILES[input.profileId];
  const preset = profile.presets.find((p) => p.id === input.presetId)!;
  if (liveBlockedInProduction(deps.env)) return { ok: false, error: "本番環境では実データの検索は無効です。" };
  const live = liveEnabled(deps.env, input.platform);
  // In live mode never fall back to demo data silently.
  if (liveRequested(deps.env) && !live) {
    return { ok: false, error: input.platform === "instagram" ? "Instagram は実データの検索に未対応です（架空データでのみ確認できます）。" : "このSNSの認証情報が設定されていません。" };
  }
  let posts: SnsPost[];
  if (live) {
    const day = deps.now.toISOString().slice(0, 10);
    if (deps.usage.used(day) >= SNS_LIMITS.dailyRuns) return { ok: false, error: "今日の検索回数の上限に達しました。" };
    deps.usage.add(day); // counted before the call: a failed call still may cost
    const res = await liveSearch(input.platform as "threads" | "x", preset, deps.env, deps.fetchImpl);
    if (!res.ok) return { ok: false, error: res.error };
    posts = res.posts.slice(0, SNS_LIMITS.perRun);
  } else {
    posts = demoSearch(input.platform, preset.id, SNS_LIMITS.perRun);
  }
  const items = posts
    .map((post) => ({ post, assessment: assessPost(post, profile) }))
    .sort((a, b) => Number(b.assessment.candidate) - Number(a.assessment.candidate) || b.assessment.score - a.assessment.score);
  return { ok: true, mode: live ? "live" : "demo", items, summary: summarize(items) };
}
