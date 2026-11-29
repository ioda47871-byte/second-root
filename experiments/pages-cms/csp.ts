/**
 * The shop pages' Content-Security-Policy (owner 2026-11-29), delivered as an HTTP header through the generated
 * Cloudflare Pages `_headers` file (seo.ts headersFile; syntax: https://developers.cloudflare.com/pages/configuration/headers/).
 * Only what the site's enabled features need:
 *
 *   default-src 'none'          nothing unless listed
 *   script-src  'none'          the shop pages run no script of their own (JSON-LD is a data block, not run);
 *                               with Cloudflare Web Analytics on: exactly the beacon URL (analytics.ts ANALYTICS_CSP)
 *   style-src   'self'          style.css only — no 'unsafe-inline': the page code writes no <style> and no style=""
 *                               (the work pages' photo-row ratios are generated classes in style.css)
 *   img-src     'self'          the shop's photos (/media/) and the site's design pictures (/design/)
 *   font-src    'self'          (system fonts today; nothing loaded)
 *   connect-src 'none'          with analytics on: https://cloudflareinsights.com (the beacon's POST)
 *   base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none' (no framing: clickjacking)
 *
 * /admin/ (the Sveltia CMS page) keeps its own policy in its <meta> (sveltia-config.ts: unpkg, GitHub, Additions, wasm);
 * the header detaches the shop policy there and adds only `frame-ancestors 'none'` (which a <meta> CSP cannot set).
 *
 * Maps: no site embeds a map today, so nothing is allowed. A site that embeds Google Maps (an <iframe>) would add
 * MAPS_EMBED_CSP — see its note for the sources.
 */
import { ANALYTICS_CSP } from "./analytics";

export type CspFeatures = { analytics: boolean };

export function shopCsp(f: CspFeatures): string {
  return [
    "default-src 'none'",
    `script-src ${f.analytics ? ANALYTICS_CSP["script-src"].join(" ") : "'none'"}`,
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    `connect-src ${f.analytics ? ANALYTICS_CSP["connect-src"].join(" ") : "'none'"}`,
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** The header policy on /admin/* (after the shop policy is detached): its <meta> CSP does the rest. */
export const ADMIN_HEADER_CSP = "frame-ancestors 'none'";

/**
 * NOT enabled anywhere (no site embeds a map). For a site that embeds a Google Maps iframe, add MAPS_EMBED_CSP to the
 * shop policy (read 2026-11-29):
 *   - the iframe src is https://www.google.com/maps/embed/v1/MAP_MODE?key=YOUR_API_KEY&PARAMETERS
 *     (https://developers.google.com/maps/documentation/embed/embedding-map); an API key is required and the Cloud
 *     project needs a billing account, while Embed usage itself is at no charge
 *     (https://developers.google.com/maps/documentation/embed/usage-and-billing, …/embed/map-generator);
 *   - Google documents NO CSP for the Embed API; its Maps JavaScript API page lists `frame-src *.google.com`
 *     (https://developers.google.com/maps/documentation/javascript/content-security-policy). The narrower path source
 *     below allows only the embed URL (our inference from the documented src, unverified in a browser).
 *   - Google's sample iframe has style="border:0": write that as a class in style.css (style-src stays 'self').
 */
export const MAPS_EMBED_CSP = { "frame-src": ["https://www.google.com/maps/embed/"] } as const;
