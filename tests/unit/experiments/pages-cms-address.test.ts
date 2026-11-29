import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildSite } from "@/experiments/pages-cms/build";
import { loadContent, publicAddress } from "@/experiments/pages-cms/content-model";
import { Q1_TODAY, writeFixture } from "@/experiments/pages-cms/fixtures";
import { cmsSchema, checkPagesConfig, pagesConfig, pagesYaml } from "@/experiments/pages-cms/pages-config";
import { cmsSaveIssues } from "@/experiments/pages-cms/pages-cms-validate";
import { factsOf } from "@/experiments/pages-cms/q1-render";
import { AUTO_SITE, BAKERY_SITE, CAFE_SITE, type ShopSite } from "@/experiments/pages-cms/shop-site";
import { sveltiaYaml } from "@/experiments/pages-cms/sveltia-config";
import { autoSiteWithDesign, writeSyntheticDesign } from "./synthetic-design";

// Owner 2026-11-29 (seo-standard.md §14): a shop that keeps its address private gets no address on the site — not on
// the page, not in structured data (no LocalBusiness); other structured data (BreadcrumbList) stays. FICTIONAL, LOCAL.

const temps: string[] = [];
const tmp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "sr-pcms-addr-")));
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
const ADDRESS = "架空県架空市7-8-9（試験用）";
const repoOf = async (site: ShopSite, name: string, addressPublic?: boolean) => {
  const repo = join(tmp(), "repo");
  await writeFixture(repo, site.fixtures()[name]!);
  if (addressPublic !== undefined) {
    const f = join(repo, "content", "shop.json");
    writeFileSync(f, JSON.stringify({ ...(JSON.parse(readFileSync(f, "utf8")) as object), addressPublic }));
  }
  return repo;
};
const allText = (dir: string, rel = ""): string[] =>
  readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allText(dir, `${rel}${e.name}/`) : /\.(html|css|txt|xml|json)$|^_headers$/.test(e.name) ? [readFileSync(join(dir, rel, e.name), "utf8")] : []));

describe("address private: nothing in HTML or JSON-LD", () => {
  it("addressPublic false: the address is in no published file (top, work pages, 404, robots, sitemap), no LocalBusiness; BreadcrumbList stays", async () => {
    for (const [site, seo] of [[AUTO, undefined], [REAL, { indexing: "on", siteUrl: "https://shop.example" }]] as const) {
      const out = join(tmp(), "dist");
      const r = await buildSite({ repo: await repoOf(AUTO_SITE, "seo-works", false), outDir: out, today: Q1_TODAY, site, ...(seo ? { seo } : {}) });
      for (const text of allText(out)) {
        expect(text).not.toContain(ADDRESS);
        expect(text).not.toContain("架空県架空市");
      }
      expect(r.html).not.toContain('"@type":"AutomotiveBusiness"');
      if (seo) {
        const work = r.seo!.pages.find((p) => p.indexable)!;
        expect(readFileSync(join(out, `${work.path.slice(1)}index.html`), "utf8")).toContain('"@type":"BreadcrumbList"');
      }
      // the phone and the name are still shown
      expect(r.html).toContain("03-0000-0002");
    }
  });

  it("absent or true: shown as before (the same page bytes), and LocalBusiness carries it with indexing on", async () => {
    const html = async (addressPublic?: boolean) => (await buildSite({ repo: await repoOf(AUTO_SITE, "works-3", addressPublic), outDir: join(tmp(), "dist"), today: Q1_TODAY, site: AUTO })).html;
    const absent = await html();
    expect(absent).toContain(`<p>${ADDRESS}</p>`);
    expect(await html(true)).toBe(absent);
    const on = await buildSite({ repo: await repoOf(AUTO_SITE, "seo-works", true), outDir: join(tmp(), "dist"), today: Q1_TODAY, site: REAL, seo: { indexing: "on", siteUrl: "https://shop.example" } });
    expect(on.html).toContain(`"streetAddress":"${ADDRESS}"`);
  });

  it("the bakery and the café honour it too (their CMS has no switch; their outputs are unchanged by default)", async () => {
    for (const site of [BAKERY_SITE, CAFE_SITE]) {
      const hidden = await buildSite({ repo: await repoOf(site, "items-3", false), outDir: join(tmp(), "dist"), today: Q1_TODAY, site });
      const shown = await buildSite({ repo: await repoOf(site, "items-3"), outDir: join(tmp(), "dist"), today: Q1_TODAY, site });
      const address = (await loadContent(await repoOf(site, "items-3"), site.profile)).shop.address;
      expect(shown.html, site.id).toContain(address);
      expect(hidden.html, site.id).not.toContain(address);
    }
  });

  it("the phone checks' facts leave a private address out (it is not on the page)", async () => {
    const c = await loadContent(await repoOf(AUTO_SITE, "works-3", false), AUTO_SITE.profile);
    expect(publicAddress(c.shop)).toBe("");
    expect(factsOf(c).facts).not.toContain(ADDRESS);
    expect(factsOf(await loadContent(await repoOf(AUTO_SITE, "works-3"), AUTO_SITE.profile)).facts).toContain(ADDRESS);
  });
});

describe("address private: the CMS switch (car-care site only)", () => {
  it("Pages CMS and Sveltia show 「住所をサイトに表示する」 right after the address, default on; the bakery's and the café's configs are unchanged", () => {
    const shopFields = (o: Parameters<typeof pagesConfig>[0]) => (pagesConfig(o).content.find((c) => c.name === "shop") as unknown as { fields: { name: string; type: string; default?: unknown; label: string }[] }).fields;
    const fields = shopFields(cmsSchema(AUTO_SITE.profile));
    const at = fields.findIndex((f) => f.name === "address");
    expect(fields[at + 1]).toMatchObject({ name: "addressPublic", type: "boolean", default: true, label: "住所をサイトに表示する" });
    expect(checkPagesConfig(pagesConfig(cmsSchema(AUTO_SITE.profile)))).toEqual([]);
    for (const site of [BAKERY_SITE, CAFE_SITE]) {
      expect(cmsSchema(site.profile), site.id).not.toHaveProperty("addressPrivacy");
      expect(pagesYaml(cmsSchema(site.profile)), site.id).not.toContain("addressPublic");
      expect(pagesYaml(cmsSchema(site.profile)), site.id).toBe(pagesYaml({ extensions: site.profile.extensions, ...(site.profile.collections ? { collections: site.profile.collections } : {}) }));
    }
    expect(sveltiaYaml(cmsSchema(AUTO_SITE.profile), { repo: "o/r" })).toMatch(/name: "addressPublic"[\s\S]*?widget: "boolean"/);
  });

  it("a shop file saved with the switch off passes Pages CMS's save checks and the build's model", async () => {
    const cfg = pagesConfig(cmsSchema(AUTO_SITE.profile));
    const shop = cfg.content.find((c) => c.name === "shop") as unknown as { fields: Parameters<typeof cmsSaveIssues>[0] };
    const repo = await repoOf(AUTO_SITE, "works-3", false);
    const saved = JSON.parse(readFileSync(join(repo, "content", "shop.json"), "utf8")) as Record<string, unknown>;
    expect(cmsSaveIssues(shop.fields, saved, cfg.media.extensions)).toEqual([]);
    expect((await loadContent(repo, AUTO_SITE.profile)).shop.addressPublic).toBe(false);
  });
});
