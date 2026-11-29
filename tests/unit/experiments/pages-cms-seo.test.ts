import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildSite } from "@/experiments/pages-cms/build";
import { loadContent, worksOf, type Work } from "@/experiments/pages-cms/content-model";
import { Q1_TODAY, writeFixture } from "@/experiments/pages-cms/fixtures";
import { autoEntryId } from "@/experiments/pages-cms/auto-fixtures";
import { checkSeoSettings, checkUnique, SeoError, workAlt, workGates, workPath, WORK_INDEX_RULES } from "@/experiments/pages-cms/seo";
import { AUTO_SITE, BAKERY_SITE, CAFE_SITE, type ShopSite } from "@/experiments/pages-cms/shop-site";
import { autoSiteWithDesign, writeSyntheticDesign } from "./synthetic-design";

// SEO step 1 (owner 2026-11-29): CMS-linked work pages for the car-care site. FICTIONAL and LOCAL only: nothing is
// published, and the fictional site refuses indexing "on" — the "on" cases use a test copy marked not fictional.

const temps: string[] = [];
const tmp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "sr-pcms-seo-")));
  temps.push(d);
  return d;
};
afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});
const DESIGN_DIR = join(tmp(), "design");
writeSyntheticDesign(DESIGN_DIR);
const AUTO = autoSiteWithDesign(DESIGN_DIR);
/** A test-only copy that is not fictional, so indexing "on" can be built. */
const REAL: ShopSite = { ...AUTO, seo: { ...AUTO.seo!, fictional: false } };
const ON = { indexing: "on", siteUrl: "https://shop.example" } as const;
const repoOf = async (name: string) => {
  const repo = join(tmp(), "repo");
  await writeFixture(repo, AUTO_SITE.fixtures()[name]!);
  return repo;
};
const build = (repo: string, extra: Partial<Parameters<typeof buildSite>[0]> = {}, site: ShopSite = AUTO) => {
  const outDir = join(tmp(), "dist");
  return buildSite({ repo, outDir, today: Q1_TODAY, site, ...extra }).then((r) => ({ ...r, outDir }));
};
const codeOf = (p: Promise<unknown>) => p.then(
  () => "ok",
  (e: unknown) => (e instanceof SeoError ? `${e.code} ${e.file}` : String(e)),
);
const listDist = (dir: string, rel = ""): string[] =>
  readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listDist(dir, `${rel}${e.name}/`) : [`${rel}${e.name}`])).sort();
const read = (dir: string, rel: string) => readFileSync(join(dir, rel), "utf8");
const workFile = (repo: string, key: string) => join(repo, "content", "works", `${autoEntryId("works", key)}.json`);
const editWork = (repo: string, key: string, change: (w: Work) => Work) => writeFileSync(workFile(repo, key), JSON.stringify(change(JSON.parse(readFileSync(workFile(repo, key), "utf8")) as Work)));
const shownOf = async (repo: string) => worksOf(await loadContent(repo, AUTO_SITE.profile));
const ldJson = (html: string) => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]!) as Record<string, unknown>);

describe("SEO step 1: a page per shown work, linked from the list", () => {
  it("every shown work gets /works/<id>/ (title, description, alt, links to its service section and the inquiry block); hidden works get none", async () => {
    const repo = await repoOf("seo-works");
    const r = await build(repo);
    const shown = await shownOf(repo);
    expect(shown.length).toBe(4); // seo-5 is hidden
    expect(r.seo!.pages.map((p) => p.path)).toEqual(shown.map((w) => `/works/${w.id}/`));
    expect(listDist(r.outDir).filter((f) => f.startsWith("works/"))).toEqual(shown.map((w) => `works/${w.id}/index.html`).sort());
    expect(existsSync(join(r.outDir, "works", autoEntryId("works", "seo-5")))).toBe(false);
    for (const w of shown) {
      const html = read(r.outDir, `works/${w.id}/index.html`);
      // the list links to it
      expect(r.html).toContain(`<a class="more" href="/works/${w.id}/">`);
      expect(html).toMatch(/<title>[^<]+｜[^<]+の施工実績｜架空のカーケア工房 そらいろ(（\d）)?<\/title>/);
      expect(html).toMatch(/<meta name="description" content="[^"]+">/);
      expect(html).toContain(`<h1>${w.vehicle}</h1>`);
      // alt on every photo: the shop's own, else built from 車種 / 施工種別 (entered facts only)
      const alts = [...html.matchAll(/<img [^>]*alt="([^"]*)"/g)].map((m) => m[1]);
      expect(alts.length).toBeGreaterThanOrEqual(w.photos.length);
      expect(alts.every((a) => a!.length > 0)).toBe(true);
      // never an AI design picture on a work page; only the job's own photos
      expect(html).not.toMatch(/design\/|AI生成の|sorairo-/);
      for (const p of w.photos) expect(html).toContain(`src="${p.image}"`);
      // the service section link, the inquiry block (the fictional shop says it takes no inquiries), breadcrumbs
      expect(html).toMatch(/<p class="work-service"><a href="\/#service-(wrap|ppf|detail)">/);
      expect(html).toContain('<a class="cta" href="/#info">');
      expect(html).toContain("架空の店のため、実際のご相談・お問い合わせは受け付けていません。");
      expect(html).toContain('<nav class="crumbs" aria-label="パンくずリスト"');
      expect(html).not.toMatch(/<script(?! type="application\/ld\+json")/);
    }
    // the photo without its own alt text gets the one built from the job's facts
    expect(read(r.outDir, `works/${autoEntryId("works", "seo-1")}/index.html`)).toContain('alt="架空車 SUV 2022年式のフルラッピングの写真"');
    expect(workAlt({ vehicle: "架空車 A", service: "部分ラッピング" }, { imageAlt: "", role: "after" })).toBe("架空車 Aの部分ラッピング（施工後）の写真");
    // related works (same 施工種別) link to each other; service matching picks the right section
    const one = read(r.outDir, `works/${autoEntryId("works", "seo-1")}/index.html`);
    expect(one).toContain(`href="/works/${autoEntryId("works", "seo-4")}/"`);
    expect(read(r.outDir, `works/${autoEntryId("works", "seo-2")}/index.html`)).toContain('href="/#service-ppf"');
    expect(read(r.outDir, `works/${autoEntryId("works", "seo-3")}/index.html`)).toContain('href="/#service-detail"');
    // the top page's service sections carry those anchors
    for (const a of ["service-wrap", "service-ppf", "service-detail"]) expect(r.html).toContain(`id="${a}"`);
    // #406 L2: a very tall photo is capped in height at both widths and shown whole (contain, never cropped)
    // review #411: justified rows — each photo's flex share is its ratio (one height per row), row capped and centred
    expect(r.css).toContain(".work-photos{--cap:720px;");
    expect(r.css).toContain(".shots-row{display:flex;justify-content:center;gap:2px;width:100%;max-width:calc(var(--cap) * var(--r) + var(--g));margin:0 auto}");
    expect(r.css).toContain(".shot{position:relative;margin:0;min-width:0;flex:var(--w) 1 0}");
    expect(r.css).toContain(".shot img{width:100%;height:auto}");
    expect(r.css).not.toMatch(/\.shot img\{[^}]*object-fit:cover/);
    expect(r.css).toContain(".ask .cta{border:1px solid #787b78;");
    expect(r.css).toMatch(/@media\(max-width:800px\)\{[^\n]*\.work-photos\{--cap:480px\}/);
    const rows = read(r.outDir, `works/${autoEntryId("works", "seo-1")}/index.html`);
    // the pair (two 800×600) shares a row: Σ ratio 2.6667, one gap; the 600×800 photo is its own row: 0.75
    // (CSP: no style="" — the ratios are classes whose rules are in style.css)
    expect(rows).toContain('<div class="shots-row r2_6667 g1"><figure class="shot w1_3333">');
    expect(rows).toContain('<div class="shots-row r0_7500 g0"><figure class="shot w0_7500">');
    expect(rows).not.toMatch(/\sstyle="/);
    for (const rule of [".r2_6667{--r:2.6667}", ".g1{--g:2px}", ".w1_3333{--w:1.3333}", ".r0_7500{--r:0.7500}", ".g0{--g:0px}", ".w0_7500{--w:0.7500}"]) expect(r.css, rule).toContain(rule);
  });

  it("titles are unique: the same 車種 + 施工種別 twice gets （2）; every page title differs from the top page's", async () => {
    const r = await build(await repoOf("seo-works"));
    const titles = r.seo!.pages.map((p) => p.title);
    expect(new Set(titles).size).toBe(titles.length);
    expect(titles.filter((t) => t.startsWith("架空車 SUV 2022年式｜フルラッピング"))).toEqual(["架空車 SUV 2022年式｜フルラッピングの施工実績｜架空のカーケア工房 そらいろ", "架空車 SUV 2022年式｜フルラッピングの施工実績｜架空のカーケア工房 そらいろ（2）"]);
    expect(titles).not.toContain("SORAIRO | 架空のカーケア工房 そらいろ");
  });

  it("the URL is stable: editing 車種, 施工種別, the description, the photos' alt or the order does not move it", async () => {
    const repo = await repoOf("seo-works");
    const before = (await build(repo)).seo!.pages.map((p) => p.path);
    editWork(repo, "seo-1", (w) => ({ ...w, vehicle: "架空車 SUV 2023年式 改", service: "部分ラッピング", description: `${w.description}追記。`, displayOrder: 9, photos: w.photos.map((p) => ({ ...p, imageAlt: "変更した説明" })) }));
    const after = (await build(repo)).seo!.pages.map((p) => p.path);
    expect(new Set(after)).toEqual(new Set(before));
    expect(after).toContain(workPath({ id: autoEntryId("works", "seo-1") }));
  });

  it("hidden or deleted after publishing: the next build has no page (so the URL answers 404 via 404.html) and the sitemap drops it", async () => {
    const repo = await repoOf("seo-works");
    const first = await build(repo, { seo: ON }, REAL);
    const gone = autoEntryId("works", "seo-2");
    expect(read(first.outDir, "sitemap.xml")).toContain(`/works/${gone}/`);
    editWork(repo, "seo-2", (w) => ({ ...w, visible: false }));
    rmSync(workFile(repo, "seo-4"));
    const next = await build(repo, { seo: ON }, REAL);
    expect(existsSync(join(next.outDir, "works", gone))).toBe(false);
    expect(existsSync(join(next.outDir, "works", autoEntryId("works", "seo-4")))).toBe(false);
    expect(read(next.outDir, "sitemap.xml")).not.toContain(gone);
    expect(read(next.outDir, "sitemap.xml")).not.toContain(autoEntryId("works", "seo-4"));
    expect(next.html).not.toContain(gone);
    // a top-level 404.html: Cloudflare Pages then answers unknown paths with 404 instead of the top page
    expect(read(next.outDir, "404.html")).toContain("ページが見つかりません");
    expect(read(next.outDir, "404.html")).toContain('<meta name="robots" content="noindex">');
  });
});

describe("SEO step 1: indexing off (the default, the demo) and on", () => {
  it("off (absent or explicit): every page noindex, nofollow + X-Robots-Tag for every file; robots.txt never disallows; no sitemap, canonical or structured data", async () => {
    for (const seo of [undefined, { indexing: "off" }]) {
      const r = await build(await repoOf("seo-works"), seo ? { seo } : {});
      expect(r.seo!.settings).toEqual({ indexing: "off" });
      const html = listDist(r.outDir).filter((f) => f.endsWith(".html"));
      expect(html.length).toBe(1 + 4 + 1);
      for (const f of html) {
        expect(read(r.outDir, f), f).toContain('<meta name="robots" content="noindex, nofollow">');
        expect(read(r.outDir, f), f).not.toMatch(/rel="canonical"|application\/ld\+json/);
      }
      expect(read(r.outDir, "robots.txt")).toBe("User-agent: *\nAllow: /\n");
      expect(read(r.outDir, "robots.txt")).not.toMatch(/Disallow|Sitemap/);
      // + the shop pages' CSP on every path, detached on /admin/ (its own <meta> CSP) except frame-ancestors
      expect(read(r.outDir, "_headers")).toBe("/*\n  Content-Security-Policy: default-src 'none'; script-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'\n  X-Robots-Tag: noindex, nofollow\n/admin/\n  ! Content-Security-Policy\n/admin/*\n  ! Content-Security-Policy\n/admin/\n  Content-Security-Policy: frame-ancestors 'none'\n/admin/:file\n  Content-Security-Policy: frame-ancestors 'none'\n");
      expect(existsSync(join(r.outDir, "sitemap.xml"))).toBe(false);
      expect(r.seo!.pages.every((p) => !p.indexable && p.reasons.includes("indexing_off"))).toBe(true);
      // the demo's top page keeps no absolute URL (the fictional page links nowhere outside)
      expect(r.html).not.toMatch(/https?:\/\//);
    }
  });

  it("on: robots.txt with the Sitemap line, sitemap.xml of the indexable pages only (lastmod when known), canonical absolute URLs equal to the sitemap's", async () => {
    const repo = await repoOf("seo-works");
    const lastmod = { [autoEntryId("works", "seo-1")]: "2026-11-20" };
    const r = await build(repo, { seo: { indexing: "on", siteUrl: "https://shop.example/" }, lastmod }, REAL);
    expect(r.seo!.settings).toEqual(ON);
    expect(read(r.outDir, "robots.txt")).toBe("User-agent: *\nAllow: /\n\nSitemap: https://shop.example/sitemap.xml\n");
    expect(read(r.outDir, "_headers")).toBe("/*\n  Content-Security-Policy: default-src 'none'; script-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'\n/admin/\n  ! Content-Security-Policy\n/admin/*\n  ! Content-Security-Policy\n/admin/\n  Content-Security-Policy: frame-ancestors 'none'\n  X-Robots-Tag: noindex, nofollow\n/admin/:file\n  Content-Security-Policy: frame-ancestors 'none'\n  X-Robots-Tag: noindex, nofollow\n/design/*\n  X-Robots-Tag: noindex\n");
    const sitemap = read(r.outDir, "sitemap.xml");
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    const indexable = r.seo!.pages.filter((p) => p.indexable);
    expect(locs).toEqual(["https://shop.example/", ...indexable.map((p) => `https://shop.example${p.path}`)]);
    expect(sitemap).toContain(`<loc>https://shop.example/works/${autoEntryId("works", "seo-1")}/</loc><lastmod>2026-11-20</lastmod>`);
    // no invented dates: the others carry none
    expect((sitemap.match(/<lastmod>/g) ?? []).length).toBe(1);
    for (const p of indexable) {
      const html = read(r.outDir, `${p.path.slice(1)}index.html`);
      expect(html).toContain(`<link rel="canonical" href="https://shop.example${p.path}">`);
      expect(html).not.toContain('name="robots"');
    }
    expect(r.html).toContain('<link rel="canonical" href="https://shop.example/">');
  });

  it("the gate: a short description, a copy of another job's description → page still shown, noindex, not in the sitemap, no canonical", async () => {
    const repo = await repoOf("seo-works");
    // seo-3's description is short; make seo-4's a copy of seo-2's
    const copy = (await shownOf(repo)).find((w) => w.id === autoEntryId("works", "seo-2"))!.description;
    editWork(repo, "seo-4", (w) => ({ ...w, description: copy }));
    const r = await build(repo, { seo: ON }, REAL);
    const page = (key: string) => r.seo!.pages.find((p) => p.path === `/works/${autoEntryId("works", key)}/`)!;
    expect(page("seo-1")).toMatchObject({ indexable: true, reasons: [] });
    expect(page("seo-2")).toMatchObject({ indexable: true, reasons: [] });
    expect(page("seo-3")).toMatchObject({ indexable: false, reasons: ["description_short"] });
    expect(page("seo-4")).toMatchObject({ indexable: false, reasons: ["description_duplicate"] });
    const sitemap = read(r.outDir, "sitemap.xml");
    for (const key of ["seo-3", "seo-4"]) {
      const html = read(r.outDir, `works/${autoEntryId("works", key)}/index.html`);
      expect(html, key).toContain('<meta name="robots" content="noindex">');
      expect(html, key).not.toMatch(/rel="canonical"|application\/ld\+json/);
      expect(sitemap, key).not.toContain(autoEntryId("works", key));
    }
    // the rule's numbers (documented in seo.ts): 30 characters, whitespace not counted; ≥1 photo with alt text
    expect(WORK_INDEX_RULES).toEqual({ minDescriptionChars: 30, minPhotosWithAlt: 1 });
    const w = (description: string): Work => ({ id: "a", vehicle: "架空車", service: "部分ラッピング", description, photos: [{ image: "/media/a.png", imageAlt: "", role: "other", imageKind: "customer_cms" }], visible: true, displayOrder: 0 });
    expect(workGates([w("あ".repeat(29))]).get("a")).toEqual({ thin: true, reasons: ["description_short"] });
    expect(workGates([w(`${"あ ".repeat(30)}`)]).get("a")).toEqual({ thin: false, reasons: [] });
  });

  it("#406 L1: descriptions that differ only after the meta description's clip → the later job is noindex (not in the sitemap, no canonical); the build does not stop", async () => {
    const repo = await repoOf("seo-works");
    const common = "同じ書き出しの長い説明です。".repeat(12);
    editWork(repo, "seo-1", (w) => ({ ...w, description: `${common}一台目の結び。` }));
    editWork(repo, "seo-4", (w) => ({ ...w, description: `${common}二台目の結び。` }));
    const r = await build(repo, { seo: ON }, REAL);
    const page = (key: string) => r.seo!.pages.find((p) => p.path === `/works/${autoEntryId("works", key)}/`)!;
    expect(page("seo-1")).toMatchObject({ indexable: true, reasons: [] });
    expect(page("seo-4")).toMatchObject({ indexable: false, reasons: ["meta_description_duplicate"] });
    const later = read(r.outDir, `works/${autoEntryId("works", "seo-4")}/index.html`);
    expect(later).toContain('<meta name="robots" content="noindex">');
    expect(later).not.toMatch(/rel="canonical"|application\/ld\+json/);
    expect(read(r.outDir, "sitemap.xml")).not.toContain(autoEntryId("works", "seo-4"));
    // the two pages really share the clipped meta description
    const meta = (html: string) => /<meta name="description" content="([^"]+)">/.exec(html)![1];
    expect(meta(later)).toBe(meta(read(r.outDir, `works/${autoEntryId("works", "seo-1")}/index.html`)));
  });

  it("duplicate titles or descriptions among indexable pages stop the build", () => {
    expect(() => checkUnique([{ path: "/a/", title: "T", description: "D1" }, { path: "/b/", title: "T", description: "D2" }])).toThrow("SEO_DUPLICATE title /a/ /b/");
    expect(() => checkUnique([{ path: "/a/", title: "T1", description: "D" }, { path: "/b/", title: "T2", description: "D" }])).toThrow("SEO_DUPLICATE description /a/ /b/");
    expect(() => checkUnique([{ path: "/a/", title: "T1", description: "D1" }, { path: "/b/", title: "T2", description: "D2" }])).not.toThrow();
  });

  it("settings: the fictional demo refuses on; on needs an https origin; only a site with SEO accepts the setting", async () => {
    const repo = await repoOf("seo-works");
    expect(await codeOf(build(repo, { seo: ON }))).toBe("SEO_FICTIONAL_SITE seo.indexing");
    expect(await codeOf(build(repo, { seo: { indexing: "on" } }))).toBe("SEO_FICTIONAL_SITE seo.indexing");
    expect(await codeOf(build(repo, { seo: { indexing: "on" } }, REAL))).toBe("SEO_SITE_URL_MISSING seo.siteUrl");
    for (const siteUrl of ["http://shop.example", "https://shop.example/path", "https://u:p@shop.example", "https://shop.example/?q=1", "not a url"]) expect(await codeOf(build(repo, { seo: { indexing: "on", siteUrl } }, REAL)), siteUrl).toBe("SEO_INVALID seo.siteUrl");
    expect(await codeOf(build(repo, { seo: { indexing: "yes" } }))).toBe("SEO_INVALID seo.indexing");
    expect(await codeOf(build(repo, { seo: { indexing: "off", extra: 1 } }))).toBe("SEO_INVALID seo keys");
    expect(() => checkSeoSettings({ indexing: "off" }, BAKERY_SITE)).toThrow("SEO_UNSUPPORTED_SITE");
    const bakeryRepo = join(tmp(), "bakery");
    await writeFixture(bakeryRepo, BAKERY_SITE.fixtures()["items-3"]!);
    expect(await codeOf(build(bakeryRepo, { seo: { indexing: "off" } }, BAKERY_SITE))).toBe("SEO_UNSUPPORTED_SITE seo");
  });

  it("the bakery and the café are unchanged: no work pages, robots.txt, _headers, sitemap or 404 (their html + css are pinned elsewhere)", async () => {
    for (const site of [BAKERY_SITE, CAFE_SITE]) {
      const repo = join(tmp(), site.id);
      await writeFixture(repo, site.fixtures()["items-3"]!);
      const r = await build(repo, {}, site);
      expect(r.seo, site.id).toBeNull();
      expect(listDist(r.outDir).filter((f) => !f.startsWith("media/")), site.id).toEqual(["index.html", "style.css"]);
      expect(r.html, site.id).not.toMatch(/name="robots"|rel="canonical"/);
    }
  });
});

describe("SEO step 1: structured data (only with indexing on; the shop's entered facts only)", () => {
  it("LocalBusiness on the top page (name, url, address, telephone, hours; no reviews or ratings); BreadcrumbList on indexable work pages", async () => {
    const repo = await repoOf("seo-works");
    const r = await build(repo, { seo: ON }, REAL);
    const [biz] = ldJson(r.html);
    expect(biz).toMatchObject({ "@context": "https://schema.org", "@type": "AutomotiveBusiness", name: "架空のカーケア工房 そらいろ", url: "https://shop.example/", address: { "@type": "PostalAddress", streetAddress: "架空県架空市7-8-9（試験用）" }, telephone: "03-0000-0002" });
    const hours = biz!.openingHoursSpecification as { dayOfWeek: string; opens: string; closes: string }[];
    expect(hours.length).toBe(6); // Thursday is closed in the fixture
    expect(hours.map((h) => h.dayOfWeek)).not.toContain("https://schema.org/Thursday");
    expect(JSON.stringify(biz)).not.toMatch(/aggregateRating|review|priceRange|geo/i);
    for (const p of r.seo!.pages.filter((x) => x.indexable)) {
      const html = read(r.outDir, `${p.path.slice(1)}index.html`);
      const [crumbs] = ldJson(html);
      expect(crumbs).toMatchObject({ "@context": "https://schema.org", "@type": "BreadcrumbList" });
      const items = crumbs!.itemListElement as { "@type": string; position: number; name: string; item: string }[];
      expect(items.map((i) => [i.position, i.name])).toEqual([[1, "ホーム"], [2, "施工実績"], [3, expect.any(String)]]);
      expect(items[2]!.item).toBe(`https://shop.example${p.path}`);
    }
  });

  it("omitted when the facts are missing (no address → no LocalBusiness); text in a field cannot close the script element", async () => {
    const repo = await repoOf("seo-works");
    const shopFile = join(repo, "content", "shop.json");
    const shop = JSON.parse(readFileSync(shopFile, "utf8")) as Record<string, unknown>;
    writeFileSync(shopFile, JSON.stringify({ ...shop, address: "" }));
    const r = await build(repo, { seo: ON }, REAL);
    expect(ldJson(r.html)).toEqual([]);
    editWork(repo, "seo-1", (w) => ({ ...w, vehicle: "架空車</script><b>x" }));
    const r2 = await build(repo, { seo: ON }, REAL);
    const html = read(r2.outDir, `works/${autoEntryId("works", "seo-1")}/index.html`);
    expect(html).toContain("架空車\\u003c/script>\\u003cb>x");
    expect((ldJson(html)[0]!.itemListElement as { name: string }[])[2]!.name).toBe("架空車</script><b>x");
  });
});

describe("SEO step 1: lastmod is the real last change (git), never invented", () => {
  type LastmodModule = { workLastmod: (root: string) => Promise<Record<string, string>> };
  const lastmodOf = async (root: string) => ((await import(pathToFileURL(join(__dirname, "../../../experiments/pages-cms/delivery-template/lastmod.mjs")).href)) as LastmodModule).workLastmod(root);
  const git = (cwd: string, args: string[], date?: string) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, env: { ...process.env, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) }, stdio: "pipe" });

  it("a full clone: each work's last commit day by its id; a shallow clone, a folder inside another repository or no git: none", async () => {
    const repo = await repoOf("works-3");
    git(repo, ["init", "-q", "-b", "main"]);
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "first"], "2026-11-01T10:00:00+09:00");
    editWork(repo, "job-2", (w) => ({ ...w, description: "変えました。" }));
    git(repo, ["commit", "-q", "-am", "edit job-2"], "2026-11-20T10:00:00+09:00");
    const got = await lastmodOf(repo);
    expect(got).toEqual({ [autoEntryId("works", "job-1")]: "2026-11-01", [autoEntryId("works", "job-2")]: "2026-11-20", [autoEntryId("works", "job-3")]: "2026-11-01" });
    // a shallow clone would date every file to its one commit: no lastmod at all
    const shallow = join(tmp(), "shallow");
    git(tmp(), ["clone", "-q", "--depth", "1", pathToFileURL(repo).href, shallow]);
    expect(await lastmodOf(shallow)).toEqual({});
    // a folder that is not the top of its repository, and a folder without git
    expect(await lastmodOf(join(repo, "content"))).toEqual({});
    expect(await lastmodOf(await repoOf("works-3"))).toEqual({});
  });
});

describe("SEO step 1: the export starts with indexing off", () => {
  it("the same build twice gives the same bytes (deterministic pages)", async () => {
    const repo = await repoOf("seo-works");
    const hash = (dir: string) => Object.fromEntries(listDist(dir).map((f) => [f, createHash("sha256").update(readFileSync(join(dir, f))).digest("hex")]));
    expect(hash((await build(repo)).outDir)).toEqual(hash((await build(repo)).outDir));
  });
});
