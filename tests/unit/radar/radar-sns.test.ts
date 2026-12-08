import { describe, expect, it } from "vitest";
import { assessPost, cleanText, safePermalink } from "@/lib/radar/sns/classify";
import { DEMO_POSTS, demoSearch } from "@/lib/radar/sns/fixtures";
import { SNS_LIMITS, SNS_PROFILES, type SnsPost } from "@/lib/radar/sns/model";
import { buildThreadsRequest, buildXRequest, liveEnabled, mapThreadsResponse, mapXResponse, type FetchLike } from "@/lib/radar/sns/providers";
import { memoryUsage, parseSearchInput, runSnsSearch } from "@/lib/radar/sns/search";

const SR = SNS_PROFILES["second-root"];
const BW = SNS_PROFILES.bonitoworks;
const NOW = new Date("2026-12-09T01:00:00Z");

const post = (over: Partial<SnsPost>): SnsPost => ({
  platform: "threads",
  id: "T1",
  permalink: "https://www.threads.com/@demo/post/T1",
  text: "",
  postedAt: null,
  authorName: null,
  demo: true,
  ...over,
});

const noFetch: FetchLike = async () => {
  throw new Error("network must not be used");
};

describe("SNS demand assessment", () => {
  it("explicit request from a business in the region is a candidate", () => {
    const a = assessPost(post({ text: "名古屋市のカフェです。ホームページを作りたいので、制作をお願いできる方を探しています。", authorName: "カフェ（架空）" }), SR);
    expect(a.demand).toBe("explicit_request");
    expect(a.author).toBe("business");
    expect(a.regionMatch).toBe(true);
    expect(a.candidate).toBe(true);
    expect(a.excluded).toBe(null);
    expect(a.facts.join()).toContain("依頼・相談");
  });

  it("ordinary words containing kinship kanji do not mark a business as an individual", () => {
    const a = assessPost(post({ text: "名古屋市のカフェです。ホームページを作りたいので、制作をお願いできる方を探しています。お電話でも大丈夫です。", authorName: "カフェ（架空）" }), SR);
    expect(a.author).toBe("business");
    expect(a.candidate).toBe(true);
  });

  it("individual posts are never candidates", () => {
    const a = assessPost(post({ text: "私の趣味ブログ用にホームページ作りたいんだけど、作ってくれる人いませんか？名古屋です。" }), SR);
    expect(a.author).toBe("individual");
    expect(a.candidate).toBe(false);
    expect(a.excluded).toBe("individual");
  });

  it("vendors advertising their own service are excluded as competitors", () => {
    const a = assessPost(post({ text: "ホームページ制作承ります！格安HP 3万円〜。名古屋対応。", authorName: "制作室" }), SR);
    expect(a.excluded).toBe("competitor");
    expect(a.candidate).toBe(false);
  });

  it("out-of-region requests are excluded", () => {
    const a = assessPost(post({ text: "福岡市のサロンです。ホームページのリニューアルを相談できる方を探しています。" }), SR);
    expect(a.demand).toBe("explicit_request");
    expect(a.excluded).toBe("region");
  });

  it("launch announcements are labelled as inference, not as a request", () => {
    const a = assessPost(post({ text: "名古屋市北区にグランドオープンします！ご予約はDMから。", authorName: "ベーカリー（架空）" }), SR);
    expect(a.demand).toBe("launch_signal");
    expect(a.inferences.join()).toContain("推定");
    expect(a.candidate).toBe(true);
  });

  it("unknown author is held back, not a candidate", () => {
    const a = assessPost(post({ text: "名古屋でホームページを作りたいので、制作をお願いできる方を探しています。" }), SR);
    expect(a.author).toBe("unknown");
    expect(a.candidate).toBe(false);
  });

  it("partner recruitment is recognised per profile", () => {
    const a = assessPost(post({ text: "【協力会社募集】Webサイト制作・コーディングの外注パートナーを募集しています。愛知県内。", authorName: "株式会社サンプル（架空）" }), SR);
    expect(a.demand).toBe("partner_recruit");
    expect(a.candidate).toBe(true);
    const b = assessPost(post({ platform: "x", permalink: "https://x.com/i/web/status/1", text: "施工協力業者を募集しています。カーラッピング・フィルム施工ができる愛知県の事業者様。", authorName: "株式会社（架空）" }), BW);
    expect(b.demand).toBe("partner_recruit");
    expect(b.candidate).toBe(true);
  });

  it("an unsafe link excludes the post", () => {
    const a = assessPost(post({ permalink: "javascript:alert(1)", text: "名古屋のカフェです。ホームページを作りたいので制作をお願いできる方を探しています。", authorName: "カフェ" }), SR);
    expect(a.excluded).toBe("unsafe_url");
    expect(a.candidate).toBe(false);
  });
});

describe("URL and text safety", () => {
  it("accepts only https links on the platform's own host and strips query", () => {
    expect(safePermalink("threads", "https://www.threads.com/@a/post/1?token=x#f")).toBe("https://www.threads.com/@a/post/1");
    expect(safePermalink("threads", "https://evil.example/@a")).toBe(null);
    expect(safePermalink("x", "http://x.com/i/web/status/1")).toBe(null);
    expect(safePermalink("x", "https://user:pw@x.com/i")).toBe(null);
    expect(safePermalink("instagram", "https://www.threads.com/@a/post/1")).toBe(null);
  });

  it("removes control and format characters and caps length", () => {
    const zw = String.fromCharCode(0x200b);
    const bell = String.fromCharCode(7);
    expect(cleanText(`a${zw}b${bell}c\nd`)).toBe("a b c\nd");
    expect(cleanText("x".repeat(2000)).length).toBe(SNS_LIMITS.textMax);
    expect(cleanText(42)).toBe("");
  });
});

describe("official API requests and mapping (no network)", () => {
  const preset = SR.presets[0];
  it("Threads request uses keyword_search with the token in a header", () => {
    const r = buildThreadsRequest(preset, "TOKEN");
    expect(r.url.startsWith("https://graph.threads.net/v1.0/keyword_search?")).toBe(true);
    expect(r.url).toContain("search_type=RECENT");
    expect(r.url).not.toContain("TOKEN");
    expect(r.headers.Authorization).toBe("Bearer TOKEN");
  });

  it("X request uses recent search, 10 results, no user expansion", () => {
    const r = buildXRequest(preset, "TOKEN");
    expect(r.url.startsWith("https://api.x.com/2/tweets/search/recent?")).toBe(true);
    expect(r.url).toContain("max_results=10");
    expect(r.url).not.toContain("expansions");
    expect(r.url).not.toContain("TOKEN");
  });

  it("maps Threads and X responses defensively", () => {
    const t = mapThreadsResponse({ data: [{ id: "1", text: "hi", permalink: "https://www.threads.com/@a/post/1", username: "a" }, { id: "2", permalink: "https://bad.example/" }, "junk"] });
    expect(t).toHaveLength(1);
    expect(t[0].demo).toBe(false);
    const x = mapXResponse({ data: [{ id: "123", text: "hi", created_at: "2026-12-08T00:00:00Z" }, { id: "abc" }] });
    expect(x).toHaveLength(1);
    expect(x[0].permalink).toBe("https://x.com/i/web/status/123");
    expect(x[0].authorName).toBe(null);
    expect(mapXResponse(null)).toHaveLength(0);
  });

  it("live search needs the switch and a token; Instagram is never live", () => {
    expect(liveEnabled({}, "threads")).toBe(false);
    expect(liveEnabled({ RADAR_SNS_LIVE: "1" }, "threads")).toBe(false);
    expect(liveEnabled({ RADAR_SNS_LIVE: "1", THREADS_ACCESS_TOKEN: "t" }, "threads")).toBe(true);
    expect(liveEnabled({ RADAR_SNS_LIVE: "1", X_BEARER_TOKEN: "t" }, "instagram")).toBe(false);
  });
});

describe("runSnsSearch", () => {
  it("rejects bad input and presets not allowed on the platform", () => {
    expect(parseSearchInput(null)).toBe(null);
    expect(parseSearchInput({ profileId: "other", platform: "threads", presetId: "sr-request" })).toBe(null);
    expect(parseSearchInput({ profileId: "second-root", platform: "instagram", presetId: "sr-request" })).toBe(null);
    expect(parseSearchInput({ profileId: "second-root", platform: "threads", presetId: "sr-request" })).toEqual({ profileId: "second-root", platform: "threads", presetId: "sr-request" });
  });

  it("demo mode returns fictional data, candidates first, without network", async () => {
    const res = await runSnsSearch({ profileId: "second-root", platform: "threads", presetId: "sr-request" }, { env: {}, fetchImpl: noFetch, usage: memoryUsage(), now: NOW });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.mode).toBe("demo");
    expect(res.items.every((i) => i.post.demo)).toBe(true);
    expect(res.summary.total).toBe(res.items.length);
    expect(res.summary.candidates).toBeGreaterThan(0);
    expect(res.items[0].assessment.candidate).toBe(true);
    const lastCandidate = res.items.map((i) => i.assessment.candidate).lastIndexOf(true);
    const firstOther = res.items.map((i) => i.assessment.candidate).indexOf(false);
    expect(firstOther === -1 || firstOther > lastCandidate).toBe(true);
  });

  it("live mode never falls back to demo data", async () => {
    const res = await runSnsSearch({ profileId: "second-root", platform: "instagram", presetId: "sr-open" }, { env: { RADAR_SNS_LIVE: "1", THREADS_ACCESS_TOKEN: "t" }, fetchImpl: noFetch, usage: memoryUsage(), now: NOW });
    expect(res.ok).toBe(false);
    const res2 = await runSnsSearch({ profileId: "second-root", platform: "x", presetId: "sr-request" }, { env: { RADAR_SNS_LIVE: "1" }, fetchImpl: noFetch, usage: memoryUsage(), now: NOW });
    expect(res2.ok).toBe(false);
  });

  it("live mode enforces the daily limit and maps the response", async () => {
    let calls = 0;
    const fake: FetchLike = async (url, init) => {
      calls++;
      expect(init.headers.Authorization).toBe("Bearer t");
      expect(url).not.toContain("t&");
      return { ok: true, status: 200, json: async () => ({ data: [{ id: "9", text: "名古屋の整体院です。ホームページを作成してくれる業者を探しています。ご予約制。", permalink: "https://www.threads.com/@a/post/9", username: "seitai" }] }) };
    };
    const usage = memoryUsage();
    const deps = { env: { RADAR_SNS_LIVE: "1", THREADS_ACCESS_TOKEN: "t" }, fetchImpl: fake, usage, now: NOW };
    const first = await runSnsSearch({ profileId: "second-root", platform: "threads", presetId: "sr-request" }, deps);
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.mode).toBe("live");
      expect(first.items[0].post.demo).toBe(false);
    }
    for (let i = 1; i < SNS_LIMITS.dailyRuns; i++) await runSnsSearch({ profileId: "second-root", platform: "threads", presetId: "sr-request" }, deps);
    const over = await runSnsSearch({ profileId: "second-root", platform: "threads", presetId: "sr-request" }, deps);
    expect(over.ok).toBe(false);
    expect(calls).toBe(SNS_LIMITS.dailyRuns);
  });

  it("concurrent searches cannot pass the daily limit together", async () => {
    let calls = 0;
    const fake: FetchLike = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      return { ok: true, status: 200, json: async () => ({ data: [] }) };
    };
    const deps = { env: { RADAR_SNS_LIVE: "1", X_BEARER_TOKEN: "t" }, fetchImpl: fake, usage: memoryUsage(), now: NOW };
    const all = await Promise.all(Array.from({ length: SNS_LIMITS.dailyRuns + 5 }, () => runSnsSearch({ profileId: "second-root", platform: "x", presetId: "sr-request" }, deps)));
    expect(calls).toBe(SNS_LIMITS.dailyRuns);
    expect(all.filter((r) => !r.ok).length).toBe(5);
  });

  it("live search is refused in production even with tokens", async () => {
    const res = await runSnsSearch({ profileId: "second-root", platform: "threads", presetId: "sr-request" }, { env: { RADAR_SNS_LIVE: "1", VERCEL_ENV: "production", THREADS_ACCESS_TOKEN: "t" }, fetchImpl: noFetch, usage: memoryUsage(), now: NOW });
    expect(res.ok).toBe(false);
    expect(liveEnabled({ RADAR_SNS_LIVE: "1", VERCEL_ENV: "production", THREADS_ACCESS_TOKEN: "t" }, "threads")).toBe(false);
    const preview = await runSnsSearch({ profileId: "second-root", platform: "threads", presetId: "sr-request" }, { env: { VERCEL_ENV: "production" }, fetchImpl: noFetch, usage: memoryUsage(), now: NOW });
    expect(preview.ok && preview.mode === "demo").toBe(true);
  });

  it("live errors return a message without the response body", async () => {
    const fake: FetchLike = async () => ({ ok: false, status: 401, json: async () => ({ secret: "do-not-show" }) });
    const res = await runSnsSearch({ profileId: "second-root", platform: "x", presetId: "sr-request" }, { env: { RADAR_SNS_LIVE: "1", X_BEARER_TOKEN: "t" }, fetchImpl: fake, usage: memoryUsage(), now: NOW });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).not.toContain("do-not-show");
  });
});

describe("demo fixtures", () => {
  it("are all clearly fictional", () => {
    for (const p of DEMO_POSTS) {
      expect(p.id.startsWith("DEMO-")).toBe(true);
      expect(p.authorName ?? "").toContain("架空");
    }
  });

  it("demoSearch respects the limit and platform", () => {
    expect(demoSearch("threads", "sr-request", 2)).toHaveLength(2);
    expect(demoSearch("x", "sr-request", 10).every((p) => p.platform === "x")).toBe(true);
  });

  it("each profile has at least one candidate in demo data", () => {
    const run = (profileId: "second-root" | "bonitoworks") =>
      SNS_PROFILES[profileId].presets.flatMap((pr) => pr.platforms.flatMap((pl) => demoSearch(pl, pr.id, 10))).map((p) => assessPost(p, SNS_PROFILES[profileId]));
    expect(run("second-root").filter((a) => a.candidate).length).toBeGreaterThan(2);
    expect(run("bonitoworks").filter((a) => a.candidate).length).toBeGreaterThan(0);
  });
});
