import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildSite } from "@/experiments/pages-cms/build";
import { ContentError, loadContent, normalizePhone, phoneOk } from "@/experiments/pages-cms/content-model";
import { Q1_TODAY, writeFixture } from "@/experiments/pages-cms/fixtures";
import { inquiryLinks, lineHref, MAILTO_HREF, mailHref, TEL_HREF, telHref } from "@/experiments/pages-cms/inquiry";
import { cmsSaveIssues } from "@/experiments/pages-cms/pages-cms-validate";
import { checkPagesConfig, cmsSchema, pagesConfig, pagesYaml } from "@/experiments/pages-cms/pages-config";
import { AUTO_SITE, BAKERY_SITE, CAFE_SITE, type ShopSite } from "@/experiments/pages-cms/shop-site";
import { sveltiaYaml } from "@/experiments/pages-cms/sveltia-config";
import { autoSiteWithDesign, writeSyntheticDesign } from "./synthetic-design";

// Owner 2026-11-29 (seo-standard.md §9, seo-keyword-and-inquiry-standard.md §2): phone, email and LINE as plain links
// from the shop's own fields. FICTIONAL and LOCAL: the demo shows none; a non-fictional test copy shows them.

const temps: string[] = [];
const tmp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "sr-pcms-inq-")));
  temps.push(d);
  return d;
};
afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});
const DESIGN_DIR = join(tmp(), "design");
writeSyntheticDesign(DESIGN_DIR);
const AUTO = autoSiteWithDesign(DESIGN_DIR);
const REAL: ShopSite = { ...AUTO, seo: { ...AUTO.seo!, fictional: false } };
const repoOf = async (patch: Record<string, unknown> = {}, site: ShopSite = AUTO_SITE, fixture = "seo-works") => {
  const repo = join(tmp(), "repo");
  await writeFixture(repo, site.fixtures()[fixture]!);
  const f = join(repo, "content", "shop.json");
  writeFileSync(f, JSON.stringify({ ...(JSON.parse(readFileSync(f, "utf8")) as object), ...patch }));
  return repo;
};
const build = async (site: ShopSite, repo: string) => {
  const outDir = join(tmp(), "dist");
  return { ...(await buildSite({ repo, outDir, today: Q1_TODAY, site })), outDir };
};
const htmlFiles = (dir: string, rel = ""): string[] =>
  readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? htmlFiles(dir, `${rel}${e.name}/`) : e.name.endsWith(".html") ? [`${rel}${e.name}`] : []));
const TEL = "tel:+81300000002";
const LINE = "https://line.me/R/ti/p/%40sorairo-test";
const MAIL = `mailto:info@sorairo.example.invalid?subject=${encodeURIComponent("お問い合わせ（架空のカーケア工房 そらいろ）")}`;

describe("inquiry links: the formats", () => {
  it("tel: from the phone as entered (leading 0 → +81, digits only); not a Japanese number → no link", () => {
    expect(telHref("03-0000-0002")).toBe("tel:+81300000002");
    expect(telHref("090-1234-5678")).toBe("tel:+819012345678");
    expect(telHref("(03) 0000 0002")).toBe("tel:+81300000002");
    expect(telHref("+81 3-0000-0002")).toBe("tel:+81300000002");
    expect(telHref("0120-12-3456")).toBe("tel:+81120123456");
    for (const bad of ["", "123", "03-0000", "+1 212 555 0100", "0300000000000"]) expect(telHref(bad), bad).toBeNull();
    // review #415 Medium: the trunk 0 after +81 — "(0)" dropped (as phoneOk does); a bare 0 after +81 is not a number
    expect(telHref("+81 (0)3-1234-5678")).toBe("tel:+81312345678");
    expect(telHref("+81(0)90-1234-5678")).toBe("tel:+819012345678");
    expect(telHref("+81 03-1234-5678")).toBeNull();
    // every number the model accepts gets a link of the checker's form (the two share nationalNumber)
    for (const p of ["03-1234-5678", "+81 (0)3-1234-5678", "+81-3-1234-5678", "(03) 1234 5678", "090-1234-5678", "0120-12-3456"]) {
      expect(phoneOk(p), p).toBe(true);
      expect(telHref(normalizePhone(p)), p).toMatch(TEL_HREF);
    }
    expect(phoneOk("+81 03-1234-5678")).toBe(false);
    expect(TEL_HREF.test("tel:+810312345678")).toBe(false);
    expect(TEL_HREF.test("tel:+81312345678")).toBe(true);
    expect(lineHref("@sorairo-test")).toBe(LINE);
    expect(mailHref("info@sorairo.example.invalid", "架空のカーケア工房 そらいろ")).toBe(MAIL);
  });

  it("only what the shop filled in, in the order phone, LINE, email; none for a fictional site", () => {
    const shop = { name: "店", phone: "03-0000-0002", email: "a@example.invalid", lineId: "@abc" };
    expect(inquiryLinks(shop, false).map((l) => l.kind)).toEqual(["tel", "line", "mail"]);
    expect(inquiryLinks({ ...shop, email: "", lineId: undefined }, false).map((l) => l.kind)).toEqual(["tel"]);
    expect(inquiryLinks({ ...shop, phone: "" }, false).map((l) => l.kind)).toEqual(["line", "mail"]);
    expect(inquiryLinks(shop, true)).toEqual([]);
    // the shown text is the shop's own form
    expect(inquiryLinks(shop, false)[0]).toEqual({ kind: "tel", href: "tel:+81300000002", label: "電話で相談", text: "03-0000-0002" });
  });

  it("the model refuses a malformed email or LINE ID; empty is allowed", async () => {
    const codeOf = async (patch: Record<string, unknown>) => loadContent(await repoOf(patch), AUTO_SITE.profile).then(() => "ok", (e: unknown) => (e instanceof ContentError ? e.code : String(e)));
    for (const email of ["shop", "a@b", "a b@example.invalid", "<a@example.invalid>"]) expect(await codeOf({ email }), email).toBe("CONTENT_INVALID");
    // review #415 Low: ? # & % would let a mailto: gain headers, be cut short or carry escapes — refused (model and CMS)
    const cmsEmail = new RegExp((pagesConfig(cmsSchema(AUTO_SITE.profile)).content.find((c) => c.name === "shop") as unknown as { fields: { name: string; pattern?: { regex: string } }[] }).fields.find((f) => f.name === "email")!.pattern!.regex);
    for (const email of ["a?cc=x@example.invalid", "a@example.invalid?bcc=x@y.z", "a#b@example.invalid", "a&b@example.invalid", "a%0Ab@example.invalid"]) {
      expect(await codeOf({ email }), email).toBe("CONTENT_INVALID");
      expect(cmsEmail.test(email), email).toBe(false);
      expect(MAILTO_HREF.test(`mailto:${email}`), email).toBe(false);
    }
    expect(MAILTO_HREF.test(mailHref("info@example.invalid", "店"))).toBe(true);
    expect(MAILTO_HREF.test("mailto:info@example.invalid?subject=a&bcc=x@example.invalid")).toBe(false);
    for (const lineId of ["abc", "@a", "@含む", "@a b", `@${"a".repeat(41)}`]) expect(await codeOf({ lineId }), lineId).toBe("CONTENT_INVALID");
    expect(await codeOf({ email: "", lineId: "" })).toBe("ok");
    expect(await codeOf({ email: "  info@example.invalid ", lineId: " @abc " })).toBe("ok");
  });
});

describe("inquiry links on the pages", () => {
  it("a real shop: the info band, the header button and the end of every work page carry tel / LINE / mail; no demo note", async () => {
    const r = await build(REAL, await repoOf());
    const order = (html: string) => [...html.matchAll(/<a class="contact-link" href="([^"]+)">/g)].map((m) => m[1]!.replace(/&amp;/g, "&"));
    expect(order(r.html)).toEqual([TEL, LINE, MAIL]);
    expect(r.html).toContain('<a href="#info" class="link">お問い合わせ <span>↗</span></a>');
    expect(r.html).not.toContain("実在する店舗ではありません");
    // the phone is shown as entered, on its link (not twice)
    expect(r.html).toContain(`<a class="contact-link" href="${TEL}"><span>電話で相談</span><span class="sub">03-0000-0002</span></a>`);
    expect(r.html).not.toContain('<p class="tel">');
    for (const f of htmlFiles(r.outDir).filter((x) => x.startsWith("works/"))) {
      const html = readFileSync(join(r.outDir, f), "utf8");
      expect(order(html), f).toEqual([TEL, LINE, MAIL]);
      expect(html, f).toContain('<a href="/#info" class="link">お問い合わせ <span>↗</span></a>');
      expect(html, f).not.toContain("受け付けていません");
    }
    // no LINE script or image: plain links only
    for (const f of htmlFiles(r.outDir)) expect(readFileSync(join(r.outDir, f), "utf8"), f).not.toMatch(/<script(?! type="application\/ld\+json")|line-scdn|lin\.ee/);
  });

  it("the fictional demo: no real tel / mailto / LINE link anywhere (even with the fields filled in); its note stays", async () => {
    const r = await build(AUTO, await repoOf());
    for (const f of htmlFiles(r.outDir)) expect(readFileSync(join(r.outDir, f), "utf8"), f).not.toMatch(/href="(tel:|mailto:|https:\/\/line\.me)/);
    expect(r.html).toContain("実在する店舗ではありません。営業・予約・お問い合わせは受け付けていません。");
    expect(r.html).toContain('<a href="#info" class="link">店舗情報 <span>↗</span></a>');
    expect(r.html).toContain('<p class="tel">03-0000-0002</p>');
  });

  it("only the filled-in fields: no email, no LINE → the phone only; nothing filled → the info link stays 店舗情報", async () => {
    const phoneOnly = await build(REAL, await repoOf({ email: "", lineId: "" }));
    expect([...phoneOnly.html.matchAll(/class="contact-link" href="([^"]+)"/g)].map((m) => m[1])).toEqual([TEL]);
    const none = await build(REAL, await repoOf({ email: "", lineId: "", phone: "" }));
    expect(none.html).not.toContain("contact-link");
    expect(none.html).toContain('<a href="#info" class="link">店舗情報 <span>↗</span></a>');
  });

  it("the bakery and the café are unchanged (no switch in their CMS; their pages never show these links)", async () => {
    for (const site of [BAKERY_SITE, CAFE_SITE]) {
      const repo = await repoOf({ email: "a@example.invalid", lineId: "@abc" }, site, "items-3");
      const r = await build(site, repo);
      expect(r.html, site.id).not.toMatch(/tel:|mailto:|line\.me|contact-link/);
    }
  });
});

describe("inquiry links: the CMS fields (car-care site only)", () => {
  it("Pages CMS and Sveltia get 問い合わせのメールアドレス and LINE 公式アカウントの ID after 電話, optional, with patterns; the bakery's and café's configs are unchanged", () => {
    const fields = (pagesConfig(cmsSchema(AUTO_SITE.profile)).content.find((c) => c.name === "shop") as unknown as { fields: { name: string; type: string; required?: boolean; pattern?: { regex: string } }[] }).fields;
    const at = fields.findIndex((f) => f.name === "phone");
    expect(fields.slice(at + 1, at + 3).map((f) => [f.name, f.type, f.required ?? false])).toEqual([
      ["email", "string", false],
      ["lineId", "string", false],
    ]);
    expect(new RegExp(fields[at + 2]!.pattern!.regex).test("@sorairo-test")).toBe(true);
    expect(new RegExp(fields[at + 2]!.pattern!.regex).test("sorairo")).toBe(false);
    expect(new RegExp(fields[at + 1]!.pattern!.regex).test("info@example.jp")).toBe(true);
    expect(new RegExp(fields[at + 1]!.pattern!.regex).test("")).toBe(true);
    expect(checkPagesConfig(pagesConfig(cmsSchema(AUTO_SITE.profile)))).toEqual([]);
    expect(sveltiaYaml(cmsSchema(AUTO_SITE.profile), { repo: "o/r" })).toMatch(/name: "email"[\s\S]*name: "lineId"/);
    for (const site of [BAKERY_SITE, CAFE_SITE]) expect(pagesYaml(cmsSchema(site.profile)), site.id).not.toMatch(/name: "email"|name: "lineId"/);
  });

  it("a shop file with an email and a LINE ID passes Pages CMS's save checks", async () => {
    const cfg = pagesConfig(cmsSchema(AUTO_SITE.profile));
    const shop = cfg.content.find((c) => c.name === "shop") as unknown as { fields: Parameters<typeof cmsSaveIssues>[0] };
    const saved = JSON.parse(readFileSync(join(await repoOf(), "content", "shop.json"), "utf8")) as Record<string, unknown>;
    expect(saved.email).toBe("info@sorairo.example.invalid");
    expect(cmsSaveIssues(shop.fields, saved, cfg.media.extensions)).toEqual([]);
  });
});
