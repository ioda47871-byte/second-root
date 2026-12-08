import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Business Radar SNS search: the server action refuses everyone but the admin
// before anything runs, uses demo data by default, and never touches the
// network, the console or a database.

const state = vi.hoisted(() => ({ admin: true }));

vi.mock("@/lib/admin/auth", () => ({
  requireAdmin: vi.fn(async () => {
    if (!state.admin) throw new Error("forbidden");
    return { userId: "u", email: null };
  }),
}));

import { searchSns } from "@/app/admin/sales/_actions/radar-sns";

const INPUT = { profileId: "second-root", platform: "threads", presetId: "sr-request" };
const fetchSpy = vi.fn(async () => {
  throw new Error("network must not be used");
});

beforeEach(() => {
  state.admin = true;
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubEnv("RADAR_SNS_LIVE", "");
  vi.stubEnv("THREADS_ACCESS_TOKEN", "");
  vi.stubEnv("X_BEARER_TOKEN", "");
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

  it("live search is refused in production", async () => {
    vi.stubEnv("RADAR_SNS_LIVE", "1");
    vi.stubEnv("THREADS_ACCESS_TOKEN", "t");
    vi.stubEnv("VERCEL_ENV", "production");
    const res = await searchSns(INPUT);
    expect(res.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects malformed input", async () => {
    const res = await searchSns({ profileId: "second-root", platform: "threads", presetId: "nope" });
    expect(res.ok).toBe(false);
  });
});
