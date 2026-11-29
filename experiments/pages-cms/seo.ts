/**
 * SEO as a standard feature, first step (owner 2026-11-29): CMS-linked work pages for a site whose page code opts in
 * (ShopSite.seo; today only the car-care site). Pure helpers — the build (build.ts) plans the pages, the site's page code
 * draws them. Nothing here invents a fact: every title, description, alt text and structured-data value is taken from
 * what the shop entered (車種, 施工種別, description, photos, shop info) or from the site's fixed page code.
 *
 *   URL       /works/<id>/ — the entry's own id (a UUID the CMS gives a new entry; unique per collection, checked at load).
 *             It never changes when 車種 or the description is edited. Not a slug of the text (would move on every edit)
 *             and not a short prefix of the id (a later work could collide and force an existing URL to change).
 *   indexing  site.config.json `seo.indexing` "off" | "on" (absent = "off"). "off": every page `noindex, nofollow` in
 *             its meta AND an `X-Robots-Tag: noindex, nofollow` header for every file (_headers); robots.txt does NOT
 *             disallow (a disallowed page is never crawled, so its noindex is never seen, and "can still be indexed if
 *             linked to from other sites" — Google, block-indexing); no sitemap. "on": robots.txt with the Sitemap line,
 *             sitemap.xml of the indexable pages only, canonical absolute URLs equal to the sitemap's, structured data.
 *             "on" needs `seo.siteUrl` (the https origin) and a site that is not fictional (every Second Root experiment
 *             site is fictional, so "on" is refused there).
 *   gate      a work page always renders for visitors; it is indexable only when indexing is on and the work passes
 *             workGates (own description, not a copy of another job's, ≥1 photo with alt text); otherwise noindex and
 *             out of the sitemap. A job whose meta description equals an earlier indexable page's (e.g. two descriptions
 *             that differ only after the clip) is demoted the same way (meta_description_duplicate); a duplicate that is
 *             still left among indexable pages stops the build (SEO_DUPLICATE) — a guard that should never fire.
 *   never     hidden works (no page at all), /admin/ (noindex meta + X-Robots-Tag, never robots.txt), the site's AI design
 *             pictures (/design/: X-Robots-Tag noindex), unreferenced media (never published: build.ts).
 */
import { publicAddress, type ShopInfo, type Work, type WorkPhoto } from "./content-model";
import { ADMIN_HEADER_CSP } from "./csp";
import type { InquiryLink } from "./inquiry";

export type SeoIndexing = "off" | "on";
export type SeoSettings = { indexing: SeoIndexing; siteUrl?: string };

/** What a site's page code declares to opt in (ShopSite.seo). */
export type SiteSeo = {
  /** schema.org LocalBusiness subtype for the top page (only with indexing on, only from the shop's entered facts). */
  businessType: string;
  /** A fictional demo shop: indexing "on" is refused, and the page code keeps its "not a real shop" notes. */
  fictional: boolean;
  /** The top page's meta description: fixed page-code copy (the customer cannot change it). */
  topDescription: string;
  /** The top page's <title> as the page code writes it (for the uniqueness check). */
  topTitle: (shopName: string) => string;
  /** The site's service sections, matched in order against a work's 施工種別 (first keyword hit wins). */
  services: readonly { anchor: string; label: string; keywords: readonly string[] }[];
  /** the page, and the CSS rules it needs (merged into style.css: no inline style under the CSP) */
  renderWork: (ctx: WorkPageContext) => { html: string; css: string };
  renderNotFound: (ctx: { shopName: string; head: string }) => string;
};

export class SeoError extends Error {
  readonly file: string;
  constructor(
    readonly code: "SEO_INVALID" | "SEO_SITE_URL_MISSING" | "SEO_FICTIONAL_SITE" | "SEO_UNSUPPORTED_SITE" | "SEO_DUPLICATE",
    detail: string,
  ) {
    super(`${code} ${detail}`);
    this.name = "SeoError";
    this.file = detail;
  }
}

const urlOf = (s: string) => {
  try {
    return new URL(s);
  } catch {
    return null;
  }
};

/** Reads site.config.json's `seo` (undefined → off). siteUrl is kept as its https origin. */
export function checkSeoSettings(raw: unknown, site: { seo?: SiteSeo }): SeoSettings {
  if (raw === undefined) return { indexing: "off" };
  if (!site.seo) throw new SeoError("SEO_UNSUPPORTED_SITE", "seo");
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new SeoError("SEO_INVALID", "seo");
  const r = raw as Record<string, unknown>;
  if (Object.keys(r).some((k) => k !== "indexing" && k !== "siteUrl")) throw new SeoError("SEO_INVALID", "seo keys");
  if (r.indexing !== "off" && r.indexing !== "on") throw new SeoError("SEO_INVALID", "seo.indexing");
  // a fictional demo is never indexed, whatever else is set
  if (r.indexing === "on" && site.seo.fictional) throw new SeoError("SEO_FICTIONAL_SITE", "seo.indexing");
  let siteUrl: string | undefined;
  if (r.siteUrl !== undefined) {
    const u = typeof r.siteUrl === "string" ? urlOf(r.siteUrl) : null;
    if (!u || u.protocol !== "https:" || u.username || u.password || u.search || u.hash || (u.pathname !== "/" && u.pathname !== "")) throw new SeoError("SEO_INVALID", "seo.siteUrl");
    siteUrl = u.origin;
  }
  if (r.indexing === "on" && !siteUrl) throw new SeoError("SEO_SITE_URL_MISSING", "seo.siteUrl");
  return { indexing: r.indexing, ...(siteUrl ? { siteUrl } : {}) };
}

/**
 * The quality gate (aligned with docs/design/seo-standard.md): a shown work is indexable when
 *   - it has its own facts: 車種 and 施工種別 (required by the model) and a description of at least 30 characters
 *     (whitespace not counted). A small minimum, kept on purpose: without a description the page only repeats the list
 *     card (車種 + 施工種別 + photos), and 30 characters is about one real sentence — not a word-count target;
 *   - its description is not the same as another shown job's (normalised whitespace); the first in display order keeps
 *     it, the copies are noindex (no keyword-swapped twins);
 *   - at least one photo has alt text: the shop's own, or the one built from its 車種 / 施工種別 (workAlt — entered facts,
 *     so every photo qualifies today; the rule stays so a future empty alt cannot slip through). Every photo is the
 *     shop's own (B or C); a generated picture is refused by the model.
 */
export const WORK_INDEX_RULES = { minDescriptionChars: 30, minPhotosWithAlt: 1 } as const;
export const descriptionChars = (s: string) => [...s.replace(/\s/g, "")].length;
export function workGates(works: readonly Work[]): Map<string, { thin: boolean; reasons: string[] }> {
  const firstWith = new Map<string, string>();
  for (const w of works) {
    const d = squash(w.description);
    if (d && !firstWith.has(d)) firstWith.set(d, w.id);
  }
  return new Map(
    works.map((w) => {
      const d = squash(w.description);
      const reasons = [
        ...(descriptionChars(w.description) < WORK_INDEX_RULES.minDescriptionChars ? ["description_short"] : []),
        ...(d && firstWith.get(d) !== w.id ? ["description_duplicate"] : []),
        ...(w.photos.filter((p) => workAlt(w, p).trim() !== "").length < WORK_INDEX_RULES.minPhotosWithAlt ? ["no_photo_alt"] : []),
      ];
      return [w.id, { thin: reasons.length > 0, reasons }];
    }),
  );
}

/** Stops the build when indexable pages share a title or a description (they would compete as duplicates). */
export function checkUnique(pages: readonly { path: string; title: string; description: string }[]): void {
  for (const key of ["title", "description"] as const) {
    const seen = new Map<string, string>();
    for (const p of pages) {
      const other = seen.get(p[key]);
      if (other) throw new SeoError("SEO_DUPLICATE", `${key} ${other} ${p.path}`);
      seen.set(p[key], p.path);
    }
  }
}

export const workPath = (w: Pick<Work, "id">) => `/works/${w.id}/`;
const ROLE_JA: Record<WorkPhoto["role"], string> = { other: "", before: "施工前", after: "施工後" };
/** The alt text: the shop's own when given, else built from the job's 車種 / 施工種別 / 施工前・後 (entered facts only). */
export const workAlt = (w: Pick<Work, "vehicle" | "service">, p: Pick<WorkPhoto, "imageAlt" | "role">) => p.imageAlt.trim() || `${w.vehicle}の${w.service}${ROLE_JA[p.role] ? `（${ROLE_JA[p.role]}）` : ""}の写真`;

const clip = (s: string, max: number) => ([...s].length <= max ? s : `${[...s].slice(0, max - 1).join("")}…`);
function squash(s: string) {
  return s.replace(/\s+/g, " ").trim();
}
export const META_DESCRIPTION_MAX = 120;
export function workDescription(w: Work, shopName: string): string {
  const d = squash(w.description);
  return clip(d ? `${w.service}・${squash(w.vehicle)}。${d}` : `${shopName}の施工実績。${squash(w.vehicle)}の${w.service}。`, META_DESCRIPTION_MAX);
}

/** Titles of the work pages (in display order), unique: a repeated 車種 + 施工種別 gets （2）, （3） … */
export function workTitles(works: readonly Work[], shopName: string): Map<string, string> {
  const base = (w: Work) => `${squash(w.vehicle)}｜${w.service}の施工実績｜${shopName}`;
  const seen = new Map<string, number>();
  const out = new Map<string, string>();
  for (const w of works) {
    const b = base(w);
    const n = (seen.get(b) ?? 0) + 1;
    seen.set(b, n);
    out.set(w.id, n === 1 ? b : `${b}（${n}）`);
  }
  return out;
}

/** The site's service section a work belongs to (first keyword found in its 施工種別), else the whole list. */
export function serviceLink(seo: SiteSeo, service: string): { href: string; label: string } {
  const hit = seo.services.find((s) => s.keywords.some((k) => service.includes(k)));
  return hit ? { href: `/#${hit.anchor}`, label: hit.label } : { href: "/#services", label: "サービス一覧" };
}

/** Other shown works with exactly the same 施工種別, in display order, at most `max`. */
export const relatedWorks = (all: readonly Work[], w: Work, max = 3) => all.filter((x) => x.id !== w.id && x.service === w.service).slice(0, max);

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
/** JSON inside <script type="application/ld+json">: `<` escaped so no text can close the element. */
export const jsonLd = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;

/** The head tags of one page (title is the page code's). */
export function headTags(o: { settings: SeoSettings; description: string; path: string; indexable: boolean; data?: readonly unknown[] }): string {
  const robots = o.settings.indexing === "off" ? "noindex, nofollow" : o.indexable ? null : "noindex";
  return [
    `<meta name="description" content="${attr(o.description)}">`,
    robots ? `<meta name="robots" content="${robots}">` : "",
    o.indexable && o.settings.siteUrl ? `<link rel="canonical" href="${attr(o.settings.siteUrl + o.path)}">` : "",
    ...(o.indexable ? (o.data ?? []).map(jsonLd) : []),
  ]
    .filter(Boolean)
    .join("\n");
}

const DAY: Record<ShopInfo["hours"][number]["day"], string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
/** LocalBusiness from the shop's entered facts only (no reviews, ratings, prices or geo); null without a PUBLIC address
 * (owner 2026-11-29: a shop that keeps its address private gets no LocalBusiness, and the address appears nowhere). */
export function localBusiness(seo: SiteSeo, shop: ShopInfo, siteUrl: string): Record<string, unknown> | null {
  const address = publicAddress(shop);
  if (!address) return null;
  const hours = shop.hours.filter((h) => !h.closed && h.open && h.close).map((h) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: `https://schema.org/${DAY[h.day]}`, opens: h.open, closes: h.close }));
  return {
    "@context": "https://schema.org",
    "@type": seo.businessType,
    name: shop.name,
    url: `${siteUrl}/`,
    address: { "@type": "PostalAddress", streetAddress: address },
    ...(shop.phone ? { telephone: shop.phone } : {}),
    ...(hours.length ? { openingHoursSpecification: hours } : {}),
  };
}

export function breadcrumbs(siteUrl: string, w: Work): Record<string, unknown> {
  const item = (position: number, name: string, url: string) => ({ "@type": "ListItem", position, name, item: url });
  return { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [item(1, "ホーム", `${siteUrl}/`), item(2, "施工実績", `${siteUrl}/#works`), item(3, squash(w.vehicle), `${siteUrl}${workPath(w)}`)] };
}

/** Never `Disallow`: crawlers must reach the pages to see their noindex. "off" has no Sitemap line. */
export const robotsTxt = (s: SeoSettings) => (s.indexing === "off" ? "User-agent: *\nAllow: /\n" : `User-agent: *\nAllow: /\n\nSitemap: ${s.siteUrl}/sitemap.xml\n`);

/**
 * Cloudflare Pages' _headers (https://developers.cloudflare.com/pages/configuration/headers/): rules apply in order, a
 * URL matched by several inherits all their headers, and `! Name` removes what earlier rules added.
 *   /*        the shop pages' CSP (csp.ts) — and, with indexing "off", X-Robots-Tag noindex, nofollow for every file
 *   /admin/, /admin/*  the shop CSP detached (the Sveltia page keeps its own <meta> CSP: unpkg, GitHub, Additions, wasm),
 *             then on /admin/ and /admin/:file only `frame-ancestors 'none'` added; with "on" also X-Robots-Tag noindex, nofollow
 *   /design/* with "on": X-Robots-Tag noindex (the AI design pictures)
 * Unverified on Pages itself: whether `/admin/*` matches `/admin/` (an empty splat) and the detach-then-add order;
 * the local emulation (seo-check.ts headersFor) follows the documented rules.
 */
export const headersFile = (s: SeoSettings, csp: string) =>
  [
    `/*\n  Content-Security-Policy: ${csp}\n${s.indexing === "off" ? "  X-Robots-Tag: noindex, nofollow\n" : ""}`,
    // review #417 H: Cloudflare does not document whether `*` matches nothing, so /admin/ itself has its own rules;
    // the detaches may overlap (harmless), the additions do not (/admin/ and /admin/:file are disjoint), so the admin
    // header policy and X-Robots-Tag appear once whichever way `/admin/*` is read
    "/admin/\n  ! Content-Security-Policy\n",
    "/admin/*\n  ! Content-Security-Policy\n",
    `/admin/\n  Content-Security-Policy: ${ADMIN_HEADER_CSP}\n${s.indexing === "on" ? "  X-Robots-Tag: noindex, nofollow\n" : ""}`,
    `/admin/:file\n  Content-Security-Policy: ${ADMIN_HEADER_CSP}\n${s.indexing === "on" ? "  X-Robots-Tag: noindex, nofollow\n" : ""}`,
    ...(s.indexing === "on" ? ["/design/*\n  X-Robots-Tag: noindex\n"] : []),
  ].join("");

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
export function sitemapXml(siteUrl: string, entries: readonly { path: string; lastmod?: string }[]): string {
  const urls = entries.map((x) => `<url><loc>${xml(siteUrl + x.path)}</loc>${x.lastmod ? `<lastmod>${xml(x.lastmod)}</lastmod>` : ""}</url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}${urls ? "\n" : ""}</urlset>\n`;
}

/** What the page code gets to draw one work page. */
export type WorkPageContext = {
  shopName: string;
  work: Work;
  title: string;
  /** meta description, robots, canonical, JSON-LD (already escaped) */
  head: string;
  photos: { src: string; alt: string; role: WorkPhoto["role"]; width: number; height: number }[];
  service: { href: string; label: string };
  related: { work: Work; href: string }[];
  workHref: (w: Work) => string;
  fictional: boolean;
  /** the shop's inquiry links (inquiry.ts; none for a fictional site) */
  inquiry: InquiryLink[];
};

/** What the top page gets (page code inserts `head` and links each job card). */
/** inquiry: the shop's inquiry links (inquiry.ts; none for a fictional site). */
export type TopSeo = { head: string; workHref: (w: Work) => string; inquiry: InquiryLink[]; fictional: boolean };

/** One planned page (the build's report). */
export type SeoPage = { path: string; title: string; indexable: boolean; reasons: string[]; lastmod?: string };
