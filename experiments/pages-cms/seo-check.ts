/**
 * SEO step 2 (owner 2026-11-29): the pre-publication SEO checker. It reads a BUILT dist/ (the files Cloudflare Pages would
 * publish) and reports every problem with a plain Japanese message. It runs in the delivery build (delivery-template/
 * build.mjs: findings stop the build, dist/ stays as it was) and as a Second Root CLI over a delivery repository:
 *
 *   npx tsx experiments/pages-cms/seo-check.ts --root <delivery repository> [--dist <built folder>]
 *
 * What it checks (seo-standard.md §14 and the SEO build rules, seo.ts):
 *   - a fictional site is never indexing "on"
 *   - robots meta: "off" → every page `noindex, nofollow`; "on" → 404.html noindex, the top page indexable
 *   - _headers: present; "off" → `/*` X-Robots-Tag noindex, nofollow; "on" → no site-wide noindex, /admin/ noindex
 *   - robots.txt: present, never disallows an indexable page; a Sitemap line only with "on" (and the right URL)
 *   - sitemap.xml: none with "off"; with "on" its URLs = canonical URLs = the existing indexable pages (each one listed
 *     once, no noindex page, no /admin/, /design/, /media/ or other non-page path)
 *   - titles and meta descriptions unique among indexable pages
 *   - internal links and pictures resolve (a missing /works/ page, a missing #anchor); every <img> has alt, width, height
 *   - JSON-LD parses and holds only text that is visible on that page (name, address, phone, hours, breadcrumb names)
 *   - a private address (shop.addressPublic false) appears in no published file
 *   - CSP (csp.ts): the shop pages' policy is present and strict (default-src 'none', no 'unsafe-inline' …), allows the
 *     Web Analytics hosts exactly when a page carries the beacon, /admin/ gets only frame-ancestors 'none' from the
 *     header (its <meta> does the rest); no inline style / script and no iframe on the pages
 *   - inquiry links (inquiry.ts): tel: is +81 and digits (never empty), mailto: an address, LINE the official
 *     https://line.me/R/ti/p/%40ID form; a fictional site has none
 * Pure reading: it changes nothing.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { join, posix, resolve } from "node:path";
import { BEACON_SRC } from "./analytics";
import { ADMIN_HEADER_CSP, shopCsp } from "./csp";
import { LINE_HREF, MAILTO_HREF, TEL_HREF } from "./inquiry";
import type { SeoSettings } from "./seo";

export type SeoFinding = { code: string; file: string; message: string };
export type SeoCheckInput = { dist: string; settings: SeoSettings; fictional: boolean; privateAddress?: string };

const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const attrOf = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? decode(m[1]!) : null;
};
/** The text a visitor sees: the body without scripts, tags removed, entities decoded. */
export const visibleText = (html: string) => squash(decode((/<body[\s\S]*<\/body>/.exec(html)?.[0] ?? "").replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ")));

async function files(dir: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(join(dir, rel), { withFileTypes: true })) {
    if (e.isDirectory()) out.push(...(await files(dir, `${rel}${e.name}/`)));
    else out.push(`${rel}${e.name}`);
  }
  return out.sort();
}
const exists = (p: string) => stat(p).then((s) => s.isFile(), () => false);

type Page = { file: string; path: string; html: string; title: string; description: string | null; robots: string | null; canonical: string | null; noindex: boolean };
const pathOf = (file: string) => (file === "index.html" ? "/" : file.endsWith("/index.html") ? `/${file.slice(0, -"index.html".length)}` : `/${file}`);

/** Every problem in the built site (empty: ready to publish). */
export async function checkDist(o: SeoCheckInput): Promise<SeoFinding[]> {
  const out: SeoFinding[] = [];
  const add = (code: string, file: string, message: string) => out.push({ code, file, message });
  const on = o.settings.indexing === "on";
  const all = await files(o.dist);
  const text = new Map<string, string>();
  for (const f of all) if (/\.(html|css|txt|xml|json|js)$/.test(f) || f === "_headers") text.set(f, await readFile(join(o.dist, f), "utf8"));

  if (on && o.fictional) add("SEO_FICTIONAL_ON", "site.config.json", "架空の店（デモ）のサイトが検索に出る設定（indexing: on）になっています。off にしてください。");

  // pages
  const pages: Page[] = [];
  for (const f of all.filter((x) => x.endsWith(".html") && !x.startsWith("admin/"))) {
    const html = text.get(f)!;
    const robots = (/<meta name="robots" content="([^"]*)">/.exec(html) ?? [])[1] ?? null;
    pages.push({
      file: f,
      path: pathOf(f),
      html,
      title: decode((/<title>([\s\S]*?)<\/title>/.exec(html) ?? [])[1] ?? ""),
      description: (/<meta name="description" content="([^"]*)">/.exec(html) ?? [])[1] !== undefined ? decode(/<meta name="description" content="([^"]*)">/.exec(html)![1]!) : null,
      robots,
      canonical: (/<link rel="canonical" href="([^"]*)">/.exec(html) ?? [])[1] ?? null,
      noindex: robots !== null && /noindex/.test(robots),
    });
  }
  const indexable = pages.filter((p) => !p.noindex && p.file !== "404.html");

  // robots meta for the mode
  for (const p of pages) {
    if (!on && p.robots?.replace(/\s/g, "") !== "noindex,nofollow") add("SEO_ROBOTS_META", p.file, `検索に出さない設定なのに、この頁に「noindex, nofollow」がありません（${p.file}）。`);
    if (on && p.file === "404.html" && !p.noindex) add("SEO_ROBOTS_META", p.file, "404 の頁に noindex がありません。");
    if (on && p.file === "index.html" && p.noindex) add("SEO_ROBOTS_META", p.file, "検索に出す設定なのに、トップ頁が noindex になっています。");
  }
  for (const p of pages) {
    if (/<style[\s>]|\sstyle="/i.test(p.html)) add("SEO_INLINE_STYLE", p.file, `頁に直接書いたスタイル（style 属性・<style>）があります（${p.file}）。CSP（style-src 'self'）で止まるので、style.css に移してください。`);
    for (const m of p.html.matchAll(/<script\b([^>]*)>/gi)) if (!/\ssrc="/i.test(m[1]!) && !/type="application\/ld\+json"/i.test(m[1]!)) add("SEO_INLINE_SCRIPT", p.file, `頁に直接書いたスクリプトがあります（${p.file}）。CSP で止まります。`);
    // review #417 L3: inline event handlers (onclick="…" and the like) are scripts too
    if (/<[a-z][^>]*\son[a-z]+\s*=/i.test(p.html)) add("SEO_INLINE_HANDLER", p.file, `頁に直接書いたイベント処理（onclick などの属性）があります（${p.file}）。CSP で止まります。`);
    if (/<iframe[\s>]/i.test(p.html)) add("SEO_CSP_FRAME", p.file, `埋め込み（iframe）があります（${p.file}）。地図などの埋め込みは CSP の frame-src の許可が要ります（csp.ts の MAPS_EMBED_CSP）。`);
  }
  for (const p of pages) if (!p.title) add("SEO_TITLE_MISSING", p.file, `頁の題名（title）がありません（${p.file}）。`);

  // _headers
  const headers = text.get("_headers");
  if (headers === undefined) add("SEO_HEADERS_MISSING", "_headers", "_headers がありません（検索に出さない指示をファイルにも付けるために必要です）。");
  else {
    const rules = parseHeaders(headers);
    // the headers a request would get, by Cloudflare's documented rules (headersFor)
    const at = (path: string) => headersFor(rules, path);
    const sitewide = at("/")["x-robots-tag"] ?? "";
    if (!on && sitewide.replace(/\s/g, "") !== "noindex,nofollow") add("SEO_HEADERS", "_headers", "検索に出さない設定なのに、_headers の「/*」に「X-Robots-Tag: noindex, nofollow」がありません。");
    if (on && /noindex/.test(sitewide)) add("SEO_HEADERS", "_headers", "検索に出す設定なのに、_headers がサイト全体を noindex にしています。");
    if (on && !/noindex/.test(at("/admin/")["x-robots-tag"] ?? "")) add("SEO_HEADERS", "_headers", "管理画面（/admin/）に X-Robots-Tag: noindex がありません。");
    // Content-Security-Policy (csp.ts): present, strict, exactly the hosts the site's features need
    const beacon = [...text.entries()].some(([f, t]) => f.endsWith(".html") && !f.startsWith("admin/") && t.includes(BEACON_SRC));
    for (const msg of cspProblems(at("/")["content-security-policy"] ?? "", beacon)) add("SEO_CSP", "_headers", msg);
    const adminCsp = at("/admin/")["content-security-policy"] ?? "";
    if (adminCsp !== ADMIN_HEADER_CSP) add("SEO_CSP_ADMIN", "_headers", `管理画面（/admin/）のヘッダの CSP は「${ADMIN_HEADER_CSP}」だけにしてください（店の頁の CSP が重なると管理画面が動きません）。今は「${adminCsp || "なし"}」です。`);
  }

  // robots.txt
  const robots = text.get("robots.txt");
  if (robots === undefined) add("SEO_ROBOTS_TXT_MISSING", "robots.txt", "robots.txt がありません。");
  else {
    const disallow = robots.split("\n").map((l) => /^\s*Disallow:\s*(\S*)/i.exec(l)?.[1]).filter((x): x is string => x !== undefined && x !== "");
    const blocked = (p: string) => disallow.some((d) => p.startsWith(d));
    for (const p of pages.filter((x) => (on ? !x.noindex : true))) if (blocked(p.path)) add("SEO_ROBOTS_DISALLOW", "robots.txt", `robots.txt が頁「${p.path}」の読み取りを止めています。止めると noindex も読まれず、外から検索に出ることがあります。Disallow を外してください。`);
    const sitemapLines = robots.split("\n").filter((l) => /^\s*Sitemap:/i.test(l)).map((l) => l.replace(/^\s*Sitemap:\s*/i, "").trim());
    if (!on && sitemapLines.length) add("SEO_ROBOTS_SITEMAP", "robots.txt", "検索に出さない設定なのに、robots.txt に Sitemap の行があります。");
    if (on && (sitemapLines.length !== 1 || sitemapLines[0] !== `${o.settings.siteUrl}/sitemap.xml`)) add("SEO_ROBOTS_SITEMAP", "robots.txt", `robots.txt の Sitemap の行は「${o.settings.siteUrl}/sitemap.xml」1 行だけにしてください。`);
  }

  // sitemap.xml = canonical = existing indexable pages
  const sitemap = text.get("sitemap.xml");
  if (!on && sitemap !== undefined) add("SEO_SITEMAP_PRESENT", "sitemap.xml", "検索に出さない設定なのに sitemap.xml があります。");
  if (on) {
    if (sitemap === undefined) add("SEO_SITEMAP_MISSING", "sitemap.xml", "sitemap.xml がありません。");
    const locs = [...(sitemap ?? "").matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => decode(m[1]!));
    const seen = new Set<string>();
    for (const loc of locs) {
      if (seen.has(loc)) add("SEO_SITEMAP_TWICE", "sitemap.xml", `サイトマップに同じ URL が 2 回あります（${loc}）。`);
      seen.add(loc);
      if (!loc.startsWith(`${o.settings.siteUrl}/`)) {
        add("SEO_SITEMAP_URL", "sitemap.xml", `サイトマップの URL がサイトの住所（${o.settings.siteUrl}）で始まっていません（${loc}）。`);
        continue;
      }
      const path = loc.slice(o.settings.siteUrl!.length);
      if (/^\/(admin|design|media)\//.test(path) || !path.endsWith("/")) add("SEO_SITEMAP_PATH", "sitemap.xml", `サイトマップに頁ではないもの（管理画面・デザイン画像・写真など）が入っています（${path}）。`);
      const page = pages.find((p) => p.path === path);
      if (!page) add("SEO_SITEMAP_MISSING_PAGE", "sitemap.xml", `サイトマップにある頁が存在しません（${path}）。消した・非表示にした施工実績が残っていないか確かめてください。`);
      else {
        if (page.noindex) add("SEO_SITEMAP_NOINDEX", "sitemap.xml", `サイトマップに検索に出さない（noindex の）頁が入っています（${path}）。`);
        if (page.canonical !== loc) add("SEO_CANONICAL", page.file, `頁の正規の URL（canonical）がサイトマップの URL と違います（${page.canonical ?? "なし"} / ${loc}）。`);
      }
    }
    for (const p of indexable) if (!seen.has(`${o.settings.siteUrl}${p.path}`)) add("SEO_SITEMAP_LEFT_OUT", "sitemap.xml", `検索に出す頁がサイトマップにありません（${p.path}）。`);
  }

  // unique titles / descriptions among indexable pages
  for (const key of ["title", "description"] as const) {
    const by = new Map<string, string>();
    for (const p of indexable) {
      const v = p[key];
      if (v === null || v === "") {
        if (key === "description" && on) add("SEO_DESCRIPTION_MISSING", p.file, `検索に出す頁に説明文（meta description）がありません（${p.path}）。`);
        continue;
      }
      const other = by.get(v);
      if (other) add(key === "title" ? "SEO_TITLE_DUPLICATE" : "SEO_DESCRIPTION_DUPLICATE", p.file, `検索に出す頁の${key === "title" ? "題名" : "説明文"}が重なっています（${other} と ${p.path}）。`);
      else by.set(v, p.path);
    }
  }

  // internal links, pictures, alt / width / height
  for (const p of pages) {
    for (const m of p.html.matchAll(/<(a|link)\s[^>]*href="([^"]*)"[^>]*>/g)) {
      const href = decode(m[2]!);
      // inquiry paths (inquiry.ts): right formats; none at all on a fictional site
      const contact = /^tel:/i.test(href) ? "tel" : /^mailto:/i.test(href) ? "mail" : /^https?:\/\/(line\.me|lin\.ee|page\.line\.me)\//i.test(href) ? "line" : null;
      if (contact && o.fictional) add("SEO_CONTACT_FICTIONAL", p.file, `架空の店（デモ）の頁に、実際の問い合わせ先のリンクがあります（${href}）。`);
      else if (contact === "tel" && !TEL_HREF.test(href)) add("SEO_CONTACT_TEL", p.file, `電話のリンクの形が正しくありません（「${href}」）。tel:+81 から始まる数字だけにしてください（空の tel: は押してもつながりません）。`);
      else if (contact === "mail" && !MAILTO_HREF.test(href)) add("SEO_CONTACT_MAIL", p.file, `メールのリンクの形が正しくありません（「${href}」）。`);
      else if (contact === "line" && !LINE_HREF.test(href)) add("SEO_CONTACT_LINE", p.file, `LINE のリンクが公式の形（https://line.me/R/ti/p/%40ID）ではありません（「${href}」）。`);
      if (isOffSite(href) || href === "") continue;
      await checkTarget(o.dist, p, href, all, text, add);
    }
    for (const m of p.html.matchAll(/<img\s[^>]*>/g)) {
      const tag = m[0];
      const src = attrOf(tag, "src") ?? "";
      if (attrOf(tag, "alt") === null || attrOf(tag, "alt")!.trim() === "") add("SEO_IMG_ALT", p.file, `写真に説明（alt）がありません（${src}）。`);
      if (attrOf(tag, "width") === null || attrOf(tag, "height") === null) add("SEO_IMG_SIZE", p.file, `写真に幅と高さ（width / height）がありません（${src}）。`);
      if (src && !isOffSite(src)) await checkTarget(o.dist, p, src, all, text, add);
    }
  }

  // JSON-LD: parses, only visible facts
  for (const p of pages) {
    const visible = visibleText(p.html);
    for (const m of p.html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      let data: unknown;
      try {
        data = JSON.parse(m[1]!);
      } catch {
        add("SEO_JSONLD_PARSE", p.file, "構造化データ（JSON-LD）が読み取れません。");
        continue;
      }
      for (const v of jsonLdTexts(data)) if (!visible.includes(squash(v))) add("SEO_JSONLD_NOT_VISIBLE", p.file, `構造化データに頁に書かれていない情報があります（「${v}」）。頁に見えている事実だけを入れてください。`);
    }
  }

  // a private address appears nowhere
  // (review L1: the exact stored address string only — a differently written form of it is not caught)
  if (o.privateAddress) for (const [f, t] of text) if (t.includes(o.privateAddress)) add("SEO_PRIVATE_ADDRESS", f, `非公開にした住所が公開のファイルに入っています（${f}）。営業時間の補足・臨時休業・お知らせ・施工実績の説明を確かめてください。`);
  return out;
}

/** Not a file of this site: any URL with a scheme (https:, mailto:, tel:, sms:, line: …) or protocol-relative (//host). */
export const isOffSite = (href: string) => /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//");

/** The string facts of a JSON-LD value: every string leaf except @context / @type and URLs (url, item, dayOfWeek). */
function jsonLdTexts(v: unknown, key = ""): string[] {
  if (typeof v === "string") return key.startsWith("@") || /^https?:\/\//.test(v) ? [] : [v];
  if (Array.isArray(v)) return v.flatMap((x) => jsonLdTexts(x, key));
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => jsonLdTexts(x, k));
  return [];
}

async function checkTarget(dist: string, page: Page, href: string, all: readonly string[], text: ReadonlyMap<string, string>, add: (code: string, file: string, message: string) => void) {
  const [beforeHash, hash] = href.split("#", 2) as [string, string | undefined];
  const pathPart = beforeHash.split("?")[0]!;
  const base = posix.dirname(`/${page.file}`);
  const abs = pathPart === "" ? page.path : posix.normalize(pathPart.startsWith("/") ? pathPart : posix.join(base, pathPart));
  const rel = abs.endsWith("/") ? `${abs.slice(1)}index.html` : abs.slice(1);
  if (!all.includes(rel) || !(await exists(join(dist, rel)))) {
    add(abs.startsWith("/works/") ? "SEO_LINK_BROKEN_WORK" : "SEO_LINK_BROKEN", page.file, `リンク先が見つかりません（${href}）。消した・非表示にした施工実績へのリンクが残っていないか確かめてください。`);
    return;
  }
  if (hash && rel.endsWith(".html") && !new RegExp(`\\sid="${hash.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).test(text.get(rel) ?? "")) add("SEO_LINK_ANCHOR", page.file, `リンク先の頁に「#${hash}」の場所がありません（${href}）。`);
}

/** Cloudflare Pages' _headers: a path line, then indented `Name: value` lines (developers.cloudflare.com/pages/configuration/headers/). */
export type HeaderRule = { pattern: string; headers: { name: string; value: string; detach?: true }[] };
export function parseHeaders(text: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (/^\s/.test(line)) {
      const detach = /^\s+!\s*(\S+)\s*$/.exec(line);
      const m = /^\s+([^:!]+):\s*(.*)$/.exec(line);
      if (detach && rules.length) rules[rules.length - 1]!.headers.push({ name: detach[1]!, value: "", detach: true });
      else if (m && rules.length) rules[rules.length - 1]!.headers.push({ name: m[1]!.trim(), value: m[2]!.trim() });
    } else rules.push({ pattern: line.trim(), headers: [] });
  }
  return rules;
}

/**
 * The headers Cloudflare Pages would send for a path, by its documented rules (developers.cloudflare.com/pages/
 * configuration/headers/): rules in file order; every matching rule's headers are inherited; a header set twice is
 * joined with ", "; `! Name` removes what earlier rules set. `*` is one greedy splat (it may match nothing here — an
 * assumption, unverified on Pages), `:name` one path segment; absolute-URL patterns are not used by our files.
 * Header names in lower case.
 */
export function headersFor(rules: readonly HeaderRule[], path: string, o: { splatMatchesEmpty?: boolean } = {}): Record<string, string> {
  const out: Record<string, string> = {};
  // (review #417 H: `splatMatchesEmpty: false` reads `*` as one or more characters — the other possible reading)
  const splat = o.splatMatchesEmpty === false ? ".+" : ".*";
  for (const r of rules) {
    if (!r.pattern.startsWith("/")) continue;
    const re = new RegExp(`^${r.pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, splat).replace(/:[A-Za-z]\w*/g, "[^/]+")}$`);
    if (!re.test(path)) continue;
    for (const h of r.headers) {
      const k = h.name.toLowerCase();
      if (h.detach) delete out[k];
      else out[k] = out[k] ? `${out[k]}, ${h.value}` : h.value;
    }
  }
  return out;
}

/** What is wrong with the shop pages' CSP (empty: fine). `beacon`: a page carries the Web Analytics beacon. */
export function cspProblems(csp: string, beacon: boolean): string[] {
  if (!csp) return ["店の頁に Content-Security-Policy がありません（_headers の「/*」）。"];
  const parse = (policy: string) => policy.split(";").map((x) => x.trim()).filter(Boolean).map((x) => { const [k, ...v] = x.split(/\s+/); return [k!.toLowerCase(), v.join(" ")] as const; });
  const actual = parse(csp);
  const out: string[] = [];
  // review #417 L2: a directive named twice — browsers enforce the first and ignore the rest
  const seen = new Set<string>();
  for (const [k] of actual) {
    if (seen.has(k)) out.push(`CSP に ${k} が 2 回あります（ブラウザは最初の 1 つだけを使います）。`);
    seen.add(k);
  }
  // review #417 L1: every directive exactly as the site's features need (csp.ts), nothing missing, nothing extra
  const expected = new Map(parse(shopCsp({ analytics: beacon })));
  const got = new Map([...actual].reverse());
  for (const [k, v] of expected) if (got.get(k) !== v) out.push(`CSP の ${k} は「${v}」にしてください（今は「${got.get(k) ?? "なし"}」）。`);
  for (const k of got.keys()) if (!expected.has(k)) out.push(`CSP に要らない指定 ${k} があります（「${got.get(k)}」）。`);
  if (/'unsafe-inline'|'unsafe-eval'|'unsafe-hashes'|(^|\s)\*(\s|;|$)/.test(csp)) out.push("CSP に 'unsafe-inline'・'unsafe-eval'・* などの緩い許可があります。");
  return out;
}

/** The plain report (one line per finding, Japanese). */
export const seoReport = (findings: readonly SeoFinding[]) => (findings.length ? findings.map((f) => `- [${f.code}] ${f.message}`).join("\n") : "SEO の確かめ: 問題はありません。");

/** CLI input from a delivery repository: its site.config.json (site, seo) and content/shop.json (address, addressPublic). */
export async function inputOfRepo(root: string, dist = join(root, "dist")): Promise<SeoCheckInput> {
  const { SHOP_SITES } = await import("./shop-site");
  const config = JSON.parse(await readFile(join(root, "site.config.json"), "utf8")) as { site?: string; seo?: { indexing?: string; siteUrl?: string } };
  const site = SHOP_SITES.find((s) => s.id === config.site);
  const shop = JSON.parse(await readFile(join(root, "content", "shop.json"), "utf8")) as { address?: string; addressPublic?: boolean };
  const indexing = config.seo?.indexing === "on" ? "on" : "off";
  return {
    dist,
    settings: { indexing, ...(config.seo?.siteUrl ? { siteUrl: config.seo.siteUrl.replace(/\/+$/, "") } : {}) },
    fictional: site?.seo?.fictional ?? true,
    ...(shop.addressPublic === false && shop.address ? { privateAddress: shop.address.trim() } : {}),
  };
}

// (the delivery build loads this file as an ES module, where `require` does not exist)
if (typeof require !== "undefined" && require.main === module) {
  const arg = (k: string) => (process.argv.indexOf(k) > 0 ? process.argv[process.argv.indexOf(k) + 1] : undefined);
  const root = arg("--root");
  if (!root) {
    process.stdout.write('{"status":"refused","code":"ARGS_INVALID"}\n');
    process.exit(2);
  }
  inputOfRepo(resolve(root), arg("--dist") ? resolve(arg("--dist")!) : undefined)
    .then(checkDist)
    .then((f) => {
      process.stdout.write(`${seoReport(f)}\n`);
      process.exit(f.length ? 1 : 0);
    });
}
