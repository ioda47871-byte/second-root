import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildSite } from "@/experiments/pages-cms/build";
import { autoEntryId } from "@/experiments/pages-cms/auto-fixtures";
import { Q1_TODAY, writeFixture } from "@/experiments/pages-cms/fixtures";
import { checkDist, inputOfRepo, isOffSite, parseHeaders, seoReport, visibleText, type SeoCheckInput } from "@/experiments/pages-cms/seo-check";
import { AUTO_SITE, type ShopSite } from "@/experiments/pages-cms/shop-site";
import { autoSiteWithDesign, writeSyntheticDesign } from "./synthetic-design";

// SEO step 2 (owner 2026-11-29): the pre-publication checker over a built dist/. A clean build gives no finding in
// either mode; each rule is shown to fire on a copy of a good dist/ with exactly one thing broken. FICTIONAL, LOCAL.

const temps: string[] = [];
const tmp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "sr-pcms-seochk-")));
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
const SITE = "https://shop.example";
const W = (key: string) => autoEntryId("works", key);

async function built(mode: "off" | "on", shopPatch: Record<string, unknown> = {}) {
  const root = tmp();
  const repo = join(root, "repo");
  await writeFixture(repo, AUTO_SITE.fixtures()["seo-works"]!);
  const shopFile = join(repo, "content", "shop.json");
  writeFileSync(shopFile, JSON.stringify({ ...(JSON.parse(readFileSync(shopFile, "utf8")) as object), ...shopPatch }));
  const dist = join(root, "dist");
  await buildSite({ repo, outDir: dist, today: Q1_TODAY, site: mode === "on" ? REAL : AUTO, ...(mode === "on" ? { seo: { indexing: "on", siteUrl: SITE } } : {}) });
  const input: SeoCheckInput = { dist, settings: mode === "on" ? { indexing: "on", siteUrl: SITE } : { indexing: "off" }, fictional: mode === "off" };
  return { root, repo, dist, input };
}
/** A copy of a good dist/ with one change; the codes the checker gives for it. */
async function codesAfter(mode: "off" | "on", change: (dist: string) => void, extra: Partial<SeoCheckInput> = {}) {
  const b = await built(mode);
  const copy = join(tmp(), "copy");
  cpSync(b.dist, copy, { recursive: true });
  change(copy);
  return [...new Set((await checkDist({ ...b.input, dist: copy, ...extra })).map((f) => f.code))].sort();
}
const edit = (dist: string, rel: string, f: (s: string) => string) => writeFileSync(join(dist, rel), f(readFileSync(join(dist, rel), "utf8")));
const work = (key: string) => `works/${W(key)}/index.html`;

describe("SEO checker: a clean build passes", () => {
  it("indexing off (the demo) and on (a non-fictional test copy): no finding", async () => {
    for (const mode of ["off", "on"] as const) {
      const b = await built(mode);
      expect(await checkDist(b.input), mode).toEqual([]);
    }
    expect(seoReport([])).toBe("SEO の確かめ: 問題はありません。");
  });

  it("the CLI input reads a delivery repository's site.config.json and shop.json (fictional site → fictional; private address)", async () => {
    const b = await built("off", { addressPublic: false });
    writeFileSync(join(b.repo, "site.config.json"), JSON.stringify({ site: "auto", seo: { indexing: "off" } }));
    cpSync(b.dist, join(b.repo, "dist"), { recursive: true });
    const input = await inputOfRepo(b.repo);
    expect(input).toEqual({ dist: join(b.repo, "dist"), settings: { indexing: "off" }, fictional: true, privateAddress: "架空県架空市7-8-9（試験用）" });
    expect(await checkDist(input)).toEqual([]);
  });
});

describe("SEO checker: each rule fires (one thing broken), with a Japanese message", () => {
  it("off: a page without noindex, nofollow; _headers missing or wrong; a Disallow; a Sitemap line; a sitemap.xml", async () => {
    expect(await codesAfter("off", (d) => edit(d, work("seo-1"), (s) => s.replace('<meta name="robots" content="noindex, nofollow">\n', "")))).toEqual(["SEO_ROBOTS_META"]);
    expect(await codesAfter("off", (d) => rmSync(join(d, "_headers")))).toEqual(["SEO_HEADERS_MISSING"]);
    // (only the X-Robots-Tag line changes; the CSP stays)
    expect(await codesAfter("off", (d) => edit(d, "_headers", (s) => s.replace("  X-Robots-Tag: noindex, nofollow\n", "")))).toEqual(["SEO_HEADERS"]);
    expect(await codesAfter("off", (d) => writeFileSync(join(d, "robots.txt"), "User-agent: *\nDisallow: /\n"))).toEqual(["SEO_ROBOTS_DISALLOW"]);
    expect(await codesAfter("off", (d) => writeFileSync(join(d, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`))).toEqual(["SEO_ROBOTS_SITEMAP"]);
    expect(await codesAfter("off", (d) => writeFileSync(join(d, "sitemap.xml"), "<urlset></urlset>"))).toEqual(["SEO_SITEMAP_PRESENT"]);
    expect(await codesAfter("off", (d) => rmSync(join(d, "robots.txt")))).toEqual(["SEO_ROBOTS_TXT_MISSING"]);
  });

  it("on: sitemap = canonical = existing indexable pages (missing, extra, noindex, non-page, twice, canonical mismatch)", async () => {
    // a noindex (thin) page put into the sitemap
    expect(await codesAfter("on", (d) => edit(d, "sitemap.xml", (s) => s.replace("</urlset>", `<url><loc>${SITE}/works/${W("seo-3")}/</loc></url>\n</urlset>`)))).toEqual(["SEO_CANONICAL", "SEO_SITEMAP_NOINDEX"]);
    // a hidden / deleted work left in the sitemap
    expect(await codesAfter("on", (d) => edit(d, "sitemap.xml", (s) => s.replace("</urlset>", `<url><loc>${SITE}/works/${W("seo-5")}/</loc></url>\n</urlset>`)))).toEqual(["SEO_SITEMAP_MISSING_PAGE"]);
    // a picture / admin path
    expect(await codesAfter("on", (d) => edit(d, "sitemap.xml", (s) => s.replace("</urlset>", `<url><loc>${SITE}/media/seo-1-1.png</loc></url>\n<url><loc>${SITE}/admin/</loc></url>\n</urlset>`)))).toEqual(["SEO_SITEMAP_MISSING_PAGE", "SEO_SITEMAP_PATH"]);
    // an indexable page left out, and one listed twice
    expect(await codesAfter("on", (d) => edit(d, "sitemap.xml", (s) => s.replace(`<url><loc>${SITE}/works/${W("seo-2")}/</loc></url>\n`, "")))).toEqual(["SEO_SITEMAP_LEFT_OUT"]);
    expect(await codesAfter("on", (d) => edit(d, "sitemap.xml", (s) => s.replace("</urlset>", `<url><loc>${SITE}/</loc></url>\n</urlset>`)))).toEqual(["SEO_SITEMAP_TWICE"]);
    // a canonical that is not the sitemap URL; a sitemap of another host
    expect(await codesAfter("on", (d) => edit(d, work("seo-1"), (s) => s.replace(`href="${SITE}/works/`, 'href="https://other.example/works/')))).toEqual(["SEO_CANONICAL"]);
    expect(await codesAfter("on", (d) => edit(d, "sitemap.xml", (s) => s.replace(`<loc>${SITE}/</loc>`, "<loc>https://other.example/</loc>")))).toEqual(["SEO_SITEMAP_LEFT_OUT", "SEO_SITEMAP_URL"]);
    expect(await codesAfter("on", (d) => rmSync(join(d, "sitemap.xml")))).toEqual(["SEO_SITEMAP_LEFT_OUT", "SEO_SITEMAP_MISSING"]);
  });

  it("on: robots.txt (Sitemap line, Disallow of an indexable page), _headers (site-wide noindex, /admin/), the top page noindex, the 404 page indexable", async () => {
    expect(await codesAfter("on", (d) => writeFileSync(join(d, "robots.txt"), "User-agent: *\nAllow: /\n"))).toEqual(["SEO_ROBOTS_SITEMAP"]);
    expect(await codesAfter("on", (d) => edit(d, "robots.txt", (s) => s.replace("Allow: /", "Disallow: /works/")))).toEqual(["SEO_ROBOTS_DISALLOW"]);
    expect(await codesAfter("on", (d) => edit(d, "_headers", (s) => s.replace("frame-ancestors 'none'\n", "frame-ancestors 'none'\n  X-Robots-Tag: noindex\n")))).toEqual(["SEO_HEADERS"]);
    // (with indexing on, X-Robots-Tag noindex, nofollow is only on the admin rules: removed there)
    expect(await codesAfter("on", (d) => edit(d, "_headers", (s) => s.split("  X-Robots-Tag: noindex, nofollow\n").join("")))).toEqual(["SEO_HEADERS"]);
    expect(await codesAfter("on", (d) => edit(d, "index.html", (s) => s.replace("<link rel=\"canonical\"", '<meta name="robots" content="noindex">\n<link rel="canonical"')))).toEqual(["SEO_ROBOTS_META", "SEO_SITEMAP_NOINDEX"]);
    expect(await codesAfter("on", (d) => edit(d, "404.html", (s) => s.replace('<meta name="robots" content="noindex">', "")))).toEqual(["SEO_ROBOTS_META"]);
  });

  it("duplicate titles / descriptions among indexable pages; a missing title or description", async () => {
    const title = (s: string) => /<title>([^<]*)<\/title>/.exec(s)![1]!;
    expect(await codesAfter("on", (d) => edit(d, work("seo-2"), (s) => s.replace(/<title>[^<]*<\/title>/, `<title>${title(readFileSync(join(d, work("seo-1")), "utf8"))}</title>`)))).toEqual(["SEO_TITLE_DUPLICATE"]);
    expect(await codesAfter("on", (d) => edit(d, work("seo-2"), (s) => s.replace(/<meta name="description" content="[^"]*">/, /<meta name="description" content="[^"]*">/.exec(readFileSync(join(d, work("seo-1")), "utf8"))![0])))).toEqual(["SEO_DESCRIPTION_DUPLICATE"]);
    expect(await codesAfter("on", (d) => edit(d, work("seo-2"), (s) => s.replace(/<meta name="description" content="[^"]*">\n/, "")))).toEqual(["SEO_DESCRIPTION_MISSING"]);
    expect(await codesAfter("off", (d) => edit(d, work("seo-2"), (s) => s.replace(/<title>[^<]*<\/title>/, "<title></title>")))).toEqual(["SEO_TITLE_MISSING"]);
    // a thin (noindex) page may share a title: it is not indexable
    expect(await codesAfter("on", (d) => edit(d, work("seo-3"), (s) => s.replace(/<title>[^<]*<\/title>/, `<title>${title(readFileSync(join(d, work("seo-1")), "utf8"))}</title>`)))).toEqual([]);
  });

  it("internal links and pictures: a removed work's link, a missing #anchor, a missing file; <img> without alt or size", async () => {
    expect(await codesAfter("off", (d) => rmSync(join(d, "works", W("seo-4")), { recursive: true }))).toEqual(["SEO_LINK_BROKEN_WORK"]);
    expect(await codesAfter("off", (d) => edit(d, work("seo-2"), (s) => s.replace('href="/#service-ppf"', 'href="/#service-none"')))).toEqual(["SEO_LINK_ANCHOR"]);
    expect(await codesAfter("off", (d) => rmSync(join(d, "media", "seo-2-1.png")))).toEqual(["SEO_LINK_BROKEN"]);
    expect(await codesAfter("off", (d) => edit(d, work("seo-2"), (s) => s.replace(/(<img [^>]*)alt="[^"]*"/, '$1alt=""')))).toEqual(["SEO_IMG_ALT"]);
    expect(await codesAfter("off", (d) => edit(d, work("seo-2"), (s) => s.replace(/(<img [^>]*) width="\d+"/, "$1")))).toEqual(["SEO_IMG_SIZE"]);
  });

  it("review L3: links with any scheme (tel:, mailto:, sms:, line:, https:) and protocol-relative //host are not checked as site files", async () => {
    // (a non-fictional build: a fictional one may carry no real inquiry link at all — see the inquiry rules below)
    const links = ["tel:+81300000002", "mailto:shop@example.invalid?subject=%E7%9B%B8%E8%AB%87", "sms:+81300000002", "line://ti/p/@example", "https://line.me/R/ti/p/%40example", "//cdn.example/x", "HTTPS://EXAMPLE.COM/"];
    expect(await codesAfter("on", (d) => edit(d, work("seo-2"), (s) => s.replace("</main>", `${links.map((h) => `<a href="${h}">連絡</a>`).join("")}</main>`)))).toEqual([]);
    for (const h of links) expect(isOffSite(h), h).toBe(true);
    for (const h of ["/works/x/", "style.css", "#top", "/#works", "../x.html", "tel", "media/a.png"]) expect(isOffSite(h), h).toBe(false);
    // a site path that does not exist is still caught next to them
    expect(await codesAfter("on", (d) => edit(d, work("seo-2"), (s) => s.replace("</main>", '<a href="tel:+81300000002">電話</a><a href="/works/none/">x</a></main>')))).toEqual(["SEO_LINK_BROKEN_WORK"]);
  });

  it("inquiry links: tel: is +81 and digits (an empty tel: is the known defect), mailto: an address, LINE the official form; none on a fictional site", async () => {
    const add = (html: string) => (d: string) => edit(d, work("seo-2"), (s) => s.replace("</main>", `${html}</main>`));
    // the built site's own links pass (phone, LINE, email from the shop's fields)
    expect(await codesAfter("on", () => undefined)).toEqual([]);
    for (const bad of ['<a href="tel:">電話</a>', '<a href="tel:03-0000-0002">電話</a>', '<a href="tel:+81">電話</a>', '<a href="tel:+8130000000２">電話</a>']) expect(await codesAfter("on", add(bad)), bad).toEqual(["SEO_CONTACT_TEL"]);
    for (const bad of ['<a href="mailto:">メール</a>', '<a href="mailto:shop">メール</a>', '<a href="mailto:a b@example.invalid">メール</a>']) expect(await codesAfter("on", add(bad)), bad).toEqual(["SEO_CONTACT_MAIL"]);
    for (const bad of ['<a href="https://line.me/R/ti/p/@example">LINE</a>', '<a href="https://line.me/R/ti/p/%40">LINE</a>', '<a href="https://lin.ee/abc">LINE</a>']) expect(await codesAfter("on", add(bad)), bad).toEqual(["SEO_CONTACT_LINE"]);
    // a fictional site: any real inquiry link is a finding (the demo keeps 「お問い合わせは受け付けていません」)
    expect(await codesAfter("off", add('<a href="tel:+81300000002">電話</a>'))).toEqual(["SEO_CONTACT_FICTIONAL"]);
    expect(await codesAfter("off", add('<a href="https://line.me/R/ti/p/%40example">LINE</a>'))).toEqual(["SEO_CONTACT_FICTIONAL"]);
  });

  it("JSON-LD: must parse and hold only text visible on the page", async () => {
    expect(await codesAfter("on", (d) => edit(d, "index.html", (s) => s.replace('"telephone":"03-0000-0002"', '"telephone":"03-9999-9999"')))).toEqual(["SEO_JSONLD_NOT_VISIBLE"]);
    expect(await codesAfter("on", (d) => edit(d, "index.html", (s) => s.replace('"@type":"AutomotiveBusiness",', '"@type":"AutomotiveBusiness","aggregateRating":{"ratingValue":"4.9"},')))).toEqual(["SEO_JSONLD_NOT_VISIBLE"]);
    expect(await codesAfter("on", (d) => edit(d, "index.html", (s) => s.replace('<script type="application/ld+json">{', '<script type="application/ld+json">{,')))).toEqual(["SEO_JSONLD_PARSE"]);
    // visible text: the body, tags removed, entities decoded
    expect(visibleText("<html><head><title>x</title></head><body><p>A &amp; B</p><script>no</script></body></html>")).toBe("A & B");
  });

  it("a private address anywhere; a fictional site set to on", async () => {
    const b = await built("off", { addressPublic: false });
    expect(await checkDist({ ...b.input, privateAddress: "架空県架空市7-8-9（試験用）" })).toEqual([]);
    const leak = join(tmp(), "leak");
    cpSync(b.dist, leak, { recursive: true });
    edit(leak, work("seo-1"), (s) => s.replace("</main>", "<p>架空県架空市7-8-9（試験用）</p></main>"));
    const f = await checkDist({ ...b.input, dist: leak, privateAddress: "架空県架空市7-8-9（試験用）" });
    expect(f.map((x) => x.code)).toEqual(["SEO_PRIVATE_ADDRESS"]);
    expect(f[0]!.message).toBe(`非公開にした住所が公開のファイルに入っています（${work("seo-1")}）。営業時間の補足・臨時休業・お知らせ・施工実績の説明を確かめてください。`);
    // review L1: only the exact stored string is matched — a differently written form is not caught (documented)
    const other = join(tmp(), "other");
    cpSync(b.dist, other, { recursive: true });
    edit(other, work("seo-1"), (s) => s.replace("</main>", "<p>架空県架空市 7-8-9</p></main>"));
    expect(await checkDist({ ...b.input, dist: other, privateAddress: "架空県架空市7-8-9（試験用）" })).toEqual([]);
    const on = await built("on");
    // (the non-fictional build links the shop's phone / LINE / email: on a fictional site those are findings too)
    expect([...new Set((await checkDist({ ...on.input, fictional: true })).map((x) => x.code))].sort()).toEqual(["SEO_CONTACT_FICTIONAL", "SEO_FICTIONAL_ON"]);
  });

  it("every message is Japanese, names the file or the URL, and the report lists them", async () => {
    const b = await built("off");
    const copy = join(tmp(), "copy");
    cpSync(b.dist, copy, { recursive: true });
    rmSync(join(copy, "_headers"));
    rmSync(join(copy, "works", W("seo-4")), { recursive: true });
    const f = await checkDist({ ...b.input, dist: copy });
    expect(f.length).toBeGreaterThan(1);
    for (const x of f) expect(x.message).toMatch(/[ぁ-んァ-ン一-龯]/);
    expect(seoReport(f)).toContain("- [SEO_HEADERS_MISSING] _headers がありません");
    expect(seoReport(f)).toContain(`/works/${W("seo-4")}/`);
    expect(parseHeaders("/*\n  X-Robots-Tag: noindex, nofollow\n\n/admin/*\n\tX-Robots-Tag: noindex\n")).toEqual([
      { pattern: "/*", headers: [{ name: "X-Robots-Tag", value: "noindex, nofollow" }] },
      { pattern: "/admin/*", headers: [{ name: "X-Robots-Tag", value: "noindex" }] },
    ]);
  });
});
