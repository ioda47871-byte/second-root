/**
 * Cloudflare Web Analytics, opt-in (owner 2026-11-29: standard, but enabled only after the customer's consent).
 *
 *   site.config.json  "analytics": { "cloudflare": { "token": "<site token>", "consent": true } }
 *
 * Absent = off (the default for every export). Refused: without `consent: true` (ANALYTICS_CONSENT_MISSING), on a
 * fictional demo (ANALYTICS_FICTIONAL_SITE), on a site without the new site features (ANALYTICS_UNSUPPORTED_SITE), or a
 * malformed token (ANALYTICS_INVALID). When on, every page (top, work pages, 404) gets Cloudflare's manual beacon snippet
 * before </body>, exactly as the docs give it (https://developers.cloudflare.com/web-analytics/faq/, read 2026-11-29):
 *
 *   <script type="module" src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "$SITE_TOKEN"}'></script>
 *
 * Hosts (https://developers.cloudflare.com/web-analytics/data-metrics/data-origin-and-collection/): the script loads from
 * static.cloudflareinsights.com; a manual (not proxied) setup POSTs to https://cloudflareinsights.com/cdn-cgi/rum. The
 * FAQ's CSP entries for a manual embed are ANALYTICS_CSP below. The shop pages carry no CSP today (static HTML, no script
 * of their own), so there is nothing to extend; a page that adds a CSP must add exactly these. Unverified: the token's
 * format (the docs show only "$SITE_TOKEN"), so the check is a safe character set, not Cloudflare's own rule; no SRI
 * (the docs: the beacon is not version-pinned, "no current way to safely apply an integrity attribute").
 *
 * Q1 (review #410): Q1's rule "no request leaves the site" would flag the beacon on a real site with analytics on. The
 * exception is q1-check.ts Q1_ANALYTICS_EXCEPTION — only when analytics is on, only GET of the beacon script and POST
 * to https://cloudflareinsights.com/cdn-cgi/rum, answered by Q1 itself (nothing is sent out). Every other outside
 * request is still a finding.
 */
export type AnalyticsSettings = { cloudflare: { token: string } };

export const BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";
/** The FAQ's CSP entries for a manual embed ("What do I need to add to my Content Security Policy (CSP)?"). */
export const ANALYTICS_CSP = { "script-src": [BEACON_SRC], "connect-src": ["https://cloudflareinsights.com"] } as const;

export class AnalyticsError extends Error {
  readonly file: string;
  constructor(
    readonly code: "ANALYTICS_INVALID" | "ANALYTICS_CONSENT_MISSING" | "ANALYTICS_FICTIONAL_SITE" | "ANALYTICS_UNSUPPORTED_SITE",
    detail: string,
  ) {
    super(`${code} ${detail}`);
    this.name = "AnalyticsError";
    this.file = detail;
  }
}

/** Reads site.config.json's `analytics` (undefined → null, off). */
export function checkAnalytics(raw: unknown, site: { seo?: { fictional: boolean } }): AnalyticsSettings | null {
  if (raw === undefined) return null;
  if (!site.seo) throw new AnalyticsError("ANALYTICS_UNSUPPORTED_SITE", "analytics");
  const obj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  if (!obj(raw) || Object.keys(raw).some((k) => k !== "cloudflare") || !obj(raw.cloudflare)) throw new AnalyticsError("ANALYTICS_INVALID", "analytics");
  const cf = raw.cloudflare;
  if (Object.keys(cf).some((k) => k !== "token" && k !== "consent")) throw new AnalyticsError("ANALYTICS_INVALID", "analytics.cloudflare keys");
  if (cf.consent !== true) throw new AnalyticsError("ANALYTICS_CONSENT_MISSING", "analytics.cloudflare.consent");
  if (site.seo.fictional) throw new AnalyticsError("ANALYTICS_FICTIONAL_SITE", "analytics");
  if (typeof cf.token !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(cf.token)) throw new AnalyticsError("ANALYTICS_INVALID", "analytics.cloudflare.token");
  return { cloudflare: { token: cf.token } };
}

/** The manual beacon snippet (the token's characters are checked, so it cannot break the attribute). */
export const beaconSnippet = (a: AnalyticsSettings) => `<script type="module" src="${BEACON_SRC}" data-cf-beacon='{"token": "${a.cloudflare.token}"}'></script>`;

/** Puts the snippet before </body> (once). */
export function withBeacon(html: string, a: AnalyticsSettings | null): string {
  if (!a) return html;
  const at = html.lastIndexOf("</body>");
  return at < 0 ? html : `${html.slice(0, at)}${beaconSnippet(a)}\n${html.slice(at)}`;
}

/**
 * The note for the site's privacy section (Japanese, factual; each sentence from Cloudflare's docs, read 2026-11-29:
 * web-analytics/about, web-analytics/data-metrics/data-origin-and-collection, speed/observatory/rum-beacon,
 * www.cloudflare.com/web-analytics, web-analytics/faq).
 * The IP-address / processing-region sentence (4th) is from https://developers.cloudflare.com/speed/observatory/rum-beacon/
 * (read 2026-11-29).
 */
export const ANALYTICS_PRIVACY_NOTE_JA = [
  "当サイトは、表示の速さと閲覧数を知るために Cloudflare Web Analytics を使っています。",
  "Cloudflare によると、この仕組みは Cookie や localStorage などの閲覧者の端末の保存領域を使わず、閲覧者の個人データを集めたり使ったりしません。",
  "集めるのは、頁の読み込みにかかった時間などの計測値と、閲覧された頁・参照元などの最小限の情報です。URL のクエリ文字列は記録されません。",
  "閲覧者の IP アドレスは通信の過程で Cloudflare に届きますが、最寄りのデータセンターで破棄され、保存されないとされています。また、データは閲覧者のいる国・地域とは別の場所で処理されることがあります。",
  "広告ブロックの機能などで計測を止めている場合は、計測されません。",
].join("\n");
