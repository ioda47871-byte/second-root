import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSite } from "@/experiments/pages-cms/build";
import { ADMIN_HEADER_CSP, MAPS_EMBED_CSP, shopCsp } from "@/experiments/pages-cms/csp";
import { Q1_TODAY, writeFixture } from "@/experiments/pages-cms/fixtures";
import { seoPagesToMeasure, serveAndMeasure } from "@/experiments/pages-cms/q1-check";
import { checkDist, cspProblems, headersFor, parseHeaders, type SeoCheckInput } from "@/experiments/pages-cms/seo-check";
import { headersFile } from "@/experiments/pages-cms/seo";
import { AUTO_SITE, type ShopSite } from "@/experiments/pages-cms/shop-site";
import { sveltiaAdminHtml, sveltiaYaml } from "@/experiments/pages-cms/sveltia-config";
import { cmsSchema } from "@/experiments/pages-cms/pages-config";
import { autoSiteWithDesign, writeSyntheticDesign } from "./synthetic-design";

// Owner 2026-11-29: a Content-Security-Policy for the shop pages, via the generated Cloudflare Pages _headers, allowing
// only what the site's features need; /admin/ keeps its own <meta> policy. FICTIONAL and LOCAL: no request leaves the
// machine (the admin page's unpkg request is aborted by the test after the CSP has allowed it).

const temps: string[] = [];
const tmp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "sr-pcms-csp-")));
  temps.push(d);
  return d;
};
let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}) });
});
afterAll(async () => {
  await browser?.close();
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});
const DESIGN_DIR = join(tmp(), "design");
writeSyntheticDesign(DESIGN_DIR);
const AUTO = autoSiteWithDesign(DESIGN_DIR);
const REAL: ShopSite = { ...AUTO, seo: { ...AUTO.seo!, fictional: false } };
const BASE = "default-src 'none'; script-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'";
const WITH_ANALYTICS = "default-src 'none'; script-src https://static.cloudflareinsights.com/beacon.min.js; style-src 'self'; img-src 'self'; font-src 'self'; connect-src https://cloudflareinsights.com; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'";
const build = async (site: ShopSite, extra: Partial<Parameters<typeof buildSite>[0]> = {}, fixture = "seo-works") => {
  const repo = join(tmp(), "repo");
  await writeFixture(repo, AUTO_SITE.fixtures()[fixture]!);
  const outDir = join(tmp(), "dist");
  return { ...(await buildSite({ repo, outDir, today: Q1_TODAY, site, ...extra })), outDir };
};

describe("the shop pages' CSP: exactly what the site's features need", () => {
  it("base policy; with Web Analytics on, only the beacon script and its POST host; no 'unsafe-inline' anywhere", () => {
    expect(shopCsp({ analytics: false })).toBe(BASE);
    expect(shopCsp({ analytics: true })).toBe(WITH_ANALYTICS);
    for (const c of [BASE, WITH_ANALYTICS]) expect(c).not.toMatch(/unsafe-|\*|frame-src|maps/);
    // maps: not allowed (no site embeds one); the documented addition is the embed path only
    expect(MAPS_EMBED_CSP).toEqual({ "frame-src": ["https://www.google.com/maps/embed/"] });
  });

  it("_headers for every combination: the CSP on every shop path, detached on /admin/ (frame-ancestors only), X-Robots-Tag kept", () => {
    for (const indexing of ["off", "on"] as const) {
      for (const analytics of [false, true]) {
        const rules = parseHeaders(headersFile(indexing === "on" ? { indexing, siteUrl: "https://shop.example" } : { indexing }, shopCsp({ analytics })));
        const label = `${indexing}/${analytics}`;
        for (const path of ["/", "/works/abc/", "/404.html", "/style.css", "/media/a.png", "/design/b.jpg", "/robots.txt"]) expect(headersFor(rules, path)["content-security-policy"], `${label} ${path}`).toBe(analytics ? WITH_ANALYTICS : BASE);
        // review #417 H: the same whether `*` matches nothing (as we read it) or only something (the other reading)
        for (const splatMatchesEmpty of [true, false])
          for (const path of ["/admin/", "/admin/index.html", "/admin/config.yml"]) {
            const h = headersFor(rules, path, { splatMatchesEmpty });
            expect(h["content-security-policy"], `${label} ${path} ${splatMatchesEmpty}`).toBe(ADMIN_HEADER_CSP);
            expect(h["x-robots-tag"], `${label} ${path} ${splatMatchesEmpty}`).toBe("noindex, nofollow");
          }
        const robots = (p: string) => headersFor(rules, p)["x-robots-tag"];
        if (indexing === "off") for (const p of ["/", "/works/abc/", "/design/b.jpg", "/admin/"]) expect(robots(p), `${label} ${p}`).toBe("noindex, nofollow");
        else {
          expect(robots("/"), label).toBeUndefined();
          expect(robots("/admin/"), label).toBe("noindex, nofollow");
          expect(robots("/design/b.jpg"), label).toBe("noindex");
        }
      }
    }
  });

  it("the build writes the policy for its features; the work pages carry no style=\"\" (ratio classes in style.css)", async () => {
    const off = await build(AUTO);
    expect(headersFor(parseHeaders(readFileSync(join(off.outDir, "_headers"), "utf8")), "/")["content-security-policy"]).toBe(BASE);
    const on = await build(REAL, { analytics: { cloudflare: { token: "0123456789abcdef0123456789abcdef", consent: true } } });
    expect(headersFor(parseHeaders(readFileSync(join(on.outDir, "_headers"), "utf8")), "/")["content-security-policy"]).toBe(WITH_ANALYTICS);
    const html = (dir: string, rel = ""): string[] => readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? html(dir, `${rel}${e.name}/`) : e.name.endsWith(".html") ? [readFileSync(join(dir, rel, e.name), "utf8")] : []));
    for (const page of html(off.outDir)) {
      expect(page).not.toMatch(/\sstyle="|<style[\s>]|<iframe/);
      for (const m of page.matchAll(/<script\b([^>]*)>/g)) expect(m[1]).toMatch(/type="application\/ld\+json"|\ssrc="/);
    }
  });
});

describe("the checker validates the CSP", () => {
  const checked = async (mode: "off" | "on", change: (dist: string) => void, beaconSite = false) => {
    const b = beaconSite ? await build(REAL, { analytics: { cloudflare: { token: "0123456789abcdef0123456789abcdef", consent: true } } }) : mode === "on" ? await build(REAL, { seo: { indexing: "on", siteUrl: "https://shop.example" } }) : await build(AUTO);
    const copy = join(tmp(), "copy");
    cpSync(b.outDir, copy, { recursive: true });
    change(copy);
    const input: SeoCheckInput = { dist: copy, settings: mode === "on" ? { indexing: "on", siteUrl: "https://shop.example" } : { indexing: "off" }, fictional: !beaconSite && mode === "off" };
    return [...new Set((await checkDist(input)).map((f) => f.code))].sort();
  };
  const edit = (dist: string, rel: string, f: (s: string) => string) => writeFileSync(join(dist, rel), f(readFileSync(join(dist, rel), "utf8")));
  const firstWork = (dist: string) => `works/${readdirSync(join(dist, "works"))[0]}/index.html`;

  it("clean builds pass (off, on, analytics on)", async () => {
    expect(await checked("off", () => undefined)).toEqual([]);
    expect(await checked("on", () => undefined)).toEqual([]);
    expect(await checked("off", () => undefined, true)).toEqual([]);
  });

  it("a missing or loosened policy, a host the features do not need, the admin policy, inline style / script, an iframe", async () => {
    expect(await checked("off", (d) => edit(d, "_headers", (s) => s.replace(/  Content-Security-Policy: default-src[^\n]*\n/, "")))).toEqual(["SEO_CSP"]);
    expect(await checked("off", (d) => edit(d, "_headers", (s) => s.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'")))).toEqual(["SEO_CSP"]);
    expect(await checked("off", (d) => edit(d, "_headers", (s) => s.replace("frame-ancestors 'none'\n  X-Robots", "frame-ancestors *\n  X-Robots")))).toEqual(["SEO_CSP"]);
    // analytics hosts without the beacon on the pages; the beacon without its hosts
    expect(await checked("off", (d) => edit(d, "_headers", (s) => s.replace("script-src 'none'", "script-src https://static.cloudflareinsights.com/beacon.min.js")))).toEqual(["SEO_CSP"]);
    expect(await checked("off", (d) => edit(d, "_headers", (s) => s.replace("script-src https://static.cloudflareinsights.com/beacon.min.js", "script-src 'none'")), true)).toEqual(["SEO_CSP"]);
    // the shop policy left on /admin/ (it would break Sveltia), or the admin rule missing
    expect(await checked("off", (d) => edit(d, "_headers", (s) => s.split("  ! Content-Security-Policy\n").join("")))).toEqual(["SEO_CSP_ADMIN"]);
    expect(await checked("off", (d) => edit(d, "_headers", (s) => s.replace("/admin/\n  Content-Security-Policy: frame-ancestors 'none'\n", "")))).toEqual(["SEO_CSP_ADMIN"]);
    // review #417 L1: every directive exactly — an extra directive, a changed font-src
    expect(await checked("off", (d) => edit(d, "_headers", (s) => s.replace("frame-ancestors 'none'\n  X-Robots", "frame-ancestors 'none'; frame-src https://www.google.com/maps/embed/\n  X-Robots")))).toEqual(["SEO_CSP"]);
    expect(await checked("off", (d) => edit(d, "_headers", (s) => s.replace("font-src 'self'", "font-src 'self' https://fonts.example")))).toEqual(["SEO_CSP"]);
    // review #417 L2: a directive named twice (the browser keeps the first: here a loose one)
    expect(await checked("off", (d) => edit(d, "_headers", (s) => s.replace("default-src 'none'; ", "img-src https:; default-src 'none'; ")))).toEqual(["SEO_CSP"]);
    expect(cspProblems(`${BASE}; style-src 'self'`, false)).toEqual(["CSP に style-src が 2 回あります（ブラウザは最初の 1 つだけを使います）。"]);
    expect(cspProblems(`img-src https:; ${BASE}`, false)).toEqual(["CSP に img-src が 2 回あります（ブラウザは最初の 1 つだけを使います）。", "CSP の img-src は「'self'」にしてください（今は「https:」）。"]);
    expect(cspProblems(`${BASE}; frame-src https://www.google.com/maps/embed/`, false)).toEqual(["CSP に要らない指定 frame-src があります（「https://www.google.com/maps/embed/」）。"]);
    expect(cspProblems(BASE, false)).toEqual([]);
    // review #417 L3: an inline event handler
    expect(await checked("off", (d) => edit(d, firstWork(d), (s) => s.replace('<a href="/#works">施工実績</a>', '<a href="/#works" onclick="x()">施工実績</a>')))).toEqual(["SEO_INLINE_HANDLER"]);
    expect(await checked("off", (d) => edit(d, firstWork(d), (s) => s.replace('<div class="shots-row', '<div style="color:red" class="shots-row')))).toEqual(["SEO_INLINE_STYLE"]);
    expect(await checked("off", (d) => edit(d, "index.html", (s) => s.replace("</head>", "<style>p{}</style></head>")))).toEqual(["SEO_INLINE_STYLE"]);
    expect(await checked("off", (d) => edit(d, "index.html", (s) => s.replace("</body>", "<script>1</script></body>")))).toEqual(["SEO_INLINE_SCRIPT"]);
    expect(await checked("off", (d) => edit(d, "index.html", (s) => s.replace("</main>", '<iframe src="https://www.google.com/maps/embed/v1/place?q=x" title="地図"></iframe></main>')))).toEqual(["SEO_CSP_FRAME"]);
    expect(cspProblems("", false)).toEqual(["店の頁に Content-Security-Policy がありません（_headers の「/*」）。"]);
  });
});

describe("Chromium loads every page under its policy: zero CSP violations", () => {
  it("top (with the design pictures), work pages and 404 — off, and with analytics on (the beacon allowed, answered locally)", async () => {
    for (const [label, b, analyticsOn] of [
      ["off", await build(AUTO), false],
      ["analytics", await build(REAL, { analytics: { cloudflare: { token: "0123456789abcdef0123456789abcdef", consent: true } } }), true],
      // indexing on: the JSON-LD data blocks (LocalBusiness, BreadcrumbList) are not run, so script-src 'none' allows them
      ["on", await build(REAL, { seo: { indexing: "on", siteUrl: "https://shop.example" } }), false],
    ] as const) {
      if (label === "on") expect(readFileSync(join(b.outDir, "index.html"), "utf8")).toContain('<script type="application/ld+json">');
      // the non-fictional builds carry the inquiry links (phone, LINE, email: plain links, no inline style)
      if (label !== "off") for (const kind of ["tel:+81", "https://line.me/R/ti/p/%40", "mailto:"]) expect(readFileSync(join(b.outDir, "index.html"), "utf8"), `${label} ${kind}`).toContain(`<a class="contact-link" href="${kind}`);
      const out = tmp();
      const pages = [{ name: "top", path: "index.html" }, ...seoPagesToMeasure(b, label)];
      expect(pages.length).toBe(1 + 4 + 1);
      for (const pg of pages) for (const view of ["pc", "sp"] as const) {
        const csp = (await serveAndMeasure(browser, b.outDir, pg.name, view, out, pg.path === "index.html" ? b.slots : [], pg.path, analyticsOn)).filter((f) => f.code === "Q1_CSP_VIOLATION");
        expect(csp, `${label} ${pg.path} ${view}`).toEqual([]);
      }
    }
  }, 300_000);

  it("Q1 reports a violation when the policy blocks something (an inline style here)", async () => {
    const b = await build(AUTO);
    const page = `works/${readdirSync(join(b.outDir, "works"))[0]}/index.html`;
    writeFileSync(join(b.outDir, page), readFileSync(join(b.outDir, page), "utf8").replace("</main>", '<p style="color:red">x</p></main>'));
    expect((await serveAndMeasure(browser, b.outDir, "inline", "pc", tmp(), [], page)).map((f) => f.code)).toContain("Q1_CSP_VIOLATION");
  });

  it("/admin/ boots under the header + its <meta> policy: the pinned Sveltia script is requested (CSP allowed it), no violation", async () => {
    const b = await build(AUTO);
    mkdirSync(join(b.outDir, "admin"), { recursive: true });
    const backend = { repo: "o/r", branch: "main" };
    writeFileSync(join(b.outDir, "admin", "index.html"), sveltiaAdminHtml(backend));
    writeFileSync(join(b.outDir, "admin", "config.yml"), sveltiaYaml(cmsSchema(AUTO_SITE.profile), backend));
    const rules = parseHeaders(readFileSync(join(b.outDir, "_headers"), "utf8"));
    const ctx = await browser.newContext();
    const violations: string[] = [];
    const outside: string[] = [];
    try {
      await ctx.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.host !== "admin.invalid") {
          outside.push(url.href);
          return route.abort();
        }
        const rel = url.pathname.endsWith("/") ? `${url.pathname.slice(1)}index.html` : url.pathname.slice(1);
        const body = (() => {
          try {
            return readFileSync(join(b.outDir, rel));
          } catch {
            return null;
          }
        })();
        if (!body) return route.fulfill({ status: 404, body: "" });
        return route.fulfill({ status: 200, body, contentType: extname(rel) === ".html" ? "text/html; charset=utf-8" : "text/plain", headers: headersFor(rules, url.pathname) });
      });
      const page = await ctx.newPage();
      page.on("console", (m) => {
        if (/Content Security Policy/i.test(m.text())) violations.push(m.text());
      });
      const res = await page.goto("http://admin.invalid/admin/", { waitUntil: "load" });
      expect(res!.headers()["content-security-policy"]).toBe(ADMIN_HEADER_CSP);
      await page.waitForTimeout(500);
      expect(outside).toContain("https://unpkg.com/@sveltia/cms@5.22.0/dist/sveltia-cms.js");
      expect(violations).toEqual([]);
    } finally {
      await ctx.close();
    }
  });
});
