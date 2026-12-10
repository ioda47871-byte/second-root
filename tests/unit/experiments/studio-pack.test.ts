import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import { checkCmsChange, checkPublishedFiles, CONCEPT_LABEL, CONCEPT_NOTICE, entrySha256, LEDGER_PATH, loadStudio, MAX_ENTRY_BYTES, mediaShasOf, publicStudio, readLedger, StudioError } from "@/experiments/pages-cms/studio/studio-check";
import { checkGitRange } from "@/experiments/pages-cms/studio/cms-diff-check";
import { sveltiaConfigFor } from "@/experiments/pages-cms/sveltia-config";
import { STUDIO_ENTRIES, studioSveltiaConfig, studioSveltiaYaml } from "@/experiments/pages-cms/studio/studio-config";
import { studioFixture, studioId, writeStudioFixture, type StudioFixture } from "@/experiments/pages-cms/studio/studio-fixtures";
import { STUDIO_ADMIN_PATH, STUDIO_COLLECTION_SPECS } from "@/experiments/pages-cms/studio/studio-model";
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
const tmp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "sr-studio-")));
  temps.push(d);
  return d;
};
/**
 * A fictional repository. By default the owner re-approves after the change (the ledger's entry hashes follow the
 * changed cases), so a test reaches the check it is about; { stale: true } keeps the approval of the unchanged sample.
 */
async function repo(change?: (fx: StudioFixture) => void, o: { stale?: boolean } = {}) {
  const dir = tmp();
  const fx = studioFixture();
  change?.(fx);
  if (!o.stale) for (const c of fx.case) if (fx.ledger.cases[c.id]) fx.ledger.cases[c.id]!.entrySha256 = entrySha256(c);
  await writeStudioFixture(dir, fx);
  return dir;
}
async function publish(dir: string) {
  return publicStudio(await loadStudio(dir), await readLedger(dir), ORIGIN, await mediaShasOf(dir));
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
    for (const v of ["架空の試験カフェ こもれび", "架空の声：許可の無い声", "/media/case-partial.png"]) expect(all).not.toContain(v);
    // the withheld picture is not among the pictures the build may copy, so it gets no public URL
    expect((await publish(await repo())).media).toEqual(["/media/case-full.png", "/media/concept-one.png"]);
    // the bakery allowed everything, with evidence for its voice and number
    const bakery = pages.find((p) => p.path === "/case/kakuu-bakery/")!;
    expect(bakery.data).toMatchObject({ shopName: "架空の試験パン店 ひだまり", voice: "架空の声：更新が楽になりました", numbers: "架空の数字：更新 12 回／月", image: "/media/case-full.png" });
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
    const ok = [`content/case/${studioId("case", "full")}.json`, `content/guide/${studioId("guide", "one")}.json`, "media/case-full.png", "media/IMG_0001.JPG"];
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

describe("studio pack: the ledger is bound to the approved content (review #hwb26g S1)", () => {
  it("any edit of an approved case after approval stops the build until it is approved again (APPROVAL_STALE)", async () => {
    const edits: ((fx: StudioFixture) => void)[] = [
      (fx) => void (fx.case[0]!.voice = "架空の声：差し替えた声"),
      (fx) => void (fx.case[0]!.shopName = "架空の別の店"),
      (fx) => void (fx.case[1]!.title = "架空の試験カフェのメニュー整理（改）"),
      (fx) => void (fx.case[0]!.numbers = "架空の数字：更新 99 回／月"),
    ];
    for (const edit of edits) expect(await codeOf(publish(await repo(edit, { stale: true })))).toBe("APPROVAL_STALE");
    // re-approved (the owner records the new entry's SHA-256), it publishes
    expect(await codeOf(publish(await repo(edits[0])))).toBe("ok");
  });

  it("an approved picture whose bytes changed stops the build (IMAGE_APPROVAL_STALE); so does an allowed picture with no approved bytes", async () => {
    const replaced = await repo((fx) => void (fx.media["case-full.png"] = Buffer.from(fx.media["concept-one.png"]!)));
    expect(await codeOf(publish(replaced))).toBe("IMAGE_APPROVAL_STALE");
    const unhashed = await repo((fx) => void delete fx.ledger.cases[fx.case[0]!.id]!.imageSha256);
    expect(await codeOf(publish(unhashed))).toBe("IMAGE_APPROVAL_STALE");
    const missing = await repo((fx) => void delete fx.media["case-full.png"]);
    expect(await codeOf(publish(missing))).toBe("IMAGE_MISSING");
  });

  it("a hidden case's identifying values may not appear on any published page", async () => {
    const dir = await repo((fx) => {
      fx.case[1]!.visible = false;
      fx.guide[0]!.body = "試験用の本文です。架空の試験カフェ こもれび の例もあります。";
    });
    expect(await codeOf(publish(dir))).toBe("WITHHELD_VALUE_PUBLISHED");
  });

  it("the leak search compares normalised text (full-width, spaces, case)", async () => {
    for (const copy of ["架空の試験カフェ　こもれび", "架空の試験カフェこもれび", "架空の試験カフェ  こもれび"]) {
      const dir = await repo((fx) => void (fx.news[0]!.body = `お知らせ：${copy}`));
      expect(await codeOf(publish(dir)), copy).toBe("WITHHELD_VALUE_PUBLISHED");
    }
  });

  it("a page may only name pictures the build may copy; the built file list may hold no other picture", async () => {
    const dir = await repo((fx) => void (fx.guide[0]!.body = "画像 /media/case-partial.png を見てください"));
    expect(await codeOf(publish(dir))).toBe("PUBLISHED_MEDIA_NOT_ALLOWED");
    const { media } = await publish(await repo());
    expect(() => checkPublishedFiles(["index.html", "case/kakuu-bakery/index.html", "media/case-full.png", "media/concept-one.png"], media)).not.toThrow();
    expect(() => checkPublishedFiles(["media/case-full.png", "media/case-partial.png"], media)).toThrow(/PUBLISHED_MEDIA_NOT_ALLOWED/);
    expect(() => checkPublishedFiles(["media/og/case-partial.png"], media)).toThrow(/PUBLISHED_MEDIA_NOT_ALLOWED/);
  });
});

describe("studio pack: the loader (review #hwb26g T3)", () => {
  it("refuses a reserved slug, an impossible date, a symlink, a stray file and an oversized entry", async () => {
    expect(await codeOf(loadStudio(await repo((fx) => void (fx.case[0]!.slug = "concept"))))).toBe("CONTENT_SLUG_RESERVED");
    expect(await codeOf(loadStudio(await repo((fx) => void (fx.news[0]!.publishedAt = "2026-02-30"))))).toBe("CONTENT_INVALID");
    const link = await repo();
    symlinkSync(join(link, LEDGER_PATH), join(link, "content/news", `${studioId("news", "link")}.json`));
    expect(await codeOf(loadStudio(link))).toBe("CONTENT_NOT_A_FILE");
    const stray = await repo();
    writeFileSync(join(stray, "content/guide", "notes.txt"), "x");
    expect(await codeOf(loadStudio(stray))).toBe("CONTENT_UNEXPECTED_FILE");
    const big = await repo();
    const n = join(big, "content/news", `${studioId("news", "one")}.json`);
    writeFileSync(n, `${readFileSync(n, "utf8")}${" ".repeat(MAX_ENTRY_BYTES)}`);
    expect(await codeOf(loadStudio(big))).toBe("CONTENT_TOO_LARGE");
  });

  it("a missing folder is an empty collection; an unreadable one stops", async () => {
    const dir = await repo();
    rmSync(join(dir, "content/news"), { recursive: true });
    expect((await loadStudio(dir)).news).toEqual([]);
    if (process.getuid?.() === 0) return; // root reads any folder
    chmodSync(join(dir, "content/guide"), 0o000);
    try {
      expect(await codeOf(loadStudio(dir))).toBe("CONTENT_UNREADABLE");
    } finally {
      chmodSync(join(dir, "content/guide"), 0o755);
    }
  });
});

describe("studio pack: the admin page's place (owner 2026-12-10)", () => {
  it("is /cms/ — never the site's /admin (sales tool), /demo or /api", () => {
    expect(STUDIO_ADMIN_PATH).toBe("/cms/");
    for (const taken of ["/admin", "/demo", "/api"]) expect(STUDIO_ADMIN_PATH.startsWith(taken)).toBe(false);
  });
});

describe("studio pack: the git diff of a CMS change (review #hwb26g S2)", () => {
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();
  async function base() {
    const dir = await repo();
    writeFileSync(join(dir, "build.mjs"), "// fictional build\n");
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
    return { dir, sha: git(dir, "rev-parse", "HEAD") };
  }
  async function change(apply: (dir: string) => void | Promise<void>, afterAdd?: (dir: string) => void) {
    const b = await base();
    await apply(b.dir);
    git(b.dir, "add", "-A");
    afterAdd?.(b.dir);
    git(b.dir, "commit", "-q", "--allow-empty", "-m", "change");
    return checkGitRange(b.dir, b.sha, git(b.dir, "rev-parse", "HEAD"));
  }
  const entry = (dir: string) => join(dir, "content/news", `${studioId("news", "one")}.json`);

  it("passes content and clean pictures: an edited entry, a new entry, a new metadata-free picture, a deleted entry", async () => {
    expect(
      await change(async (dir) => {
        writeFileSync(entry(dir), JSON.stringify({ ...JSON.parse(readFileSync(entry(dir), "utf8")), title: "試験のお知らせ（改）" }));
        writeFileSync(join(dir, "content/news", `${studioId("news", "two")}.json`), JSON.stringify({ id: studioId("news", "two"), slug: "two", title: "試験", publishedAt: "2026-12-05" }));
        writeFileSync(join(dir, "media/new.png"), await sharp({ create: { width: 8, height: 8, channels: 3, background: "#808080" } }).png().toBuffer());
        rmSync(join(dir, "content/concept", `${studioId("concept", "one")}.json`));
      }),
    ).toEqual([]);
  });

  it("refuses code, the ledger, a rename out of the folder, a symlink, a submodule, an executable entry", async () => {
    expect((await change((dir) => writeFileSync(join(dir, "build.mjs"), "// changed\n"))).join()).toMatch(/build\.mjs: path not allowed/);
    expect((await change((dir) => writeFileSync(join(dir, LEDGER_PATH), "{}"))).join()).toMatch(/case-permissions\.json: path not allowed/);
    expect((await change((dir) => rmSync(join(dir, "build.mjs")))).join()).toMatch(/build\.mjs: path not allowed/);
    const moved = await change((dir) => {
      mkdirSync(join(dir, "scripts"));
      writeFileSync(join(dir, "scripts", `${studioId("news", "one")}.json`), readFileSync(entry(dir)));
      rmSync(entry(dir));
    });
    expect(moved.join()).toMatch(/path not allowed/);
    const link = await change((dir) => symlinkSync("../../build.mjs", join(dir, "content/news", `${studioId("news", "ln")}.json`)));
    expect(link.join()).toMatch(/mode 120000/);
    // (a gitlink entry added to the index after `git add -A`, which would drop it: its path has no folder)
    const sub = await change(
      () => undefined,
      (dir) => void git(dir, "update-index", "--add", "--cacheinfo", `160000,${git(dir, "rev-parse", "HEAD")},content/news/${studioId("news", "sub")}.json`),
    );
    expect(sub.join()).toMatch(/mode 160000/);
    const exec = await change((dir) => chmodSync(entry(dir), 0o755));
    expect(exec.join()).toMatch(/mode 100755/);
  });

  it("refuses an oversized entry, a non-object entry, a picture whose bytes are not its extension, a picture with EXIF / GPS", async () => {
    expect((await change((dir) => writeFileSync(entry(dir), `{"x":"${"a".repeat(MAX_ENTRY_BYTES)}"}`))).join()).toMatch(/entry over/);
    expect((await change((dir) => writeFileSync(entry(dir), "[1,2]"))).join()).toMatch(/not a JSON object/);
    const jpegAsPng = await change(async (dir) => writeFileSync(join(dir, "media/fake.png"), await sharp({ create: { width: 8, height: 8, channels: 3, background: "#808080" } }).jpeg().toBuffer()));
    expect(jpegAsPng.join()).toMatch(/bytes are not png \(jpeg\)/);
    const gps = await change(async (dir) =>
      writeFileSync(
        join(dir, "media/phone.jpg"),
        await sharp({ create: { width: 8, height: 8, channels: 3, background: "#808080" } })
          .jpeg()
          .withExif({ IFD0: { Make: "Fictional" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "35/1 0/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "139/1 0/1 0/1" } })
          .toBuffer(),
      ),
    );
    expect(gps.join()).toMatch(/still carries metadata \(EXIF, GPS/);
  });

  it("refuses ranges that are not full commit ids", async () => {
    await expect(checkGitRange(tmp(), "HEAD~1", "HEAD")).rejects.toThrow(/not a full commit id/);
  });
});

describe("studio pack: dates are picked in Japan time (date fix, owner 2026-12-10)", () => {
  it("every date field of every collection: date only, YYYY-MM-DD, input_timezone Asia/Tokyo; nothing else in the configuration changes", () => {
    const cfg = studioSveltiaConfig({ repo: "fictional-owner/studio-site", branch: "cms-content" }) as unknown as { collections: { name: string; fields: Record<string, unknown>[] }[] };
    const dates = cfg.collections.flatMap((c) => c.fields.filter((f) => f.widget === "datetime").map((f) => [c.name, f.name, f.type, f.format, f.input_timezone]));
    expect(dates).toEqual([
      ["case", "publishedAt", "date", "YYYY-MM-DD", "Asia/Tokyo"],
      ["guide", "publishedAt", "date", "YYYY-MM-DD", "Asia/Tokyo"],
      ["guide", "updatedAt", "date", "YYYY-MM-DD", "Asia/Tokyo"],
      ["news", "publishedAt", "date", "YYYY-MM-DD", "Asia/Tokyo"],
    ]);
    // only input_timezone differs from the shared mapping
    const shared = sveltiaConfigFor(STUDIO_ENTRIES, { repo: "fictional-owner/studio-site", branch: "cms-content" }) as unknown as typeof cfg;
    const strip = (x: typeof cfg) => JSON.stringify(x.collections.map((c) => c.fields.map((f) => ({ ...f, input_timezone: undefined }))));
    expect(strip(cfg)).toBe(strip(shared));
  });
});
