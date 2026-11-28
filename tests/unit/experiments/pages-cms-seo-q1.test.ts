import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSite } from "@/experiments/pages-cms/build";
import { loadContent, worksOf } from "@/experiments/pages-cms/content-model";
import { Q1_TODAY, writeFixture } from "@/experiments/pages-cms/fixtures";
import { seoPagesToMeasure, serveAndMeasure } from "@/experiments/pages-cms/q1-check";
import { renderQ1 } from "@/experiments/pages-cms/q1-render";
import { AUTO_SITE, type ShopSite } from "@/experiments/pages-cms/shop-site";
import { autoSiteWithDesign, writeSyntheticDesign } from "./synthetic-design";

// SEO step 1 (2026-11-29): the work pages and the 404 page pass the same Q1 checks as the top page, at PC 1440 and
// SP 390 — the direct path (overflow, broken pictures, overlap, text under 12px, clipped text, any request outside the
// site) and the render path (the SP phone checks: tap targets, small / faded / covered text, the shop name). FICTIONAL.

const temps: string[] = [];
const tmp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "sr-pcms-seo-q1-")));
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

describe("SEO step 1: Q1 on the work pages and the 404 page (PC 1440 / SP 390)", () => {
  for (const [label, fixture, site, seo] of [
    ["seo-works, indexing off (the demo)", "seo-works", AUTO, undefined],
    ["seo-works, indexing on (a test copy, not fictional)", "seo-works", REAL, { indexing: "on", siteUrl: "https://shop.example" }],
    ["long-vehicle (long 車種, a 300-character description)", "long-vehicle", AUTO, undefined],
    ["photo-ratios (every allowed photo shape)", "photo-ratios", AUTO, undefined],
  ] as const) {
    it(`${label}: no direct finding and no render finding on any measured page`, async () => {
      const work = tmp();
      const repo = join(work, "repo");
      const dist = join(work, "dist");
      await writeFixture(repo, AUTO_SITE.fixtures()[fixture]!);
      const built = await buildSite({ repo, outDir: dist, today: Q1_TODAY, site, ...(seo ? { seo } : {}) });
      const content = await loadContent(repo, AUTO_SITE.profile);
      const extras = seoPagesToMeasure(built, fixture);
      expect(extras.length).toBe(Math.min(worksOf(content).length, worksOf(content).length <= 4 ? 4 : 3) + 1);
      const media = new Map<string, Buffer>(built.media.map((m) => [`media/${m}`, readFileSync(join(dist, "media", m))]));
      const out = join(work, "shots");
      mkdirSync(out);
      const found: string[] = [];
      for (const extra of extras) {
        for (const view of ["pc", "sp"] as const) for (const f of await serveAndMeasure(browser, dist, extra.name, view, out, [], extra.path)) found.push(`${extra.name} ${view} ${f.code} ${f.detail}`);
        const job = worksOf(content).find((w) => extra.path === `works/${w.id}/index.html`);
        const facts = [...new Set([content.shop.name, ...(job ? [job.vehicle, job.service] : [])])];
        const r = await renderQ1(browser, { html: readFileSync(join(dist, extra.path), "utf8"), css: built.css }, media, facts, content.shop.name, out, extra.name);
        for (const view of ["pc", "sp"] as const) for (const code of r[view]) found.push(`${extra.name} render-${view} ${code}`);
      }
      expect(found).toEqual([]);
    }, 240_000);
  }
});
