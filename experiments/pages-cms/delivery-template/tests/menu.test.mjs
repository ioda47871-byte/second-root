// The delivery repository's own tests (node --test) for a shop with a menu; the export writes them as
// tests/template.test.mjs. Each test works on a copy of this repository in a temporary folder (node_modules linked).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { register } from "tsx/esm/api";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-12-01";
register();
const { build } = await import(pathToFileURL(join(ROOT, "build.mjs")).href);
const { cmsSchema, pagesConfig } = await import(pathToFileURL(join(ROOT, "site", "pages-config.ts")).href);
const { SHOP_SITES } = await import(pathToFileURL(join(ROOT, "site", "shop-site.ts")).href);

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
const readJson = async (p) => JSON.parse(await readFile(p, "utf8"));
const writeJson = (p, v) => writeFile(p, `${JSON.stringify(v, null, 2)}\n`);
const codeOf = (p) => p.then(
  () => "ok",
  (e) => e?.code ?? String(e),
);
/** What Pages CMS writes for an entry: configured keys only, in their order, empty values removed. */
const empty = (v) => v == null || v === "" || (typeof v === "object" && Object.keys(v).length === 0);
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
const firstItem = async (dir) => join(dir, "content", "menu", (await readdir(join(dir, "content", "menu"))).filter((n) => n.endsWith(".json")).sort()[0]);

test("the sample builds: this repository's one shop, its pictures, no script; a changed .pages.yml is refused", async () => {
  const dir = await copyRepo();
  const r = await build({ root: dir, today: TODAY });
  const html = await readFile(join(dir, "dist", "index.html"), "utf8");
  assert.equal(SHOP_SITES.length, 1);
  assert.ok(html.includes(SHOP_SITES[0].profile.fixedName));
  assert.doesNotMatch(html, /<script|https?:\/\//i);
  assert.ok(r.media.length > 0);
  await writeFile(join(dir, ".pages.yml"), `${await readFile(join(dir, ".pages.yml"), "utf8")}# edited\n`);
  assert.equal(await codeOf(build({ root: dir, today: TODAY })), "PAGES_YML_CHANGED");
});

test("content as Pages CMS saves it (string lists too, when the shop has them) builds the same page", async () => {
  const dir = await copyRepo();
  const profile = SHOP_SITES[0].profile;
  if (profile.extensions.includes("allergens")) await writeJson(await firstItem(dir), { ...(await readJson(await firstItem(dir))), allergens: ["小麦", "乳"] });
  await build({ root: dir, today: TODAY });
  const before = await readFile(join(dir, "dist", "index.html"), "utf8");
  if (profile.extensions.includes("allergens")) assert.match(before, /小麦/);
  for (const entry of pagesConfig(cmsSchema(profile)).content) {
    const files = entry.type === "file" ? [join(dir, entry.path)] : (await readdir(join(dir, entry.path))).filter((n) => n.endsWith(".json")).map((n) => join(dir, entry.path, n));
    for (const file of files) await writeJson(file, savedAs(await readJson(file), entry.fields));
  }
  await build({ root: dir, today: TODAY });
  assert.equal(await readFile(join(dir, "dist", "index.html"), "utf8"), before);
});

test("a category reference is the category's id; an unknown one, broken JSON and a missing photo stop the build, and the last good page stays", async () => {
  const dir = await copyRepo();
  await build({ root: dir, today: TODAY });
  const good = await readFile(join(dir, "dist", "index.html"), "utf8");
  const item = await firstItem(dir);
  const saved = await readJson(item);
  assert.equal(typeof saved.category, "string");
  await writeJson(item, { ...saved, category: randomUUID() });
  assert.equal(await codeOf(build({ root: dir, today: TODAY })), "CONTENT_UNKNOWN_CATEGORY");
  await writeFile(item, "{");
  assert.equal(await codeOf(build({ root: dir, today: TODAY })), "CONTENT_INVALID");
  await writeJson(item, { ...saved, visible: true, image: "/media/no-such-photo.png" });
  assert.equal(await codeOf(build({ root: dir, today: TODAY })), "CONTENT_PHOTO_MISSING");
  assert.equal(await readFile(join(dir, "dist", "index.html"), "utf8"), good);
  await writeJson(item, saved);
  await build({ root: dir, today: TODAY });
  assert.equal(await readFile(join(dir, "dist", "index.html"), "utf8"), good);
});
