import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Business Radar SNS search: the server action refuses everyone but the admin
// before anything runs, uses demo data by default, and never touches the
// network, the console or a database unless every live condition holds.

const state = vi.hoisted(() => ({ admin: true, host: "localhost:3000" as string | null }));

vi.mock("@/lib/admin/auth", () => ({
  requireAdmin: vi.fn(async () => {
    if (!state.admin) throw new Error("forbidden");
    return { userId: "u", email: null };
  }),
}));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers(state.host ? { host: state.host } : {})),
}));

import { searchSns } from "@/app/admin/sales/_actions/radar-sns";

const INPUT = { profileId: "second-root", platform: "threads", presetId: "sr-request" };
const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200 }));

beforeEach(() => {
  state.admin = true;
  state.host = "localhost:3000";
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubEnv("RADAR_SNS_LIVE", "");
  vi.stubEnv("THREADS_ACCESS_TOKEN", "");
  vi.stubEnv("X_BEARER_TOKEN", "");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("NODE_ENV", "development");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fetchSpy.mockClear();
});

describe("searchSns server action", () => {
  it("refuses anyone who is not the admin, before searching", async () => {
    state.admin = false;
    await expect(searchSns(INPUT)).rejects.toThrow("forbidden");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("uses demo data by default, with no network and no console output", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    try {
      const res = await searchSns(INPUT);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.mode).toBe("demo");
        expect(res.items.every((i) => i.post.demo)).toBe(true);
      }
      expect(fetchSpy).not.toHaveBeenCalled();
      for (const s of spies) expect(s).not.toHaveBeenCalled();
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  it("a token alone does not enable live search", async () => {
    vi.stubEnv("THREADS_ACCESS_TOKEN", "t");
    const res = await searchSns(INPUT);
    expect(res.ok && res.mode === "demo").toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["production on Vercel", { VERCEL: "1", VERCEL_ENV: "production" }, "localhost:3000"],
    ["a Vercel preview", { VERCEL: "1", VERCEL_ENV: "preview" }, "localhost:3000"],
    ["a production build", { NODE_ENV: "production" }, "localhost:3000"],
    ["a non-local host", {}, "admin.example.jp"],
    ["no host header", {}, null],
  ])("live search is refused on %s, before any network call", async (_label, env, host) => {
    vi.stubEnv("RADAR_SNS_LIVE", "1");
    vi.stubEnv("THREADS_ACCESS_TOKEN", "t");
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    state.host = host;
    const res = await searchSns(INPUT);
    expect(res.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("live search on a local dev server calls only the official endpoint, with the token in a header", async () => {
    vi.stubEnv("RADAR_SNS_LIVE", "1");
    vi.stubEnv("THREADS_ACCESS_TOKEN", "test-token");
    const res = await searchSns(INPUT);
    expect(res.ok && res.mode === "live").toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, { headers: Record<string, string>; cache: string }];
    expect(url.startsWith("https://graph.threads.net/v1.0/keyword_search?")).toBe(true);
    expect(url).not.toContain("test-token");
    expect(init.headers.Authorization).toBe("Bearer test-token");
    expect(init.cache).toBe("no-store");
  });

  it("rejects malformed input", async () => {
    const res = await searchSns({ profileId: "second-root", platform: "threads", presetId: "nope" });
    expect(res.ok).toBe(false);
  });
});
