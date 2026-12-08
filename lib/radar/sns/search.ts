import { assessPost } from "./classify";
import { demoSearch } from "./fixtures";
import { SNS_LIMITS, SNS_PLATFORMS, SNS_PROFILES, type ExcludeReason, type SnsAssessment, type SnsPlatform, type SnsPost, type SnsProfileId } from "./model";
import { liveBlockReason, liveEnabled, liveRequested, liveSearch, type FetchLike, type LiveEnv } from "./providers";

export type SnsSearchInput = { profileId: SnsProfileId; platform: SnsPlatform; presetId: string };

export type SnsResultItem = { post: SnsPost; assessment: SnsAssessment };

export type SnsSearchSummary = {
  /** Posts the source returned. */
  received: number;
  /** Posts dropped because they were malformed (no id, unsafe link). */
  skipped: number;
  /** Posts sent to the browser. In live mode only candidates are sent. */
  shown: number;
  candidates: number;
  excluded: Partial<Record<ExcludeReason, number>>;
};

export type SnsSearchResult =
  | { ok: true; mode: "demo" | "live"; query: SnsSearchInput; items: SnsResultItem[]; summary: SnsSearchSummary }
  | { ok: false; error: string };

/**
 * Per-process daily counter and single-flight lock. begin() checks and
 * reserves synchronously before the first await, so concurrent requests in
 * one process cannot pass the limit together, and only one live search runs
 * at a time (others are refused, not queued). A failed call still counts.
 * It does NOT survive a restart and is not shared between processes: the
 * provider-side settings are the outer limit (X: prepaid credits, no
 * auto-recharge, a spending limit — not a hard guarantee, the balance can go
 * slightly negative; Threads: Meta's query quota, which is not a cost cap).
 */
export type UsageCounter = { begin(day: string): "ok" | "limit" | "busy"; end(): void; used(day: string): number };

export function memoryUsage(): UsageCounter {
  const m = new Map<string, number>();
  let busy = false;
  return {
    used: (day) => m.get(day) ?? 0,
    begin: (day) => {
      if (busy) return "busy";
      if ((m.get(day) ?? 0) >= SNS_LIMITS.dailyRuns) return "limit";
      for (const k of m.keys()) if (k !== day) m.delete(k);
      m.set(day, (m.get(day) ?? 0) + 1);
      busy = true;
      return "ok";
    },
    end: () => {
      busy = false;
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

export function summarize(items: SnsResultItem[], received: number, skipped: number, shown: number): SnsSearchSummary {
  const excluded: Partial<Record<ExcludeReason, number>> = {};
  for (const { assessment } of items) if (assessment.excluded) excluded[assessment.excluded] = (excluded[assessment.excluded] ?? 0) + 1;
  return { received, skipped, shown, candidates: items.filter((i) => i.assessment.candidate).length, excluded };
}

export async function runSnsSearch(
  raw: unknown,
  deps: { env: LiveEnv; fetchImpl: FetchLike; usage: UsageCounter; now: Date },
): Promise<SnsSearchResult> {
  const input = parseSearchInput(raw);
  if (!input) return { ok: false, error: "検索の条件が正しくありません。" };
  const profile = SNS_PROFILES[input.profileId];
  const preset = profile.presets.find((p) => p.id === input.presetId)!;

  if (liveRequested(deps.env)) {
    // Live mode: every gate is checked before any network call, and there is
    // never a silent fallback to demo data.
    const blocked = liveBlockReason(deps.env);
    if (blocked) return { ok: false, error: blocked };
    if (!profile.liveAllowed || !preset.liveAllowed) return { ok: false, error: "実データで使えるのは、Second Root の明示的な依頼・公式の募集の検索だけです（この検索は架空データのみ）。" };
    if (input.platform === "instagram") return { ok: false, error: "Instagram は実データの検索に未対応です（架空データでのみ確認できます）。" };
    if (!liveEnabled(deps.env, input.platform)) return { ok: false, error: "このSNSの認証情報が設定されていません。" };
    const day = deps.now.toISOString().slice(0, 10);
    const slot = deps.usage.begin(day);
    if (slot === "limit") return { ok: false, error: "今日の検索回数の上限に達しました。" };
    if (slot === "busy") return { ok: false, error: "別の検索の実行中です。終わってから検索してください。" };
    try {
      const res = await liveSearch(input.platform, preset, deps.env, deps.fetchImpl);
      if (!res.ok) return { ok: false, error: res.error };
      const assessed = res.posts.slice(0, SNS_LIMITS.perRun).map((post) => ({ post, assessment: assessPost(post, profile) }));
      // Excluded posts (individuals, unknown authors, other regions…) are
      // discarded here; only their anonymous reason counts leave the server.
      const items = assessed.filter((i) => i.assessment.candidate);
      return { ok: true, mode: "live", query: input, items, summary: summarize(assessed, res.received, res.skipped, items.length) };
    } finally {
      deps.usage.end();
    }
  }

  const posts = demoSearch(input.platform, preset.id, SNS_LIMITS.perRun);
  const items = posts
    .map((post) => ({ post, assessment: assessPost(post, profile) }))
    .sort((a, b) => Number(b.assessment.candidate) - Number(a.assessment.candidate) || b.assessment.score - a.assessment.score);
  return { ok: true, mode: "demo", query: input, items, summary: summarize(items, posts.length, 0, items.length) };
}
