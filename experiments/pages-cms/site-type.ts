/**
 * PR (3): the shop-page interface. A shop's site is its own page code plus what it declares about its content; the
 * build (build.ts) and both Q1 checks (q1-check.ts, q1-render.ts) take a ShopPage and know nothing else about a shop.
 * Only data is shared between shops (content-model.ts); each site's composition, CSS and label wording stay its own.
 *
 *   id        a short name for reports and file names
 *   profile   the fixed shop name, the trade extensions and (Issue #380) the collections the site turns on
 *             (content-model.ts ShopProfile)
 *   render    content + today → index.html and style.css (pure; escapes every text). DEV-364 PR 2b: an optional
 *             slotOf(image) names the photo slot of a picture; the site marks that <img> with data-slot (nothing else)
 *   spMaxWidth  the site's SP breakpoint (the slot CSS for SP goes under it)
 *   design    Issue #380: the site's own STATIC design pictures (photos.ts SiteDesign: a folder next to the page
 *             code with its generated-materials record); the build checks and copies them to dist/design/ and passes
 *             their paths to render (id → { src, alt }). Never content: the CMS cannot change them
 */
import type { ShopContent, ShopProfile } from "./content-model";
import type { SiteDesign } from "./photos";
import type { SiteSeo, TopSeo } from "./seo";

/** The site's static design pictures as the page code gets them (id → built path and alt). */
export type DesignAssets = Record<string, { src: string; alt: string }>;

export type ShopPage = {
  id: string;
  profile: ShopProfile;
  render: (content: ShopContent, today: string, slotOf?: (image: string) => string | undefined, design?: DesignAssets, seo?: TopSeo) => { html: string; css: string };
  spMaxWidth: number;
  design?: SiteDesign;
  /** SEO step 1 (2026-11-29, seo.ts): opt in to a page per shown work, robots.txt / sitemap / 404. Absent: the build is unchanged. */
  seo?: SiteSeo;
};
