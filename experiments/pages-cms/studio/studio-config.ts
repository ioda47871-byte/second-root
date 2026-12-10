/**
 * DEV-380 studio pack (LOCAL PROTOTYPE): the Sveltia CMS configuration of Second Root's own site, generated from the
 * studio model with the same mapping as the shops' (sveltia-config.ts sveltiaConfigFor: the browser fits pictures —
 * WebP, at most 2560 px, metadata removed — before they are committed).
 *
 * What the editor CANNOT reach, by construction: the permission ledger (no collection points at permissions/), robots /
 * canonical / sitemap (no such field: the type decides), the concept notice and labels, prices and plan conditions (code).
 * The admin page is served at /cms/ (owner 2026-12-10, studio-model.ts STUDIO_ADMIN_PATH) — never the site's /admin (its
 * sales tool), /demo or /api; the path is controlled on its own, apart from authentication and noindex.
 */
import { sveltiaConfigFor, type PField, type SveltiaBackend, type SveltiaEntry } from "../sveltia-config";
import { toYaml } from "../pages-config";
import { PLAN_KEYS, STUDIO_COLLECTION_SPECS as S } from "./studio-model";

const ID: PField = { name: "id", label: "ID（自動）", type: "uuid", readonly: true, hidden: true };
const SLUG: PField = { name: "slug", label: "URL の名前（英小文字・数字・ハイフン）", type: "string", required: true, pattern: { regex: "^[a-z0-9][a-z0-9-]{0,63}$", message: "英小文字・数字・ハイフンで、64 文字まで" } };
const line = (name: string, label: string, max: number, required = false, description?: string): PField => ({ name, label, type: "string", ...(required ? { required: true } : {}), ...(description ? { description } : {}), options: { maxlength: max } });
const para = (name: string, label: string, max: number, required = false, description?: string): PField => ({ name, label, type: "text", ...(required ? { required: true } : {}), ...(description ? { description } : {}), options: { maxlength: max } });
const date = (name: string, label: string, required = true): PField => ({ name, label, type: "date", ...(required ? { required: true } : {}), options: { format: "yyyy-MM-dd" } });
const image = (alt: string): PField[] => [
  { name: "image", label: "画像", type: "image", options: { extensions: ["jpg", "jpeg", "png", "webp"] } },
  line("imageAlt", "画像の説明（alt）", 120, false, alt),
];
const visible: PField = { name: "visible", label: "公開する", type: "boolean", default: true };
const seo: PField[] = [line("seoTitle", "検索結果のタイトル", 60), line("seoDescription", "検索結果の説明", 160)];
const PERMISSION_NOTE = "掲載はオーナーの許可台帳で決まります。許可の無い項目は公開されません";

export const STUDIO_ENTRIES: SveltiaEntry[] = [
  {
    name: S.case.id,
    label: "制作事例（実案件）",
    type: "collection",
    path: S.case.path,
    view: { primary: "title", sort: ["publishedAt", "title"] },
    fields: [
      ID,
      SLUG,
      line("title", "タイトル", 80, true),
      line("shopName", "店舗名", 80, false, PERMISSION_NOTE),
      line("area", "地域", 40, false, PERMISSION_NOTE),
      line("trade", "業種", 40, true),
      para("scope", "担当した範囲", 600),
      para("problem", "課題", 1200),
      para("organized", "整理したこと", 1200),
      para("made", "制作したもの", 1200),
      para("afterLaunch", "公開後", 1200, false, PERMISSION_NOTE),
      para("voice", "お客様の声", 800, false, `${PERMISSION_NOTE}。声は根拠の記録も必要です`),
      para("numbers", "数字", 400, false, `${PERMISSION_NOTE}。数字は根拠の記録も必要です`),
      ...image(PERMISSION_NOTE),
      date("publishedAt", "公開日"),
      visible,
      ...seo,
    ],
  },
  {
    name: S.concept.id,
    label: "自主制作",
    type: "collection",
    path: S.concept.path,
    view: { primary: "title", sort: ["title"] },
    fields: [
      ID,
      SLUG,
      line("title", "作品名", 80, true),
      line("assumedTrade", "想定した業種", 40, true),
      line("theme", "テーマ", 80),
      para("intent", "デザインの意図", 1200),
      para("infoDesign", "情報設計", 1200),
      para("craft", "工夫", 1200),
      para("ifRealShop", "実店舗に当てはめるなら", 1200),
      line("demoPath", "デモの場所（/works/〜/）", 80),
      ...image("「（自主制作）」を必ず入れてください"),
      visible,
      ...seo,
    ],
  },
  {
    name: S.guide.id,
    label: "ガイド",
    type: "collection",
    path: S.guide.path,
    view: { primary: "title", sort: ["publishedAt", "title"] },
    fields: [
      ID,
      SLUG,
      line("title", "タイトル", 80, true),
      line("category", "カテゴリ", 40, true),
      para("body", "本文", 20000, true),
      date("publishedAt", "公開日"),
      date("updatedAt", "更新日", false),
      { name: "relatedCases", label: "関連する事例", type: "reference", list: { max: 6 }, options: { collection: S.case.id, value: "{fields.id}", label: "{fields.title}" } },
      { name: "relatedConcepts", label: "関連する自主制作（「自主制作の例」と表示）", type: "reference", list: { max: 6 }, options: { collection: S.concept.id, value: "{fields.id}", label: "{fields.title}" } },
      { name: "relatedPlan", label: "関連する料金プラン", type: "select", options: { values: PLAN_KEYS.map((k) => ({ name: k, label: k })) } },
      visible,
      ...seo,
    ],
  },
  {
    name: S.news.id,
    label: "お知らせ",
    type: "collection",
    path: S.news.path,
    view: { primary: "title", sort: ["publishedAt"] },
    fields: [ID, SLUG, line("title", "タイトル", 80, true), date("publishedAt", "日付"), para("body", "本文", 4000), visible],
  },
];

/**
 * Date fix (2026-12-10, owner-approved, review #pxwne0): the shared mapping picks dates in UTC (input_timezone "utc"), so
 * between 00:00 and 08:59 Japan time 「今日」 gave the previous day. The studio's date fields are picked in Japan time;
 * the stored value stays the date only (YYYY-MM-DD). Only the studio's configuration changes here — the shops' exports
 * are untouched (their dates are a separate, proposed fix).
 */
export const STUDIO_DATE_TIMEZONE = "Asia/Tokyo";
export function studioSveltiaConfig(backend: SveltiaBackend) {
  const cfg = sveltiaConfigFor(STUDIO_ENTRIES, backend);
  const collections = cfg.collections.map((c) => {
    const col = c as Record<string, unknown> & { name: string; folder?: string; fields: Record<string, unknown>[] };
    return { ...col, fields: col.fields.map((f) => (f.widget === "datetime" ? { ...f, input_timezone: STUDIO_DATE_TIMEZONE } : f)) };
  });
  return { ...cfg, collections };
}
export const studioSveltiaYaml = (backend: SveltiaBackend) => `# Generated from the studio model (experiments/pages-cms/studio). Edit the model, not this file.\n${toYaml(studioSveltiaConfig(backend))}`;
