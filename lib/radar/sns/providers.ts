import { cleanDate, cleanText, safePermalink } from "./classify";
import { SNS_LIMITS, type SnsPost, type SnsQueryPreset } from "./model";

// Official API request builders and response mappers. Only Threads
// keyword_search and X recent search are supported. Instagram has no live
// provider; it is demo-only. Tokens go in the Authorization header, never in
// a URL, and response bodies are never logged.

export type LiveEnv = {
  RADAR_SNS_LIVE?: string;
  THREADS_ACCESS_TOKEN?: string;
  X_BEARER_TOKEN?: string;
  NODE_ENV?: string;
  /** Vercel sets VERCEL=1 and VERCEL_ENV on every hosted deployment. */
  VERCEL?: string;
  VERCEL_ENV?: string;
  /** Host header of the admin request (set by the server action). */
  REQUEST_HOST?: string;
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
    query: `${core} -is:retweet -is:reply -is:quote lang:ja`,
    max_results: "10",
    "tweet.fields": "created_at",
  });
  return { url: `https://api.x.com/2/tweets/search/recent?${params}`, headers: { Authorization: `Bearer ${token}` } };
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export type Mapped = { posts: SnsPost[]; received: number; skipped: number };

/** null = malformed or an error payload (distinct from a valid empty result). */
export function mapThreadsResponse(body: unknown): Mapped | null {
  const o = obj(body);
  if (!o || "error" in o || !Array.isArray(o.data)) return null;
  const data = o.data.slice(0, 25);
  const posts: SnsPost[] = [];
  for (const item of data) {
    const p = obj(item);
    if (!p || typeof p.id !== "string" || !/^[\w-]{1,64}$/.test(p.id)) continue;
    const permalink = safePermalink("threads", p.permalink);
    if (!permalink) continue;
    posts.push({
      platform: "threads",
      id: p.id,
      permalink,
      text: cleanText(p.text),
      postedAt: cleanDate(p.timestamp),
      authorName: typeof p.username === "string" ? p.username.slice(0, 60) : null,
      demo: false,
    });
  }
  return { posts, received: data.length, skipped: data.length - posts.length };
}

export function mapXResponse(body: unknown): Mapped | null {
  const o = obj(body);
  if (!o || ("errors" in o && !Array.isArray(o.data))) return null;
  // A valid search with no results has no data array but a meta object.
  const data = Array.isArray(o.data) ? o.data.slice(0, 10) : obj(o.meta) ? [] : null;
  if (!data) return null;
  const posts: SnsPost[] = [];
  for (const item of data) {
    const p = obj(item);
    if (!p || typeof p.id !== "string" || !/^\d{1,25}$/.test(p.id)) continue;
    posts.push({
      platform: "x",
      id: p.id,
      permalink: `https://x.com/i/web/status/${p.id}`,
      text: cleanText(p.text),
      postedAt: cleanDate(p.created_at),
      authorName: null,
      demo: false,
    });
  }
  return { posts, received: data.length, skipped: data.length - posts.length };
}

export type FetchLike = (url: string, init: { headers: Record<string, string>; signal: AbortSignal; cache: "no-store" }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type LiveResult = ({ ok: true } & Mapped) | { ok: false; error: string };

export function liveRequested(env: LiveEnv): boolean {
  return env.RADAR_SNS_LIVE === "1";
}

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;

/**
 * Live search runs only on a developer machine: never in a production build,
 * never on Vercel (any environment), and only for requests addressed to a
 * loopback host. Returns the reason it is blocked, or null.
 */
export function liveBlockReason(env: LiveEnv): string | null {
  if (!liveRequested(env)) return "実データの検索は無効です。";
  if (env.VERCEL_ENV === "production") return "本番環境では実データの検索は無効です。";
  if (env.VERCEL === "1" || env.VERCEL_ENV) return "公開環境では実データの検索は無効です（ローカルの検証環境のみ）。";
  if (env.NODE_ENV === "production") return "本番ビルドでは実データの検索は無効です（ローカルの開発サーバーのみ）。";
  if (!env.REQUEST_HOST || !LOOPBACK.test(env.REQUEST_HOST)) return "実データの検索はローカル（localhost）からだけ使えます。";
  return null;
}

export function liveEnabled(env: LiveEnv, platform: string): boolean {
  if (liveBlockReason(env) !== null) return false;
  if (platform === "threads") return Boolean(env.THREADS_ACCESS_TOKEN);
  if (platform === "x") return Boolean(env.X_BEARER_TOKEN);
  return false;
}

/** Live search. Re-checks every gate itself and fails before any network call. */
export async function liveSearch(platform: "threads" | "x", preset: SnsQueryPreset, env: LiveEnv, fetchImpl: FetchLike): Promise<LiveResult> {
  if (!preset.liveAllowed) return { ok: false, error: "この検索は架空データでのみ使えます。" };
  if (!liveEnabled(env, platform)) return { ok: false, error: liveBlockReason(env) ?? "認証情報が設定されていません。" };
  const token = (platform === "threads" ? env.THREADS_ACCESS_TOKEN : env.X_BEARER_TOKEN) as string;
  const req = platform === "threads" ? buildThreadsRequest(preset, token) : buildXRequest(preset, token);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SNS_LIMITS.timeoutMs);
  try {
    const res = await fetchImpl(req.url, { headers: req.headers, signal: controller.signal, cache: "no-store" });
    if (!res.ok) return { ok: false, error: res.status === 429 ? "回数の上限に達しました。時間をおいてください。" : `検索できませんでした（${res.status}）。` };
    const mapped = platform === "threads" ? mapThreadsResponse(await res.json()) : mapXResponse(await res.json());
    if (!mapped) return { ok: false, error: "応答の形式が想定と違うため、結果を表示しません。" };
    return { ok: true, ...mapped };
  } catch {
    return { ok: false, error: "検索できませんでした（通信エラー）。" };
  } finally {
    clearTimeout(timer);
  }
}
