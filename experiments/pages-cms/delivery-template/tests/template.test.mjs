// The delivery repository's own tests (node --test). Each test works on a copy of this repository in a temporary
// folder (node_modules linked), so the repository itself is never changed. SYNTHETIC pictures only.
//
//   - the sample builds; a changed .pages.yml is refused
//   - content in the shapes Pages CMS saves (its source, read 2026-11-27: lib/schema.ts deepMap / sanitizeObject —
//     keys in the configuration's order, keys outside the configuration dropped, "" / null / empty lists and objects
//     removed; fields/core/uuid: crypto.randomUUID(); reference: the referenced entry's value, here its id)
//   - a stopped build keeps the last good dist/
//   - phone photos: a full-size JPEG with an EXIF orientation and GPS is fitted, upright and without metadata; a 48 MP
//     JPEG is fitted; a HEIC renamed .jpg stops with the HEIC advice; protected bytes are never changed
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";
import { register } from "tsx/esm/api";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-12-01";
register();
const { build, explain } = await import(pathToFileURL(join(ROOT, "build.mjs")).href);
const site = (name) => import(pathToFileURL(join(ROOT, "site", name)).href);
const { cmsSchema, pagesConfig, pagesYaml } = await site("pages-config.ts");
const { SHOP_SITES } = await site("shop-site.ts");
const { writeFixture, q1Fixtures, entryId } = await site("fixtures.ts");
// trade generalisation step 1: fixture menu ids are UUIDs (entryId); the file name is the id
const M = (key) => entryId("menu", key);
const { PHOTO_LIMITS } = await site("photos.ts");

/**
 * The exported repository's trade, and what this test EXPECTS of it — written here by hand, not read from the generator
 * (2026-12-10, trade test generalisation F1: the tests chose content/works for every trade, so a bakery or café
 * repository failed six tests on a missing folder and those scenarios never ran for them). A trade not in this table,
 * or a generator whose configuration disagrees with it, fails; an empty collection fails.
 *   name         the fixed shop name the page shows
 *   collection   the main collection with photos (content/<…>)
 *   photo        "photos" (a list of { image, role, imageKind }) or "image" (one picture per entry, its imageKind beside it)
 *   title        the field the page shows as the entry's <h3>
 *   provenanceB  the sample ships a B (shop-provided) photo index, content/photo-provenance.json
 *   seoWorks     a page per shown work (auto's SEO step 1)
 *   ids          the collections whose id is Pages CMS's uuid field, with how many entries the sample has (review
 *                #hwb26g T2: a missing folder or a collection without the uuid field fails, never skips)
 */
const TRADES = {
  auto: { name: "架空のカーケア工房 そらいろ", collection: "content/works", photo: "photos", title: "vehicle", provenanceB: true, seoWorks: true, ids: { works: 10 } },
  bakery: { name: "架空のパン屋 こむぎ舎", collection: "content/menu", photo: "image", title: "name", provenanceB: false, seoWorks: false, ids: { menu: 10, categories: 3 } },
  cafe: { name: "架空のカフェ 木洩れ日珈琲", collection: "content/menu", photo: "image", title: "name", provenanceB: false, seoWorks: false, ids: { menu: 10, categories: 3 } },
};
const SITE_ID = JSON.parse(await readFile(join(ROOT, "site.config.json"), "utf8")).site;
const T = TRADES[SITE_ID];
if (!T) throw new Error(`template.test.mjs: no expectations for the site "${SITE_ID}" — add it to TRADES`);
const photosOf = (entry) => (T.photo === "photos" ? (entry.photos ?? []).map((p) => p.image) : entry.image ? [entry.image] : []);
const withPhoto = (entry, image, extra = {}) => (T.photo === "photos" ? { ...entry, photos: [{ image, ...extra }] } : { ...entry, image, ...extra });
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const temps = [];
after(async () => {
  for (const d of temps) await rm(d, { recursive: true, force: true });
});
async function copyRepo() {
  const base = await mkdtemp(join(tmpdir(), "shop-site-test-"));
  temps.push(base);
  const dir = join(base, "repo");
  await cp(ROOT, dir, { recursive: true, filter: (src) => !/^[/\\]?(node_modules|dist|\.build)([/\\]|$)/.test(src.slice(ROOT.length)) });
  await symlink(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  return dir;
}
const sha = (b) => createHash("sha256").update(b).digest("hex");
const readJson = async (p) => JSON.parse(await readFile(p, "utf8"));
const writeJson = (p, v) => writeFile(p, `${JSON.stringify(v, null, 2)}\n`);
const codeOf = (p) => p.then(
  () => "ok",
  (e) => e?.code ?? String(e),
);
const config = async (dir) => {
  const id = (await readJson(join(dir, "site.config.json"))).site;
  const s = SHOP_SITES.find((x) => x.id === id);
  return pagesConfig(cmsSchema(s.profile));
};

/** What Pages CMS writes for an entry: configured keys only, in their order, empty values removed. */
const empty = (v) => v == null || v === "" || (Array.isArray(v) && v.length === 0) || (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);
function savedAs(value, fields) {
  const out = {};
  for (const f of fields) {
    let v = value?.[f.name];
    if (f.list) v = Array.isArray(v) ? v.map((x) => (f.type === "object" ? savedAs(x, f.fields) : x)).filter((x) => !empty(x)) : undefined;
    else if (f.type === "object") v = v ? savedAs(v, f.fields) : undefined;
    if (!empty(v)) out[f.name] = v;
  }
  return out;
}
/** Rewrites every content file of <dir> as Pages CMS would save it. Returns how many keys were dropped. */
async function saveAllAsPagesCms(dir) {
  const cfg = await config(dir);
  let dropped = 0;
  for (const entry of cfg.content) {
    const files = entry.type === "file" ? [join(dir, entry.path)] : (await readdir(join(dir, entry.path)).catch(() => [])).filter((n) => n.endsWith(".json")).map((n) => join(dir, entry.path, n));
    for (const file of files) {
      const before = await readJson(file);
      const after = savedAs(before, entry.fields);
      dropped += JSON.stringify(before).length - JSON.stringify(after).length > 0 ? 1 : 0;
      await writeJson(file, after);
    }
  }
  return dropped;
}
async function snapshot(dir) {
  const out = {};
  const walk = async (d, rel = "") => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      if (e.isDirectory()) await walk(join(d, e.name), `${rel}${e.name}/`);
      else out[`${rel}${e.name}`] = sha(await readFile(join(d, e.name)));
    }
  };
  await walk(join(dir, "dist"));
  return out;
}
const noise = (w, h) => sharp({ create: { width: w, height: h, channels: 3, noise: { type: "gaussian", mean: 128, sigma: 50 } } });
// the first SHOWN work (Issue #380, 2026-11-28: a delivered repository also holds the customer's own entries, which may
// be hidden — a test that changes a hidden entry's photo would see nothing change on the page)
// (F1: the first shown entry WITH a photo of the trade's main collection; none — an empty or photo-less collection —
// fails the test instead of skipping a scenario)
const entryFiles = async (dir) => {
  const names = (await readdir(join(dir, T.collection))).filter((x) => x.endsWith(".json")).sort();
  if (names.length === 0) throw new Error(`${T.collection} is empty`);
  return names.map((n) => join(dir, T.collection, n));
};
const shownWithPhotos = async (dir) => {
  const out = [];
  for (const p of await entryFiles(dir)) {
    const e = await readJson(p);
    if (e.visible !== false && photosOf(e).length > 0) out.push(p);
  }
  return out;
};
const firstWork = async (dir) => {
  const [p] = await shownWithPhotos(dir);
  if (!p) throw new Error(`no shown entry with a photo in ${T.collection}`);
  return p;
};

test("the trade's expectations match the exported repository (main collection, photo field, title field)", async () => {
  const cfg = await config(ROOT);
  const main = cfg.content.find((c) => c.path === T.collection);
  assert.ok(main, `${T.collection} is a collection of the generated .pages.yml`);
  assert.equal(main.type, "collection");
  assert.ok(main.fields.some((f) => f.name === T.photo), `${T.collection} has the ${T.photo} field`);
  assert.ok(main.fields.some((f) => f.name === T.title), `${T.collection} has the ${T.title} field`);
  assert.ok((await shownWithPhotos(ROOT)).length >= 2, "the sample has at least two shown entries with a photo");
  assert.equal(Boolean(SHOP_SITES.find((s) => s.id === SITE_ID).seo), T.seoWorks);
});

test("ids as Pages CMS requires: every entry of a collection with a uuid id field has a UUID id, unique, its file named by it; references point at existing entries", async () => {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const cfg = await config(ROOT);
  const collections = cfg.content.filter((x) => x.type === "collection");
  // the expected collections (TRADES) carry the uuid id field and exactly the sample's entries; no other collection
  // has entries without being expected (a folder that cannot be read fails the test)
  const ids = {};
  for (const c of collections) {
    const names = (await readdir(join(ROOT, c.path))).filter((n) => n.endsWith(".json"));
    const expected = T.ids[c.name];
    if (expected === undefined) {
      assert.equal(names.length, 0, `${c.path}: entries in a collection TRADES does not expect`);
      continue;
    }
    assert.equal(c.fields.find((f) => f.name === "id")?.type, "uuid", `${c.path}: the id is Pages CMS's uuid field`);
    assert.equal(names.length, expected, `${c.path}: ${expected} entries`);
    ids[c.name] = new Set();
    for (const n of names) {
      const e = await readJson(join(ROOT, c.path, n));
      assert.match(e.id, UUID, `${c.path}/${n}: id is a UUID`);
      assert.equal(n, `${e.id}.json`, `${c.path}/${n}: the file is named by its id`);
      assert.ok(!ids[c.name].has(e.id), `${c.path}: ${e.id} is unique`);
      ids[c.name].add(e.id);
    }
  }
  for (const name of Object.keys(T.ids)) assert.ok(ids[name], `the expected collection ${name} is in .pages.yml`);
  let refs = 0;
  for (const c of collections)
    for (const f of c.fields.filter((x) => x.type === "reference"))
      for (const n of (await readdir(join(ROOT, c.path))).filter((x) => x.endsWith(".json"))) {
        const v = (await readJson(join(ROOT, c.path, n)))[f.name];
        assert.ok(v !== undefined, `${c.path}/${n}: ${f.name} is set`);
        assert.ok(ids[f.options.collection]?.has(v), `${c.path}/${n}: ${f.name} ${v} is an existing ${f.options.collection} id`);
        refs++;
      }
  if (T.photo === "image") assert.equal(refs, T.ids.menu, "every menu item's category was checked");
});

test("image classes (one picture per entry): the three values build; the earlier value \"shop\" is still read as the shop's own photo (customer_cms), but it is not an option, so re-saving in the CMS asks for one of the three", async () => {
  const cfg = await config(ROOT);
  if (T.photo !== "image") {
    // a work's photos have no class select (their class is decided by the photo's bytes, #383): nothing to re-save
    const photos = cfg.content.find((c) => c.path === T.collection).fields.find((f) => f.name === T.photo);
    assert.ok(!(photos.fields ?? []).some((f) => f.name === "imageKind"), "a work photo has no imageKind field in .pages.yml");
    return;
  }
  const options = cfg.content.find((c) => c.path === T.collection).fields.find((f) => f.name === "imageKind").options.values.map((v) => v.name);
  assert.deepEqual(options, ["generated", "shop_provided", "customer_cms"]);
  assert.ok(!options.includes("shop"));
  const dir = await copyRepo();
  const work = await firstWork(dir);
  const saved = await readJson(work);
  for (const kind of ["customer_cms", "shop"]) {
    await writeJson(work, { ...saved, imageKind: kind });
    await build({ root: dir, today: TODAY });
    const html = await readFile(join(dir, "dist", "index.html"), "utf8");
    // the shop's own photo carries no 「イメージ」 caption (only generated material does)
    const h3 = html.indexOf(`<h3>${saved.name}</h3>`);
    assert.ok(h3 > 0, `${kind}: the item is shown`);
    const item = html.slice(html.lastIndexOf("<li", h3), h3);
    assert.doesNotMatch(item, /<figcaption class="cap">イメージ<\/figcaption>/, `${kind}: no イメージ caption`);
  }
  // an unknown class is refused and dist/ stays
  const good = await snapshot(dir);
  await writeJson(work, { ...saved, imageKind: "unknown_kind" });
  assert.equal(await codeOf(build({ root: dir, today: TODAY })), "CONTENT_INVALID");
  assert.deepEqual(await snapshot(dir), good);
});

test("the sample builds: the shop's page, its pictures, no script; a changed .pages.yml is refused", async () => {
  const dir = await copyRepo();
  const r = await build({ root: dir, today: TODAY });
  const html = await readFile(join(dir, "dist", "index.html"), "utf8");
  assert.match(html, new RegExp(escapeRe(T.name)));
  assert.doesNotMatch(html, /<script|https?:\/\//i);
  assert.ok(r.media.length > 0);
  // SEO (indexing "off", the default): a page per shown work, every page noindex, nofollow; robots.txt never
  // disallows; X-Robots-Tag for every file; no sitemap; a 404 page (Cloudflare Pages then answers 404, not the top page)
  const cfg = await readJson(join(dir, "site.config.json"));
  const shopSite = SHOP_SITES.find((s) => s.id === cfg.site);
  if (shopSite.seo) {
    assert.equal((cfg.seo ?? { indexing: "off" }).indexing, "off");
    const dist = (rel) => readFile(join(dir, "dist", rel), "utf8");
    assert.equal(await dist("robots.txt"), "User-agent: *\nAllow: /\n");
    const headers = await dist("_headers");
    assert.match(headers, /^\/\*\n  Content-Security-Policy: default-src 'none'; [^\n]*frame-ancestors 'none'\n  X-Robots-Tag: noindex, nofollow\n/);
    assert.match(headers, /\/admin\/\*\n  ! Content-Security-Policy\n/);
    await assert.rejects(readFile(join(dir, "dist", "sitemap.xml")));
    assert.match(await dist("404.html"), /noindex/);
    for (const n of (await readdir(join(dir, "content", "works"))).filter((x) => x.endsWith(".json"))) {
      const w = await readJson(join(dir, "content", "works", n));
      const page = readFile(join(dir, "dist", "works", w.id, "index.html"), "utf8");
      if (w.visible === false) await assert.rejects(page);
      else {
        assert.match(await page, /<meta name="robots" content="noindex, nofollow">/);
        assert.match(html, new RegExp(`href="/works/${w.id}/"`));
      }
    }
    // the fictional demo refuses indexing "on"; the build stops and dist/ stays
    const before = await snapshot(dir);
    await writeJson(join(dir, "site.config.json"), { ...cfg, seo: { indexing: "on" } });
    assert.equal(await codeOf(build({ root: dir, today: TODAY })), "SEO_FICTIONAL_SITE");
    assert.deepEqual(await snapshot(dir), before);
    // Cloudflare Web Analytics without the customer's consent is refused; dist/ stays
    await writeJson(join(dir, "site.config.json"), { ...cfg, analytics: { cloudflare: { consent: false } } });
    assert.equal(await codeOf(build({ root: dir, today: TODAY })), "ANALYTICS_CONSENT_MISSING");
    assert.deepEqual(await snapshot(dir), before);
    await writeJson(join(dir, "site.config.json"), cfg);
    // the pre-publication SEO check runs on every build: the address turned off but typed into 営業時間の補足 is found,
    // the build stops with a Japanese message and dist/ stays
    if (shopSite.profile.addressPrivacy) {
      const shopFile = join(dir, "content", "shop.json");
      const shop = await readJson(shopFile);
      await writeJson(shopFile, { ...shop, addressPublic: false, hoursNote: `場所は${shop.address}です` });
      const err = await build({ root: dir, today: TODAY }).catch((e) => e);
      assert.equal(err.code, "SEO_CHECK_FAILED");
      assert.match(err.message, /非公開にした住所が公開のファイルに入っています/);
      assert.deepEqual(await snapshot(dir), before);
      await writeJson(shopFile, { ...shop, addressPublic: false });
      await build({ root: dir, today: TODAY });
      assert.doesNotMatch(await readFile(join(dir, "dist", "index.html"), "utf8"), new RegExp(shop.address.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      await writeJson(shopFile, shop);
    }
  }
  await writeFile(join(dir, ".pages.yml"), `${await readFile(join(dir, ".pages.yml"), "utf8")}# edited\n`);
  assert.equal(await codeOf(build({ root: dir, today: TODAY })), "PAGES_YML_CHANGED");
});

test("content as Pages CMS saves it (keys in order, keys outside .pages.yml dropped, empty values removed) builds the same page", async () => {
  const dir = await copyRepo();
  await build({ root: dir, today: TODAY });
  const before = await readFile(join(dir, "dist", "index.html"), "utf8");
  const dropped = await saveAllAsPagesCms(dir);
  assert.ok(dropped > 0, "the sample has values Pages CMS would drop (empty descriptions, the photo class)");
  await build({ root: dir, today: TODAY });
  assert.equal(await readFile(join(dir, "dist", "index.html"), "utf8"), before);
  if (T.photo === "photos") {
    // the shop-provided (B) photo's class was dropped with the entry's imageKind: it stays B by its bytes (#383 Low)
    for (const p of await entryFiles(dir)) for (const ph of (await readJson(p)).photos) assert.equal(ph.imageKind, undefined);
  } else {
    // one picture per entry: its imageKind is a field of .pages.yml (a select), so Pages CMS keeps it — and every value
    // the sample uses must be one of the select's options, or Pages CMS refuses the save ("Invalid option"; F2, 1b)
    const field = (await config(dir)).content.find((c) => c.path === T.collection).fields.find((f) => f.name === "imageKind");
    const options = field.options.values.map((v) => v.name);
    for (const p of await entryFiles(dir)) {
      const kind = (await readJson(p)).imageKind;
      if (kind !== undefined) assert.ok(options.includes(kind), `${p}: imageKind "${kind}" is one of ${options.join(", ")}`);
    }
  }
});

test("a new entry as Pages CMS creates it: a crypto.randomUUID() id and file name, defaults written, empty optionals absent", async () => {
  const dir = await copyRepo();
  const id = randomUUID();
  const first = await readJson(await firstWork(dir));
  const photo = photosOf(first)[0];
  // what Pages CMS writes for a new entry of the trade (only the fields the editor fills; the rest are the defaults)
  const fresh =
    T.photo === "photos"
      ? { id, vehicle: "架空車 新規", service: "手洗い洗車", photos: [{ image: photo, role: "other" }], visible: true, displayOrder: 0 }
      : // the same picture again: the editor gives it the same class (the build refuses one picture shown as two
        // classes, CONTENT_PHOTO_CLASS_MIXED); Pages CMS writes the select's value, so imageKind is always present
        { id, name: "架空車 新規", category: first.category, image: photo, imageKind: first.imageKind ?? "generated", visible: true, displayOrder: 0 };
  const file = join(dir, T.collection, `${id}.json`);
  await writeJson(file, fresh);
  await build({ root: dir, today: TODAY });
  assert.match(await readFile(join(dir, "dist", "index.html"), "utf8"), /<h3>架空車 新規<\/h3>/);
  // an empty optional saved as null (Pages CMS removes nulls; if one arrived, the build refuses it and keeps dist/)
  const snap = await snapshot(dir);
  await writeJson(file, T.photo === "photos" ? { id, vehicle: "架空車 新規", service: "手洗い洗車", description: null, photos: [{ image: photo }] } : { id, name: "架空車 新規", category: first.category, description: null, image: photo });
  assert.equal(await codeOf(build({ root: dir, today: TODAY })), "CONTENT_INVALID");
  assert.deepEqual(await snapshot(dir), snap);
});

test("reference and string lists (the bakery's page code): a category reference is the category's id; an unknown one is refused", async () => {
  const dir = await copyRepo();
  await rm(join(dir, "content"), { recursive: true, force: true });
  await rm(join(dir, "media"), { recursive: true, force: true });
  await writeFixture(dir, q1Fixtures()["trade-extensions"]);
  const bakery = SHOP_SITES.find((s) => s.id === "bakery");
  await writeJson(join(dir, "site.config.json"), { site: "bakery" });
  // (an opted-in repository's Sveltia admin page belongs to the other site: PR #396 review M1)
  await rm(join(dir, "admin"), { recursive: true, force: true });
  await writeFile(join(dir, ".pages.yml"), pagesYaml({ extensions: bakery.profile.extensions }));
  await saveAllAsPagesCms(dir);
  const item = join(dir, "content", "menu", `${M("item-1")}.json`);
  const saved = await readJson(item);
  assert.equal(typeof saved.category, "string");
  assert.ok(Array.isArray(saved.allergens));
  await build({ root: dir, today: TODAY });
  await writeJson(item, { ...saved, category: randomUUID() });
  assert.equal(await codeOf(build({ root: dir, today: TODAY })), "CONTENT_UNKNOWN_CATEGORY");
});

test("a stopped build keeps the last good dist/ byte for byte (broken JSON, a missing photo); repaired, it builds again", async () => {
  const dir = await copyRepo();
  await build({ root: dir, today: TODAY });
  const good = await snapshot(dir);
  const work = await firstWork(dir);
  const text = await readFile(work);
  await writeFile(work, '{"id":"half');
  assert.equal(await codeOf(build({ root: dir, today: TODAY })), "CONTENT_INVALID");
  assert.deepEqual(await snapshot(dir), good);
  await writeFile(work, text);
  const photo = join(dir, photosOf(await readJson(work))[0]);
  const bytes = await readFile(photo);
  await rm(photo);
  assert.equal(await codeOf(build({ root: dir, today: TODAY })), "CONTENT_PHOTO_MISSING");
  assert.deepEqual(await snapshot(dir), good);
  await writeFile(photo, bytes);
  await build({ root: dir, today: TODAY });
  assert.deepEqual(await snapshot(dir), good);
});

test("phone photos: a full-size JPEG (EXIF orientation 6, GPS) and a 48 MP JPEG are fitted, upright, without metadata; the repository keeps the originals", async () => {
  const dir = await copyRepo();
  const big = await noise(4032, 3024)
    .jpeg({ quality: 95 })
    .withExif({ IFD0: { Make: "Fictional", Model: "Test" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "35/1 0/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "139/1 0/1 0/1" } })
    .withMetadata({ orientation: 6 })
    .toBuffer();
  const meta = await sharp(big).metadata();
  assert.equal(meta.orientation, 6);
  assert.ok(meta.exif);
  assert.ok(big.length > PHOTO_LIMITS.bytes, `the synthetic phone JPEG is over the limit (${big.length} bytes)`);
  const huge = await noise(8064, 6048).jpeg({ quality: 80 }).toBuffer();
  await writeFile(join(dir, "media", "IMG_0001.JPG"), big);
  await writeFile(join(dir, "media", "IMG_0002.JPG"), huge);
  if (T.photo === "photos") {
    const work = await firstWork(dir);
    await writeJson(work, { ...(await readJson(work)), photos: [{ image: "/media/IMG_0001.JPG", role: "before" }, { image: "/media/IMG_0002.JPG", role: "after" }] });
  } else {
    // one picture per entry: the two phone photos go to the first two shown entries with a photo
    const [a, b] = await shownWithPhotos(dir);
    await writeJson(a, withPhoto(await readJson(a), "/media/IMG_0001.JPG"));
    await writeJson(b, withPhoto(await readJson(b), "/media/IMG_0002.JPG"));
  }
  const r = await build({ root: dir, today: TODAY });
  const out1 = await readFile(join(dir, "dist", "media", "IMG_0001.JPG"));
  const m1 = await sharp(out1).metadata();
  assert.deepEqual([m1.format, m1.width, m1.height, m1.orientation, m1.exif], ["jpeg", 1920, 2560, undefined, undefined]);
  assert.ok(out1.length <= PHOTO_LIMITS.bytes);
  const m2 = await sharp(await readFile(join(dir, "dist", "media", "IMG_0002.JPG"))).metadata();
  assert.deepEqual([m2.width, m2.height], [2560, 1920]);
  assert.equal(sha(await readFile(join(dir, "media", "IMG_0001.JPG"))), sha(big));
  assert.deepEqual(r.photos.filter((p) => p.file.startsWith("IMG_")).map((p) => p.action), ["fitted", "fitted"]);
});

test("a HEIC renamed .jpg stops the build with the HEIC advice; protected bytes (B index, generated record) are never changed", async () => {
  const dir = await copyRepo();
  const box = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(4), Buffer.from("mif1heic"), Buffer.alloc(3 * 1024 * 1024)]);
  await writeFile(join(dir, "media", "IMG_0003.jpg"), box);
  const work = await firstWork(dir);
  const saved = await readJson(work);
  await writeJson(work, withPhoto(saved, "/media/IMG_0003.jpg"));
  const err = await build({ root: dir, today: TODAY }).then(() => null, (e) => e);
  assert.equal(err?.code, "CONTENT_PHOTO_HEIC");
  assert.match(await explain(err, dir), /互換性優先/);
  await writeJson(work, saved);
  if (T.provenanceB) {
    // the B photo keeps its bytes in dist/
    const index = await readJson(join(dir, "content", "photo-provenance.json"));
    assert.ok(index.b.length > 0, "the sample's B index lists a photo");
    await build({ root: dir, today: TODAY });
    const shas = await Promise.all((await readdir(join(dir, "dist", "media"))).map(async (n) => sha(await readFile(join(dir, "dist", "media", n)))));
    for (const b of index.b) assert.ok(shas.includes(b.sha256), "the B photo is published unchanged");
  } else {
    await assert.rejects(readFile(join(dir, "content", "photo-provenance.json")), "this trade's sample ships no B index (TRADES says so)");
    await build({ root: dir, today: TODAY });
  }
  // a customer photo that is a delivered generated material is still caught (its bytes were not re-encoded first).
  // One picture per entry: the entry is marked a customer photo (customer_cms) first, as an editor relabelling it would.
  const photoFile = photosOf(saved)[0].replace(/^\/media\//, "");
  const bytes = await readFile(join(dir, "media", photoFile));
  await writeJson(join(dir, "content", "generated-materials.json"), { schema: "generated_materials_v1", files: [{ file: photoFile, sha256: sha(bytes) }] });
  if (T.photo === "image") {
    // the control: the same delivered generated picture, still labelled generated, builds
    await writeJson(work, { ...saved, imageKind: "generated" });
    assert.equal(await codeOf(build({ root: dir, today: TODAY })), "ok");
    await writeJson(work, { ...saved, imageKind: "customer_cms" });
  }
  assert.equal(await codeOf(build({ root: dir, today: TODAY })), "CONTENT_GENERATED_AS_SHOP");
});

test("Sveltia CMS (optional, Issue #380 PoC): admin/config.yml must be the generated one and is published at /admin only when configured; at least one CMS config", async () => {
  const { sveltiaYaml, sveltiaAdminHtml } = await site("sveltia-config.ts");
  const dir = await copyRepo();
  // start without Sveltia whatever the repository was exported with (PR #396 review M1)
  const cfg = await readJson(join(dir, "site.config.json"));
  delete cfg.sveltia;
  await writeJson(join(dir, "site.config.json"), cfg);
  await rm(join(dir, "admin"), { recursive: true, force: true });
  const siteId = cfg.site;
  const s = SHOP_SITES.find((x) => x.id === siteId);
  const schema = cmsSchema(s.profile);
  const backend = { repo: "fictional-owner/shop-site", branch: "main" };
  await mkdir(join(dir, "admin"), { recursive: true });
  await writeFile(join(dir, "admin", "index.html"), sveltiaAdminHtml(backend));
  // an admin config the site has not opted into is refused
  await writeFile(join(dir, "admin", "config.yml"), sveltiaYaml(schema, backend));
  assert.equal(await codeOf(build({ root: dir, today: TODAY })), "SVELTIA_CONFIG_CHANGED");
  // opted in: published at /admin; the shop page does not link to it
  await writeJson(join(dir, "site.config.json"), { ...cfg, sveltia: backend });
  await build({ root: dir, today: TODAY });
  assert.equal(await readFile(join(dir, "dist", "admin", "config.yml"), "utf8"), sveltiaYaml(schema, backend));
  assert.equal(await readFile(join(dir, "dist", "admin", "index.html"), "utf8"), sveltiaAdminHtml(backend));
  assert.match(sveltiaAdminHtml(backend), /integrity="sha384-[A-Za-z0-9+/=]+" crossorigin="anonymous"/);
  assert.doesNotMatch(await readFile(join(dir, "dist", "index.html"), "utf8"), /admin/);
  const good = await snapshot(dir);
  // an edited admin config is refused and the last good dist/ stays
  await writeFile(join(dir, "admin", "config.yml"), `${sveltiaYaml(schema, backend)}# edited\n`);
  assert.equal(await codeOf(build({ root: dir, today: TODAY })), "SVELTIA_CONFIG_CHANGED");
  assert.deepEqual(await snapshot(dir), good);
  // Sveltia alone (no .pages.yml) builds; no CMS config at all is refused
  await writeFile(join(dir, "admin", "config.yml"), sveltiaYaml(schema, backend));
  await rm(join(dir, ".pages.yml"));
  await build({ root: dir, today: TODAY });
  await rm(join(dir, "admin"), { recursive: true });
  await writeJson(join(dir, "site.config.json"), cfg);
  assert.equal(await codeOf(build({ root: dir, today: TODAY })), "NO_CMS_CONFIG");
});
