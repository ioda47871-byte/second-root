import { cleanText, safePermalink } from "./classify";
import { SNS_LIMITS, type SnsPost, type SnsQueryPreset } from "./model";

// Official API request builders and response mappers. Only Threads
// keyword_search and X recent search are supported. Instagram has no live
// provider (hashtag search needs a separate id lookup and Meta review); it is
// demo-only for now. Tokens go in the Authorization header, never in a URL,
// and response bodies are never logged.

export type LiveEnv = {
  RADAR_SNS_LIVE?: string;
  /** Vercel sets this; live search is never allowed in production. */
  VERCEL_ENV?: string;
  THREADS_ACCESS_TOKEN?: string;
  X_BEARER_TOKEN?: string;
};

export type LiveRequest = { url: string; headers: Record<string, string> };

export function buildThreadsRequest(preset: SnsQueryPreset, token: string, limit = SNS_LIMITS.perRun): LiveRequest {
  const params = new URLSearchParams({
    q: preset.q,
    search_type: "RECENT",
    search_mode: preset.mode === "tag" ? "TAG" : "KEYWORD",
    limit: String(Math.min(Math.max(limit, 1), 25)),
    fields: "id,text,timestamp,permalink,username",
  });
  return { url: `https://graph.threads.net/v1.0/keyword_search?${params}`, headers: { Authorization: `Bearer ${token}` } };
}

export function buildXRequest(preset: SnsQueryPreset, token: string): LiveRequest {
  const core = preset.mode === "tag" ? `#${preset.q.replace(/^#/, "")}` : preset.q;
  // No expansions: user objects are billed separately ($0.010 each) and are
  // not needed. max_results is fixed to the API minimum (10).
  const params = new URLSearchParams({
    query: `${core} -is:retweet -is:reply lang:ja`,
    max_results: "10",
    "tweet.fields": "created_at",
  });
  return { url: `https://api.x.com/2/tweets/search/recent?${params}`, headers: { Authorization: `Bearer ${token}` } };
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export function mapThreadsResponse(body: unknown): SnsPost[] {
  const data = obj(body)?.data;
  if (!Array.isArray(data)) return [];
  const out: SnsPost[] = [];
  for (const item of data.slice(0, 25)) {
    const o = obj(item);
    if (!o || typeof o.id !== "string") continue;
    const permalink = safePermalink("threads", o.permalink);
    if (!permalink) continue;
    out.push({
      platform: "threads",
      id: o.id.slice(0, 64),
      permalink,
      text: cleanText(o.text),
      postedAt: typeof o.timestamp === "string" ? o.timestamp.slice(0, 40) : null,
      authorName: typeof o.username === "string" ? o.username.slice(0, 60) : null,
      demo: false,
    });
  }
  return out;
}

export function mapXResponse(body: unknown): SnsPost[] {
  const data = obj(body)?.data;
  if (!Array.isArray(data)) return [];
  const out: SnsPost[] = [];
  for (const item of data.slice(0, 10)) {
    const o = obj(item);
    if (!o || typeof o.id !== "string" || !/^\d{1,25}$/.test(o.id)) continue;
    out.push({
      platform: "x",
      id: o.id,
      permalink: `https://x.com/i/web/status/${o.id}`,
      text: cleanText(o.text),
      postedAt: typeof o.created_at === "string" ? o.created_at.slice(0, 40) : null,
      authorName: null,
      demo: false,
    });
  }
  return out;
}

export type FetchLike = (url: string, init: { headers: Record<string, string>; signal: AbortSignal; cache: "no-store" }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type LiveResult = { ok: true; posts: SnsPost[] } | { ok: false; error: string };

/** Live search. Callers must check liveEnabled() first. */
export async function liveSearch(platform: "threads" | "x", preset: SnsQueryPreset, env: LiveEnv, fetchImpl: FetchLike): Promise<LiveResult> {
  const token = platform === "threads" ? env.THREADS_ACCESS_TOKEN : env.X_BEARER_TOKEN;
  if (!token) return { ok: false, error: "認証情報が設定されていません。" };
  const req = platform === "threads" ? buildThreadsRequest(preset, token) : buildXRequest(preset, token);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SNS_LIMITS.timeoutMs);
  try {
    const res = await fetchImpl(req.url, { headers: req.headers, signal: controller.signal, cache: "no-store" });
    if (!res.ok) return { ok: false, error: res.status === 429 ? "回数の上限に達しました。時間をおいてください。" : `検索できませんでした（${res.status}）。` };
    const body = await res.json();
    return { ok: true, posts: platform === "threads" ? mapThreadsResponse(body) : mapXResponse(body) };
  } catch {
    return { ok: false, error: "検索できませんでした（通信エラー）。" };
  } finally {
    clearTimeout(timer);
  }
}

export function liveRequested(env: LiveEnv): boolean {
  return env.RADAR_SNS_LIVE === "1";
}

export function liveBlockedInProduction(env: LiveEnv): boolean {
  return liveRequested(env) && env.VERCEL_ENV === "production";
}

export function liveEnabled(env: LiveEnv, platform: string): boolean {
  if (!liveRequested(env) || liveBlockedInProduction(env)) return false;
  if (platform === "threads") return Boolean(env.THREADS_ACCESS_TOKEN);
  if (platform === "x") return Boolean(env.X_BEARER_TOKEN);
  return false;
}
