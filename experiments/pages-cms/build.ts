/**
 * DEV-303 §6.1 row 12, first experiment: the static build of a shop repository (what Cloudflare Pages would run on
 * each commit; here only locally). It reads content/ (content-model.ts), renders the shop's own page code (a ShopPage,
 * site-type.ts: the first of shop-site.ts unless another site is given), copies the pictures the page shows from media/ and writes
 * dist/ (index.html, style.css, media/) plus the generated .pages.yml next to the content. No server, no network, no
 * script on the page.
 *
 * PR (4): every picture the page shows is checked first (photos.ts: missing, type, bytes, pixel size, ratio) and the
 * build stops with a CONTENT_PHOTO_* code; a failed build keeps the last good publish on Cloudflare Pages (Q2), so
 * stopping is safe. Pictures are copied unchanged (no build-time optimisation: see the plan, PR (4) evaluation).
 */
import { copyFile, lstat, mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { ContentError, loadContent, worksOf } from "./content-model";
import { cmsSchema, pagesYaml } from "./pages-config";
import { appliedSlots, checkPhotoSlots, loadPhotoSlots, slotCss, type AppliedSlot, type SlotContext } from "./photo-slots";
import { checkPhotos, loadDesignMaterials, loadGeneratedEntries, photoProvenance, type PhotoCheck, type PhotoProvenance } from "./photos";
import { priceDisplayReport, type PriceReport } from "./price-display";
import { checkAnalytics, withBeacon } from "./analytics";
import { shopCsp } from "./csp";
import { inquiryLinks } from "./inquiry";
import { breadcrumbs, checkSeoSettings, checkUnique, headersFile, headTags, localBusiness, relatedWorks, robotsTxt, SeoError, serviceLink, sitemapXml, workAlt, workDescription, workGates, workPath, workTitles, type SeoPage, type SeoSettings, type TopSeo } from "./seo";
import { SHOP_SITES } from "./shop-site";
import type { ShopPage } from "./site-type";

export class BuildError extends Error {
  constructor(
    readonly code: "BUILD_OUT_NOT_EMPTY",
    readonly detail: string,
  ) {
    super(`${code} ${detail}`);
    this.name = "BuildError";
  }
}

/** seo: null for a site that does not opt in (ShopSite.seo); else the setting used and every planned page. */
export type BuildResult = { html: string; css: string; media: string[]; photos: PhotoCheck[]; provenance: PhotoProvenance[]; slots: AppliedSlot[]; price_report: PriceReport; design: string[]; seo: { settings: SeoSettings; pages: SeoPage[]; files: Record<string, string> } | null };

/**
 * Builds <repo>/content + media into <outDir> (absent or empty) with the site's profile (fixed name, its trade
 * extensions) and page code. `today` decides which closures are still ahead. The 総額表示 report rides along: advice only, it never
 * stops the build and never changes a price.
 */
/** provenanceDir (DEV-364 PR 2a): the private folder (outside the repository) of the B pictures' rights records.
 * delivery: Second Root's delivery build (refuses customer pictures, class C); separate from provenanceDir so an audit
 * with the private folder keeps legitimate C pictures (review #371 Low); it requires provenanceDir (a delivery checks the
 * full B rights records, not just the index: CONTENT_DELIVERY_RIGHTS_DIR_MISSING, before anything is read).
 * DEV-364 PR 2b: the photo-slot spec (content/photo-slots.json, photo-slots.ts) — the page applies each slot's
 * object-position to the pictures of its materials (data-slot + the appended CSS); without a spec the output is unchanged.
 * Review #372 M1: a delivery build of a repository with a spec needs slotContext (the approval, the approved materials,
 * the approved image sizes) and runs checkPhotoSlots (CONTENT_SLOTS_*), or stops (CONTENT_DELIVERY_SLOT_CONTEXT_MISSING).
 * Issue #380: a site with static design pictures (site.design) — they are checked against their record
 * (photos.ts loadDesignMaterials), their bytes count as generated for the content checks, they are listed as class A in
 * the provenance (with the record's `source`), copied to dist/design/ and passed to the page. Only the pictures the
 * shown content references (media/) and the site's recorded design pictures are ever published.
 * SEO step 1 (2026-11-29, seo.ts): a site with `seo` also gets a page per shown work (works/<id>/index.html), 404.html,
 * robots.txt, _headers and — with indexing "on" — sitemap.xml. `seo` is site.config.json's raw `seo` (absent = "off";
 * refused for a site without `seo`); `lastmod` maps a work id to its last change (YYYY-MM-DD, e.g. from git), optional.
 * `analytics` is site.config.json's raw `analytics` (analytics.ts: off when absent; refused without consent, on a
 * fictional site or a site without `seo`); when on, every page gets the Cloudflare Web Analytics beacon before </body>. */
export async function buildSite(o: { repo: string; outDir: string; today: string; site?: ShopPage; provenanceDir?: string; delivery?: boolean; slotContext?: SlotContext; seo?: unknown; lastmod?: Readonly<Record<string, string>>; analytics?: unknown }): Promise<BuildResult> {
  if (o.delivery && !o.provenanceDir) throw new ContentError("CONTENT_DELIVERY_RIGHTS_DIR_MISSING", "provenanceDir");
  const site = o.site ?? SHOP_SITES[0]!;
  if (!site.seo && o.seo !== undefined) throw new SeoError("SEO_UNSUPPORTED_SITE", "seo");
  const settings = site.seo ? checkSeoSettings(o.seo, site) : null;
  // Cloudflare Web Analytics (analytics.ts): off unless site.config.json turns it on with the customer's consent
  const analytics = checkAnalytics(o.analytics, site);
  const content = await loadContent(o.repo, site.profile);
  const existing = await lstat(o.outDir).catch(() => null);
  if (existing && (!existing.isDirectory() || (await readdir(o.outDir)).length > 0)) throw new BuildError("BUILD_OUT_NOT_EMPTY", basename(o.outDir));
  const design = site.design ? await loadDesignMaterials(site.design) : null;
  const photos = await checkPhotos(o.repo, content, site.profile, design?.shas);
  const provenance = await photoProvenance(o.repo, content, photos, { ...(o.provenanceDir ? { provenanceDir: o.provenanceDir } : {}), ...(o.delivery ? { delivery: true } : {}), ...(design ? { designGenerated: design.shas } : {}) });
  if (design) for (const c of design.checks) provenance.push({ file: `design/${c.file}`, sha256: c.sha256, class: "A", record: null, ...(design.entries.find((x) => x.file === c.file)?.source ? { source: design.entries.find((x) => x.file === c.file)!.source! } : {}) });
  const spec = await loadPhotoSlots(o.repo);
  if (spec && o.delivery) {
    if (!o.slotContext) throw new ContentError("CONTENT_DELIVERY_SLOT_CONTEXT_MISSING", "slotContext");
    checkPhotoSlots(spec, o.slotContext);
  }
  const slots = appliedSlots(spec, photos, await loadGeneratedEntries(o.repo));
  const slotOf = new Map(slots.map((a) => [`/media/${a.file}`, a.slot]));
  const slotFn = slots.length ? (image: string) => slotOf.get(image) : undefined;
  const plan = site.seo && settings ? planSeo(site, settings, content, photos, o.lastmod ?? {}, analytics !== null) : null;
  const designAssets = site.design ? Object.fromEntries(site.design.pictures.map((p) => [p.id, { src: `design/${p.file}`, alt: p.alt }])) : undefined;
  const page = plan ? site.render(content, o.today, slotFn, designAssets ?? {}, plan.top) : designAssets ? site.render(content, o.today, slotFn, designAssets) : site.render(content, o.today, slotFn);
  const html = withBeacon(page.html, analytics);
  const css = page.css + slotCss(slots, site.spMaxWidth) + (plan?.css ? `${plan.css}\n` : "");
  const named = photos.map((p) => p.file);
  await mkdir(join(o.outDir, "media"), { recursive: true });
  for (const n of named) await copyFile(join(o.repo, "media", n), join(o.outDir, "media", n));
  const designFiles = design ? design.checks.map((c) => c.file) : [];
  if (designFiles.length) await mkdir(join(o.outDir, "design"), { recursive: true });
  for (const f of designFiles) await copyFile(join(site.design!.dir, f), join(o.outDir, "design", f));
  await writeFile(join(o.outDir, "index.html"), html);
  await writeFile(join(o.outDir, "style.css"), css);
  for (const [rel, text] of Object.entries(plan?.files ?? {})) {
    await mkdir(dirname(join(o.outDir, rel)), { recursive: true });
    await writeFile(join(o.outDir, rel), rel.endsWith(".html") ? withBeacon(text, analytics) : text);
  }
  return { html, css, media: named, photos, provenance, slots, price_report: priceDisplayReport(content), design: designFiles, seo: plan && settings ? { settings, pages: plan.pages, files: plan.files } : null };
}

/**
 * SEO step 1: the pages of a site that opts in (pure; build.ts writes them). One page per SHOWN work (a hidden or removed
 * work has none, so its URL answers 404 from the next build); each indexable only with indexing "on" and past the gate.
 */
function planSeo(site: ShopPage, settings: SeoSettings, content: Awaited<ReturnType<typeof loadContent>>, photos: readonly PhotoCheck[], lastmod: Readonly<Record<string, string>>, analyticsOn: boolean): { top: TopSeo; pages: SeoPage[]; files: Record<string, string>; css: string } {
  const seo = site.seo!;
  const on = settings.indexing === "on";
  const shopName = content.shop.name;
  const shown = worksOf(content);
  const titles = workTitles(shown, shopName);
  const size = new Map(photos.map((p) => [`/media/${p.file}`, p]));
  const files: Record<string, string> = {};
  const pages: SeoPage[] = [];
  const cssRules = new Set<string>();
  const inquiry = inquiryLinks(content.shop, seo.fictional);
  const top = { inquiry, fictional: seo.fictional, head: headTags({ settings, description: seo.topDescription, path: "/", indexable: on, data: on ? [localBusiness(seo, content.shop, settings.siteUrl!)].filter((x) => x !== null) : [] }), workHref: workPath };
  const gates = workGates(shown);
  const unique: { path: string; title: string; description: string }[] = on ? [{ path: "/", title: seo.topTitle(shopName), description: seo.topDescription }] : [];
  // #406 review L1: two jobs whose descriptions differ only after the meta description's clip would share one meta
  // description — the later one (display order) is demoted to noindex instead of stopping the customer's build
  const metaUsed = new Set(unique.map((u) => u.description));
  for (const w of shown) {
    const title = titles.get(w.id)!;
    const description = workDescription(w, shopName);
    const gated = gates.get(w.id)!;
    const clash = on && !gated.thin && metaUsed.has(description);
    const gate = clash ? { thin: true, reasons: [...gated.reasons, "meta_description_duplicate"] } : gated;
    const indexable = on && !gate.thin;
    if (indexable) {
      metaUsed.add(description);
      unique.push({ path: workPath(w), title, description });
    }
    const head = headTags({ settings, description, path: workPath(w), indexable, data: on ? [breadcrumbs(settings.siteUrl!, w)] : [] });
    const rendered = seo.renderWork({
      shopName,
      work: w,
      title,
      head,
      photos: w.photos.map((p) => ({ src: p.image, alt: workAlt(w, p), role: p.role, width: size.get(p.image)!.width, height: size.get(p.image)!.height })),
      service: serviceLink(seo, w.service),
      related: relatedWorks(shown, w).map((r) => ({ work: r, href: workPath(r) })),
      workHref: workPath,
      fictional: seo.fictional,
      inquiry,
    });
    files[`works/${w.id}/index.html`] = rendered.html;
    for (const rule of rendered.css.split("\n").filter(Boolean)) cssRules.add(rule);
    pages.push({ path: workPath(w), title, indexable, reasons: on ? gate.reasons : ["indexing_off"], ...(lastmod[w.id] ? { lastmod: lastmod[w.id] } : {}) });
  }
  // the hard stop stays as a guard: titles get （2）… and meta descriptions are demoted above, so it should never fire
  checkUnique(unique);
  files["404.html"] = seo.renderNotFound({ shopName, head: `<meta name="robots" content="${on ? "noindex" : "noindex, nofollow"}">` });
  files["robots.txt"] = robotsTxt(settings);
  files["_headers"] = headersFile(settings, shopCsp({ analytics: analyticsOn }));
  if (on) files["sitemap.xml"] = sitemapXml(settings.siteUrl!, [{ path: "/" }, ...pages.filter((p) => p.indexable).map((p) => ({ path: p.path, ...(p.lastmod ? { lastmod: p.lastmod } : {}) }))]);
  return { top, pages, files, css: [...cssRules].sort().join("\n") };
}

/** Writes the generated .pages.yml at the repository root (the CMS configuration, derived from the content model). */
export async function writePagesYaml(repo: string, site: ShopPage = SHOP_SITES[0]!): Promise<string> {
  const text = pagesYaml(cmsSchema(site.profile));
  await writeFile(join(repo, ".pages.yml"), text);
  return text;
}
