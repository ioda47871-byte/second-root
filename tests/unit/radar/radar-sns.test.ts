import { describe, expect, it } from "vitest";
import { assessPost, cleanDate, cleanText, safePermalink } from "@/lib/radar/sns/classify";
import { DEMO_POSTS, demoSearch } from "@/lib/radar/sns/fixtures";
import { SNS_LIMITS, SNS_PROFILES, type SnsPost } from "@/lib/radar/sns/model";
import { buildThreadsRequest, buildXRequest, liveBlockReason, liveEnabled, liveSearch, mapThreadsResponse, mapXResponse, type FetchLike, type LiveEnv } from "@/lib/radar/sns/providers";
import { memoryUsage, parseSearchInput, runSnsSearch } from "@/lib/radar/sns/search";

const SR = SNS_PROFILES["second-root"];
const BW = SNS_PROFILES.bonitoworks;
const NOW = new Date("2026-12-09T01:00:00Z");
/** A local dev server with live search configured for both platforms. */
const LOCAL: LiveEnv = { RADAR_SNS_LIVE: "1", THREADS_ACCESS_TOKEN: "t", X_BEARER_TOKEN: "t", NODE_ENV: "development", REQUEST_HOST: "localhost:3000" };
const REQ = { profileId: "second-root", platform: "threads", presetId: "sr-request" };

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

let fetchCalls = 0;
const noFetch: FetchLike = async () => {
  fetchCalls++;
  throw new Error("network must not be used");
};
const okFetch = (data: unknown): FetchLike => async () => ({ ok: true, status: 200, json: async () => data });

const BIZ_REQUEST = "名古屋市のカフェです。ホームページを作りたいので、制作をお願いできる方を探しています。";

describe("SNS demand assessment", () => {
  it("an explicit request from a business in the region is a candidate to be checked", () => {
    const a = assessPost(post({ text: BIZ_REQUEST, authorName: "カフェ（架空）" }), SR);
    expect(a.demand).toBe("explicit_request");
    expect(a.author).toBe("business");
    expect(a.candidate).toBe(true);
    expect(a.inferences.join()).toContain("原典で確認が必要");
  });

  it("ordinary words containing kinship kanji do not mark a business as an individual", () => {
    const a = assessPost(post({ text: `${BIZ_REQUEST}お電話でも大丈夫です。`, authorName: "カフェ（架空）" }), SR);
    expect(a.author).toBe("business");
    expect(a.candidate).toBe(true);
  });

  const cases: [string, string, string | null, string][] = [
    ["individual", "私の趣味ブログ用にホームページ作りたいんだけど、作ってくれる人いませんか？名古屋です。", null, "individual"],
    ["unknown author", "名古屋でホームページを作りたいので、制作をお願いできる方を探しています。", null, "unknown_author"],
    ["third party", "名古屋の友人のカフェがホームページを作りたいので、作ってくれる方を探しているそうです。", null, "third_party"],
    ["closed recruitment", "【募集終了】Web制作の協力会社の募集は締め切りました。名古屋市。", "株式会社サンプル", "closed_or_negative"],
    ["no sales wanted", `${BIZ_REQUEST}営業お断りです。`, "カフェ", "closed_or_negative"],
    ["job ad", "【スタッフ募集】Webサイト制作のアルバイトを募集しています。名古屋市。協力会社も募集中。", "株式会社サンプル", "job_ad"],
    ["quoted", `RT @demo: ${BIZ_REQUEST}`, null, "quoted"],
    ["other region", "福岡市のサロンです。ホームページのリニューアルを相談できる方を探しています。", "サロン", "region"],
    ["two regions", "大阪と名古屋に店舗があるサロンです。ホームページのリニューアルを相談できる制作会社を探しています。", "サロン", "region"],
    ["competitor", "ホームページ制作承ります！格安HP 3万円〜。名古屋対応。", "制作室", "competitor"],
    ["potential only", "名古屋市北区にグランドオープンします！ご予約はDMから。", "ベーカリー", "potential_only"],
    ["no demand", "今日はいい天気ですね。名古屋の店舗より。", "ネイル", "not_demand"],
  ];
  for (const [label, text, author, reason] of cases) {
    it(`excludes: ${label}`, () => {
      const a = assessPost(post({ text, authorName: author }), SR);
      expect(a.candidate).toBe(false);
      expect(a.excluded).toBe(reason);
      expect(a.score).toBe(0);
    });
  }

  it("an unsafe link excludes the post", () => {
    const a = assessPost(post({ permalink: "javascript:alert(1)", text: BIZ_REQUEST, authorName: "カフェ" }), SR);
    expect(a.excluded).toBe("unsafe_url");
  });

  it("partner recruitment is recognised per profile", () => {
    const a = assessPost(post({ text: "【協力会社募集】Webサイト制作・コーディングの外注パートナーを募集しています。愛知県内。", authorName: "株式会社サンプル（架空）" }), SR);
    expect(a.demand).toBe("partner_recruit");
    expect(a.candidate).toBe(true);
    const b = assessPost(post({ platform: "x", permalink: "https://x.com/i/web/status/1", text: "施工協力業者を募集しています。カーラッピング・フィルム施工ができる愛知県の事業者様。", authorName: "株式会社（架空）" }), BW);
    expect(b.demand).toBe("partner_recruit");
    expect(b.candidate).toBe(true);
  });
});

describe("text, date and URL safety", () => {
  it("accepts only https links on the platform's own host and strips query", () => {
    expect(safePermalink("threads", "https://www.threads.com/@a/post/1?token=x#f")).toBe("https://www.threads.com/@a/post/1");
    expect(safePermalink("threads", "https://evil.example/@a")).toBe(null);
    expect(safePermalink("x", "http://x.com/i/web/status/1")).toBe(null);
    expect(safePermalink("x", "https://user:pw@x.com/i")).toBe(null);
    expect(safePermalink("instagram", "https://www.threads.com/@a/post/1")).toBe(null);
  });

  it("removes control characters, masks emails and phone numbers, marks truncation", () => {
    const zw = String.fromCharCode(0x200b);
    const bell = String.fromCharCode(7);
    expect(cleanText(`a${zw}b${bell}c\nd`)).toBe("a b c\nd");
    const masked = cleanText("連絡は demo@example.com か 0586-00-0000、または 090 1234 5678 へ");
    expect(masked).not.toContain("demo@example.com");
    expect(masked).not.toContain("0586-00-0000");
    expect(masked).not.toContain("1234 5678");
    expect(masked).toContain("［メール］");
    expect(masked).toContain("［電話番号］");
    const long = cleanText("x".repeat(2000));
    expect(long.startsWith("x".repeat(SNS_LIMITS.textMax))).toBe(true);
    expect(long.endsWith("（以下省略）")).toBe(true);
    expect(cleanText(42)).toBe("");
  });

  it("validates dates", () => {
    expect(cleanDate("2026-12-08T00:00:00Z")).toBe("2026-12-08T00:00:00.000Z");
    expect(cleanDate("not a date")).toBe(null);
    expect(cleanDate(123)).toBe(null);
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

  it("X request uses recent search, 10 results, no user expansion, no quotes", () => {
    const r = buildXRequest(preset, "TOKEN");
    expect(r.url.startsWith("https://api.x.com/2/tweets/search/recent?")).toBe(true);
    expect(r.url).toContain("max_results=10");
    expect(r.url).not.toContain("expansions");
    expect(decodeURIComponent(r.url)).toContain("-is:quote");
    expect(r.url).not.toContain("TOKEN");
  });

  it("maps responses, counts skipped items, and tells malformed from empty", () => {
    const t = mapThreadsResponse({ data: [{ id: "1", text: "hi", timestamp: "bad", permalink: "https://www.threads.com/@a/post/1", username: "a" }, { id: "2", permalink: "https://bad.example/" }, "junk"] });
    expect(t?.posts).toHaveLength(1);
    expect(t?.received).toBe(3);
    expect(t?.skipped).toBe(2);
    expect(t?.posts[0].postedAt).toBe(null);
    expect(mapThreadsResponse({ data: [] })?.posts).toHaveLength(0);
    expect(mapThreadsResponse({ error: { message: "x" } })).toBe(null);
    expect(mapThreadsResponse({ nope: 1 })).toBe(null);
    const x = mapXResponse({ data: [{ id: "123", text: "hi", created_at: "2026-12-08T00:00:00Z" }, { id: "abc" }] });
    expect(x?.posts).toHaveLength(1);
    expect(x?.posts[0].permalink).toBe("https://x.com/i/web/status/123");
    expect(x?.posts[0].authorName).toBe(null);
    expect(mapXResponse({ meta: { result_count: 0 } })?.posts).toHaveLength(0);
    expect(mapXResponse({ errors: [{}] })).toBe(null);
    expect(mapXResponse(null)).toBe(null);
  });
});

describe("live gates (local dev server only)", () => {
  it("needs the switch, a token, a non-production local server and a loopback host", () => {
    expect(liveEnabled(LOCAL, "threads")).toBe(true);
    expect(liveEnabled({ ...LOCAL, RADAR_SNS_LIVE: undefined }, "threads")).toBe(false);
    expect(liveEnabled({ ...LOCAL, THREADS_ACCESS_TOKEN: undefined }, "threads")).toBe(false);
    expect(liveEnabled({ ...LOCAL, VERCEL_ENV: "production" }, "threads")).toBe(false);
    expect(liveEnabled({ ...LOCAL, VERCEL_ENV: "preview" }, "threads")).toBe(false);
    expect(liveEnabled({ ...LOCAL, VERCEL: "1" }, "threads")).toBe(false);
    expect(liveEnabled({ ...LOCAL, NODE_ENV: "production" }, "threads")).toBe(false);
    expect(liveEnabled({ ...LOCAL, REQUEST_HOST: "second-root.example.jp" }, "threads")).toBe(false);
    expect(liveEnabled({ ...LOCAL, REQUEST_HOST: undefined }, "threads")).toBe(false);
    expect(liveEnabled({ ...LOCAL, REQUEST_HOST: "127.0.0.1:3000" }, "threads")).toBe(true);
    expect(liveEnabled(LOCAL, "instagram")).toBe(false);
    expect(liveBlockReason({ ...LOCAL, VERCEL_ENV: "preview" })).toContain("ローカル");
  });

  it("liveSearch itself refuses before any network call", async () => {
    fetchCalls = 0;
    const demoOnly = SR.presets.find((p) => p.id === "sr-open")!;
    expect((await liveSearch("threads", demoOnly, LOCAL, noFetch)).ok).toBe(false);
    expect((await liveSearch("threads", SR.presets[0], { ...LOCAL, VERCEL: "1" }, noFetch)).ok).toBe(false);
    expect(fetchCalls).toBe(0);
  });
});

describe("runSnsSearch", () => {
  it("rejects bad input and presets not allowed on the platform", () => {
    expect(parseSearchInput(null)).toBe(null);
    expect(parseSearchInput({ profileId: "other", platform: "threads", presetId: "sr-request" })).toBe(null);
    expect(parseSearchInput({ profileId: "second-root", platform: "instagram", presetId: "sr-request" })).toBe(null);
    expect(parseSearchInput(REQ)).toEqual(REQ);
  });

  it("demo mode returns fictional data, candidates first, without network", async () => {
    fetchCalls = 0;
    const res = await runSnsSearch(REQ, { env: {}, fetchImpl: noFetch, usage: memoryUsage(), now: NOW });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.mode).toBe("demo");
    expect(res.query).toEqual(REQ);
    expect(res.items.every((i) => i.post.demo)).toBe(true);
    expect(res.summary.candidates).toBeGreaterThan(0);
    expect(res.items[0].assessment.candidate).toBe(true);
    const flags = res.items.map((i) => i.assessment.candidate);
    expect(flags.indexOf(false) === -1 || flags.indexOf(false) > flags.lastIndexOf(true)).toBe(true);
    expect(fetchCalls).toBe(0);
  });

  it("live mode refuses client profiles and potential-demand searches before any call", async () => {
    fetchCalls = 0;
    const deps = { env: LOCAL, fetchImpl: noFetch, usage: memoryUsage(), now: NOW };
    expect((await runSnsSearch({ profileId: "bonitoworks", platform: "x", presetId: "bw-partner" }, deps)).ok).toBe(false);
    expect((await runSnsSearch({ profileId: "second-root", platform: "threads", presetId: "sr-open" }, deps)).ok).toBe(false);
    expect((await runSnsSearch({ profileId: "second-root", platform: "instagram", presetId: "sr-open" }, deps)).ok).toBe(false);
    expect(fetchCalls).toBe(0);
    expect(deps.usage.used(NOW.toISOString().slice(0, 10))).toBe(0);
  });

  it("live mode never falls back to demo data", async () => {
    const res = await runSnsSearch({ profileId: "second-root", platform: "x", presetId: "sr-request" }, { env: { ...LOCAL, X_BEARER_TOKEN: undefined }, fetchImpl: noFetch, usage: memoryUsage(), now: NOW });
    expect(res.ok).toBe(false);
    const hosted = await runSnsSearch(REQ, { env: { ...LOCAL, VERCEL_ENV: "preview" }, fetchImpl: noFetch, usage: memoryUsage(), now: NOW });
    expect(hosted.ok).toBe(false);
  });

  it("live mode sends only candidates to the browser, with anonymous counts for the rest", async () => {
    const data = {
      data: [
        { id: "1", text: BIZ_REQUEST, permalink: "https://www.threads.com/@a/post/1", username: "cafe_shop" },
        { id: "2", text: "私の趣味ブログ用にホームページ作りたいんだけど、作ってくれる人いませんか？名古屋です。", permalink: "https://www.threads.com/@b/post/2", username: "someone" },
        { id: "3", text: "名古屋でホームページを作りたいので、制作をお願いできる方を探しています。", permalink: "https://www.threads.com/@c/post/3", username: "c" },
        { id: "4", permalink: "https://bad.example/" },
      ],
    };
    const res = await runSnsSearch(REQ, { env: LOCAL, fetchImpl: okFetch(data), usage: memoryUsage(), now: NOW });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.mode).toBe("live");
    expect(res.items).toHaveLength(1);
    expect(res.items[0].post.id).toBe("1");
    expect(res.summary).toEqual({ received: 4, skipped: 1, shown: 1, candidates: 1, excluded: { individual: 1, unknown_author: 1 } });
    const sent = JSON.stringify(res);
    expect(sent).not.toContain("someone");
    expect(sent).not.toContain("趣味ブログ");
  });

  it("a malformed live response is an error, not an empty result", async () => {
    const res = await runSnsSearch(REQ, { env: LOCAL, fetchImpl: okFetch({ error: { message: "bad" } }), usage: memoryUsage(), now: NOW });
    expect(res.ok).toBe(false);
  });

  it("enforces the daily limit, counting failed calls too", async () => {
    let calls = 0;
    const flaky: FetchLike = async () => {
      calls++;
      return { ok: false, status: 500, json: async () => ({}) };
    };
    const deps = { env: LOCAL, fetchImpl: flaky, usage: memoryUsage(), now: NOW };
    for (let i = 0; i < SNS_LIMITS.dailyRuns; i++) await runSnsSearch(REQ, deps);
    const over = await runSnsSearch(REQ, deps);
    expect(over.ok).toBe(false);
    expect(calls).toBe(SNS_LIMITS.dailyRuns);
  });

  it("runs one live search at a time and refuses concurrent ones", async () => {
    let calls = 0;
    const slow: FetchLike = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      return { ok: true, status: 200, json: async () => ({ data: [] }) };
    };
    const deps = { env: LOCAL, fetchImpl: slow, usage: memoryUsage(), now: NOW };
    const all = await Promise.all(Array.from({ length: 5 }, () => runSnsSearch(REQ, deps)));
    expect(calls).toBe(1);
    expect(all.filter((r) => r.ok).length).toBe(1);
    expect((await runSnsSearch(REQ, deps)).ok).toBe(true);
  });

  it("live errors return a message without the response body", async () => {
    const fake: FetchLike = async () => ({ ok: false, status: 401, json: async () => ({ secret: "do-not-show" }) });
    const res = await runSnsSearch({ profileId: "second-root", platform: "x", presetId: "sr-request" }, { env: LOCAL, fetchImpl: fake, usage: memoryUsage(), now: NOW });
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

  it("contacts in demo text are masked when displayed", () => {
    const shown = demoSearch("threads", "sr-request", 10).map((p) => p.text).join("\n");
    expect(shown).not.toContain("demo@example.com");
    expect(shown).not.toContain("0586-00-0000");
  });

  it("each profile has at least one candidate in demo data", () => {
    const run = (profileId: "second-root" | "bonitoworks") =>
      SNS_PROFILES[profileId].presets.flatMap((pr) => pr.platforms.flatMap((pl) => demoSearch(pl, pr.id, 10))).map((p) => assessPost(p, SNS_PROFILES[profileId]));
    expect(run("second-root").filter((a) => a.candidate).length).toBeGreaterThan(2);
    expect(run("bonitoworks").filter((a) => a.candidate).length).toBeGreaterThan(0);
  });
});
