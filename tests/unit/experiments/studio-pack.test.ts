import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CONCEPT_LABEL, CONCEPT_NOTICE, checkCmsChange, LEDGER_PATH, loadStudio, publicStudio, readLedger, StudioError } from "@/experiments/pages-cms/studio/studio-check";
import { STUDIO_ENTRIES, studioSveltiaConfig, studioSveltiaYaml } from "@/experiments/pages-cms/studio/studio-config";
import { studioFixture, studioId, writeStudioFixture, type StudioFixture } from "@/experiments/pages-cms/studio/studio-fixtures";
import { STUDIO_COLLECTION_SPECS } from "@/experiments/pages-cms/studio/studio-model";
import { SHOP_COLLECTION_SPECS } from "@/experiments/pages-cms/collection-spec";

// DEV-380 studio pack (2026-12-10): Second Root's own site as a CMS pack — LOCAL, FICTIONAL content only. The checks
// between what the editor saves and what the site may publish (review files/cms/20261209/04-independent-review-chatgpt-v1.md
// gates 2 and 3): the ledger decides which case fields are published; voices and numbers need evidence; concepts are
// always noindex with the fixed notice; a CMS change may touch only content and pictures.

const ORIGIN = "https://studio.example.invalid";
const temps: string[] = [];
afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});
async function repo(change?: (fx: StudioFixture) => void) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sr-studio-")));
  temps.push(dir);
  const fx = studioFixture();
  change?.(fx);
  await writeStudioFixture(dir, fx);
  return dir;
}
async function publish(dir: string) {
  return publicStudio(await loadStudio(dir), await readLedger(dir), ORIGIN);
}
const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: unknown) => (e instanceof StudioError ? e.code : String(e)),
  );

describe("studio pack: the collections", () => {
  it("live in their own folders, apart from the shops' works / menu / categories", () => {
    const shopPaths = new Set<string>(Object.values(SHOP_COLLECTION_SPECS).map((s) => s.path));
    for (const s of Object.values(STUDIO_COLLECTION_SPECS).filter((x) => x.id !== "news")) expect(shopPaths.has(s.path), s.path).toBe(false);
    expect(Object.values(STUDIO_COLLECTION_SPECS).map((s) => s.path)).toEqual(["content/case", "content/concept", "content/guide", "content/news"]);
  });
});

describe("studio pack: what may be published", () => {
  it("the fictional sample publishes: cases and guides and news indexed, the concept noindex and outside the sitemap with the fixed notice", async () => {
    const { pages, sitemap } = await publish(await repo());
    // (file order is by id; compared by path)
    const byPath = (x: unknown[][]) => [...x].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(byPath(pages.map((p) => [p.path, p.robots, p.inSitemap]))).toEqual(byPath([
      ["/case/kakuu-bakery/", "index, follow", true],
      ["/case/kakuu-cafe/", "index, follow", true],
      ["/case/concept/kakuu-ramen/", "noindex, nofollow", false],
      ["/guide/first-site/", "index, follow", true],
      ["/news/opening/", "index, follow", true],
    ]));
    expect(sitemap).not.toContain(`${ORIGIN}/case/concept/kakuu-ramen/`);
    for (const p of pages) expect(p.canonical).toBe(`${ORIGIN}${p.path}`);
    const concept = pages.find((p) => p.path.startsWith("/case/concept/"))!;
    expect(concept.data.notice).toBe(CONCEPT_NOTICE);
    expect(concept.data).not.toHaveProperty("voice");
    const guide = pages.find((p) => p.path.startsWith("/guide/"))!;
    expect(guide.data.related).toEqual([
      { path: "/case/kakuu-bakery/", title: "架空の試験パン店のサイト制作" },
      { path: "/case/concept/kakuu-ramen/", title: "架空のラーメン店の自主制作", label: CONCEPT_LABEL },
    ]);
  });

  it("a case field the ledger does not allow is not published anywhere (the café: name, voice and picture withheld; its area allowed)", async () => {
    const { pages } = await publish(await repo());
    const cafe = pages.find((p) => p.path === "/case/kakuu-cafe/")!;
    expect(cafe.data.area).toBe("架空町");
    for (const f of ["shopName", "voice", "image", "imageAlt"]) expect(cafe.data, f).not.toHaveProperty(f);
    const all = JSON.stringify(pages);
    for (const v of ["架空の試験カフェ こもれび", "架空の声：許可の無い声", "/media/case-partial.webp"]) expect(all).not.toContain(v);
    // the bakery allowed everything, with evidence for its voice and number
    const bakery = pages.find((p) => p.path === "/case/kakuu-bakery/")!;
    expect(bakery.data).toMatchObject({ shopName: "架空の試験パン店 ひだまり", voice: "架空の声：更新が楽になりました", numbers: "架空の数字：更新 12 回／月", image: "/media/case-full.webp" });
  });

  it("a withheld value copied into another field stops the build (WITHHELD_VALUE_PUBLISHED)", async () => {
    const dir = await repo((fx) => {
      fx.case[1]!.title = "架空の試験カフェ こもれび のメニュー整理";
    });
    expect(await codeOf(publish(dir))).toBe("WITHHELD_VALUE_PUBLISHED");
  });

  it("a voice or a number allowed without its evidence stops the build", async () => {
    for (const f of ["voice", "numbers"] as const) {
      const dir = await repo((fx) => {
        delete fx.ledger.cases[fx.case[0]!.id]!.evidence[f];
      });
      expect(await codeOf(publish(dir)), f).toBe("EVIDENCE_MISSING");
    }
  });

  it("a case the ledger does not list is not published (CASE_NOT_PERMITTED); a hidden one needs no entry", async () => {
    const dir = await repo((fx) => {
      delete fx.ledger.cases[fx.case[1]!.id];
    });
    expect(await codeOf(publish(dir))).toBe("CASE_NOT_PERMITTED");
    const hidden = await repo((fx) => {
      delete fx.ledger.cases[fx.case[1]!.id];
      fx.case[1]!.visible = false;
    });
    expect(await codeOf(publish(hidden))).toBe("ok");
  });

  it("the concept type has no voice, result or robots field: content that adds one is refused", async () => {
    for (const extra of [{ voice: "架空の声" }, { robots: "index, follow" }, { numbers: "1" }]) {
      const dir = await repo((fx) => {
        Object.assign(fx.concept[0]!, extra);
      });
      expect(await codeOf(loadStudio(dir)), Object.keys(extra)[0]).toBe("CONTENT_INVALID");
    }
  });

  it("a concept picture's alt must say （自主制作）", async () => {
    const dir = await repo((fx) => {
      fx.concept[0]!.imageAlt = "架空のラーメン店のトップ画面";
    });
    expect(await codeOf(publish(dir))).toBe("CONCEPT_ALT_MARK_MISSING");
  });

  it("refuses: an unknown reference, a duplicate slug, a file not named by its id, a link or markup in text, a demo outside /works/", async () => {
    expect(await codeOf(publish(await repo((fx) => void (fx.guide[0]!.relatedCases = [studioId("case", "nope")]))))).toBe("REFERENCE_UNKNOWN");
    expect(await codeOf(loadStudio(await repo((fx) => void (fx.case[1]!.slug = fx.case[0]!.slug))))).toBe("CONTENT_SLUG_DUPLICATE");
    expect(await codeOf(loadStudio(await repo((fx) => void (fx.news[0]!.body = "詳しくは https://example.com へ")))))
      .toBe("CONTENT_INVALID");
    expect(await codeOf(loadStudio(await repo((fx) => void (fx.case[0]!.title = "<b>架空</b>"))))).toBe("CONTENT_INVALID");
    expect(await codeOf(loadStudio(await repo((fx) => void (fx.concept[0]!.demoPath = "https://example.com/"))))).toBe("CONTENT_INVALID");
    const dir = await repo();
    const n = `${studioId("news", "one")}.json`;
    writeFileSync(join(dir, "content/news", "renamed.json"), readFileSync(join(dir, "content/news", n)));
    rmSync(join(dir, "content/news", n));
    expect(await codeOf(loadStudio(dir))).toBe("CONTENT_FILE_NAME");
  });

  it("a missing or malformed ledger stops the build", async () => {
    const dir = await repo();
    writeFileSync(join(dir, LEDGER_PATH), JSON.stringify({ schema: "case_permissions_v1", cases: { x: {} } }));
    expect(await codeOf(readLedger(dir))).toBe("LEDGER_INVALID");
    rmSync(join(dir, LEDGER_PATH));
    expect(await codeOf(readLedger(dir))).toBe("LEDGER_MISSING");
  });
});

describe("studio pack: what a CMS change may touch (review gate 3)", () => {
  it("content and pictures only — never code, the ledger, the CI, the CMS configuration or the package files", () => {
    const ok = [`content/case/${studioId("case", "full")}.json`, `content/guide/${studioId("guide", "one")}.json`, "media/case-full.webp", "media/IMG_0001.JPG"];
    expect(checkCmsChange(ok)).toEqual([]);
    const bad = [LEDGER_PATH, "build.mjs", ".github/workflows/ci.yml", "package.json", "package-lock.json", "admin/config.yml", "cms/config.yml", "content/case/readable.json", "content/works/x.json", "media/x.svg", "media/../build.mjs", "app/page.tsx"];
    expect(checkCmsChange(bad)).toEqual(bad);
  });
});

describe("studio pack: the Sveltia configuration", () => {
  const backend = { repo: "fictional-owner/studio-site", branch: "cms-content" };
  it("one collection per studio collection, in its own folder; saves go to the CMS branch, not main", () => {
    const cfg = studioSveltiaConfig(backend);
    expect(cfg.backend.branch).toBe("cms-content");
    expect(cfg.collections.map((c) => [c.name, (c as { folder?: string }).folder])).toEqual(Object.values(STUDIO_COLLECTION_SPECS).map((s) => [s.id, s.path]));
  });
  it("no field for the ledger, robots, canonical, the concept notice or prices; pictures fitted in the browser", () => {
    const names = STUDIO_ENTRIES.flatMap((e) => e.fields.map((f) => f.name));
    for (const f of ["allow", "evidence", "permissions", "robots", "canonical", "notice", "label", "price", "priceDisplay"]) expect(names, f).not.toContain(f);
    const yaml = studioSveltiaYaml(backend);
    expect(yaml).not.toMatch(/permissions\//);
    expect(yaml).toMatch(/raster_image/);
    // a reference shows the referenced entry's title (the studio collections have no "name")
    expect(yaml).toContain('display_fields: ["title"]');
    expect(yaml).not.toContain('display_fields: ["name"]');
  });
});
