import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { analyticsRequestAllowed, Q1_ANALYTICS_EXCEPTION, serveAndMeasure } from "@/experiments/pages-cms/q1-check";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ANALYTICS_CSP, ANALYTICS_PRIVACY_NOTE_JA, AnalyticsError, BEACON_SRC, beaconSnippet, checkAnalytics, withBeacon } from "@/experiments/pages-cms/analytics";
import { buildSite } from "@/experiments/pages-cms/build";
import { Q1_TODAY, writeFixture } from "@/experiments/pages-cms/fixtures";
import { AUTO_SITE, BAKERY_SITE, type ShopSite } from "@/experiments/pages-cms/shop-site";
import { autoSiteWithDesign, writeSyntheticDesign } from "./synthetic-design";

// Cloudflare Web Analytics opt-in (owner 2026-11-29: standard, enabled only after the customer's consent). FICTIONAL and
// LOCAL: nothing is loaded from Cloudflare here; the fictional demo refuses it, so "on" uses a test copy marked not fictional.

const temps: string[] = [];
const tmp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "sr-pcms-cfwa-")));
  temps.push(d);
  return d;
};
afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});
const DESIGN_DIR = join(tmp(), "design");
writeSyntheticDesign(DESIGN_DIR);
const AUTO = autoSiteWithDesign(DESIGN_DIR);
const REAL: ShopSite = { ...AUTO, seo: { ...AUTO.seo!, fictional: false } };
const TOKEN = "0123456789abcdef0123456789abcdef";
const build = async (site: ShopSite, analytics?: unknown, fixture = "seo-works", from = AUTO_SITE) => {
  const repo = join(tmp(), "repo");
  await writeFixture(repo, from.fixtures()[fixture]!);
  const outDir = join(tmp(), "dist");
  const r = await buildSite({ repo, outDir, today: Q1_TODAY, site, ...(analytics !== undefined ? { analytics } : {}) });
  return { ...r, outDir };
};
const htmlFiles = (dir: string, rel = ""): string[] =>
  readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? htmlFiles(dir, `${rel}${e.name}/`) : e.name.endsWith(".html") ? [`${rel}${e.name}`] : []));
const codeOf = (f: () => unknown) => {
  try {
    f();
    return "ok";
  } catch (e) {
    return e instanceof AnalyticsError ? `${e.code} ${e.file}` : String(e);
  }
};

describe("Cloudflare Web Analytics: off by default, on only with consent", () => {
  it("absent: no beacon and no script on any page (the export writes no analytics)", async () => {
    const r = await build(AUTO);
    for (const f of htmlFiles(r.outDir)) expect(readFileSync(join(r.outDir, f), "utf8"), f).not.toMatch(/cloudflareinsights|<script(?! type="application\/ld\+json")/);
  });

  it("on with consent: every page (top, work pages, 404) has the documented snippet once, right before </body>", async () => {
    const r = await build(REAL, { cloudflare: { token: TOKEN, consent: true } });
    const snippet = `<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "${TOKEN}"}'></script>`;
    expect(beaconSnippet({ cloudflare: { token: TOKEN } })).toBe(snippet);
    const files = htmlFiles(r.outDir);
    expect(files).toEqual(expect.arrayContaining(["index.html", "404.html"]));
    expect(files.filter((f) => f.startsWith("works/")).length).toBe(4);
    for (const f of files) {
      const html = readFileSync(join(r.outDir, f), "utf8");
      expect(html.split(snippet).length - 1, f).toBe(1);
      expect(html, f).toContain(`${snippet}\n</body>`);
      // the only outside address the pages load is the beacon
      expect([...html.matchAll(/\ssrc="(https?:[^"]+)"/g)].map((m) => m[1]), f).toEqual([BEACON_SRC]);
    }
    expect(r.html).toContain(snippet);
    expect(withBeacon("<p>no body</p>", { cloudflare: { token: TOKEN } })).toBe("<p>no body</p>");
    expect(withBeacon("<body></body>", null)).toBe("<body></body>");
  });

  it("refused: without consent (absent / false / \"true\"), on the fictional demo, on the bakery, a malformed token, unknown keys", async () => {
    for (const consent of [undefined, false, "true"]) expect(codeOf(() => checkAnalytics({ cloudflare: { token: TOKEN, ...(consent !== undefined ? { consent } : {}) } }, REAL)), String(consent)).toBe("ANALYTICS_CONSENT_MISSING analytics.cloudflare.consent");
    expect(codeOf(() => checkAnalytics({ cloudflare: { token: TOKEN, consent: true } }, AUTO))).toBe("ANALYTICS_FICTIONAL_SITE analytics");
    expect(codeOf(() => checkAnalytics({ cloudflare: { token: TOKEN, consent: true } }, BAKERY_SITE))).toBe("ANALYTICS_UNSUPPORTED_SITE analytics");
    for (const token of ["short", `${TOKEN}"}' onload='x`, "with space token", 123, "x".repeat(129)]) expect(codeOf(() => checkAnalytics({ cloudflare: { token, consent: true } }, REAL)), String(token)).toBe("ANALYTICS_INVALID analytics.cloudflare.token");
    expect(codeOf(() => checkAnalytics({ cloudflare: { token: TOKEN, consent: true, spa: false } }, REAL))).toBe("ANALYTICS_INVALID analytics.cloudflare keys");
    expect(codeOf(() => checkAnalytics({ google: {} }, REAL))).toBe("ANALYTICS_INVALID analytics");
    expect(checkAnalytics(undefined, AUTO)).toBeNull();
    // the build refuses before writing anything
    await expect(build(AUTO, { cloudflare: { token: TOKEN, consent: true } })).rejects.toThrow("ANALYTICS_FICTIONAL_SITE");
    await expect(build(REAL, { cloudflare: { token: TOKEN } })).rejects.toThrow("ANALYTICS_CONSENT_MISSING");
  });

  it("Q1: only with analytics on, only the beacon's GET of its script and POST of its data are allowed (answered locally)", () => {
    expect(Q1_ANALYTICS_EXCEPTION).toEqual([
      { method: "GET", url: "https://static.cloudflareinsights.com/beacon.min.js" },
      { method: "POST", url: "https://cloudflareinsights.com/cdn-cgi/rum" },
    ]);
    expect(analyticsRequestAllowed("GET", BEACON_SRC, true)).toBe(true);
    expect(analyticsRequestAllowed("POST", "https://cloudflareinsights.com/cdn-cgi/rum", true)).toBe(true);
    // off: nothing is allowed
    expect(analyticsRequestAllowed("GET", BEACON_SRC, false)).toBe(false);
    expect(analyticsRequestAllowed("POST", "https://cloudflareinsights.com/cdn-cgi/rum", false)).toBe(false);
    // on: anything else stays a finding (other method, path, host, look-alike)
    for (const [method, url] of [
      ["POST", BEACON_SRC],
      ["GET", "https://cloudflareinsights.com/cdn-cgi/rum"],
      ["GET", "https://static.cloudflareinsights.com/other.js"],
      ["POST", "https://cloudflareinsights.com/other"],
      ["GET", "https://static.cloudflareinsights.com.evil.example/beacon.min.js"],
      ["GET", "http://static.cloudflareinsights.com/beacon.min.js"],
      ["GET", "https://example.com/beacon.min.js"],
    ] as const) expect(analyticsRequestAllowed(method, url, true), `${method} ${url}`).toBe(false);
  });

  it("Q1 on a built page with analytics on: no finding (the exception); an outside picture is still found", async () => {
    const r = await build(REAL, { cloudflare: { token: TOKEN, consent: true } });
    const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}) });
    try {
      const out = tmp();
      // a work page (the top page's design pictures are synthetic test bytes here); it carries the beacon too
      const page = htmlFiles(r.outDir).find((f) => f.startsWith("works/"))!;
      expect(readFileSync(join(r.outDir, page), "utf8")).toContain(BEACON_SRC);
      for (const view of ["pc", "sp"] as const) expect(await serveAndMeasure(browser, r.outDir, "cfwa", view, out, [], page, true), view).toEqual([]);
      writeFileSync(join(r.outDir, page), readFileSync(join(r.outDir, page), "utf8").replace("</main>", '<img src="https://example.com/x.png" alt="x" width="1" height="1"></main>'));
      // (with the site's CSP applied the browser blocks it before any request — img-src 'self' — so it is a CSP
      // violation and a broken picture; it never leaves the site)
      expect((await serveAndMeasure(browser, r.outDir, "cfwa", "pc", out, [], page, true)).map((f) => [f.code, f.detail]).sort()).toEqual([
        ["Q1_BROKEN_IMAGE", "https://example.com/x.png"],
        ["Q1_CSP_VIOLATION", "Loading the image 'https://example.com/x.png' violates the following Content Security Policy directive: \"img-src 'self'\". The action has been blocked."],
      ]);
    } finally {
      await browser.close();
    }
  }, 120_000);

  it("the CSP entries are the docs' for a manual embed; the privacy note is Japanese and factual", () => {
    expect(ANALYTICS_CSP).toEqual({ "script-src": ["https://static.cloudflareinsights.com/beacon.min.js"], "connect-src": ["https://cloudflareinsights.com"] });
    expect(ANALYTICS_PRIVACY_NOTE_JA).toContain("Cloudflare Web Analytics");
    for (const fact of ["Cookie", "localStorage", "個人データ", "IP アドレス", "クエリ文字列", "広告ブロック"]) expect(ANALYTICS_PRIVACY_NOTE_JA, fact).toContain(fact);
    expect(ANALYTICS_PRIVACY_NOTE_JA).not.toMatch(/https?:\/\//);
  });
});
