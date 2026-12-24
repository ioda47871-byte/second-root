/**
 * DEV-303 §6.1 row 11, first experiment: the Pages CMS configuration (`.pages.yml` at the shop repository's root),
 * generated from the content model (content-model.ts). Only the information the customer may update is editable
 * (menu items with prices and photos, categories, weekly hours and special closures, announcements, and — owner
 * decision 2026-11-26 — the address and phone with validation, plus the trade extensions the shop turns on); only the
 * shop's name is shown read-only, and nothing reaches the page code, the CSS or the build settings.
 *
 * `pattern` regex flavour: Pages CMS does not document it (its own examples include a PCRE-style "(?s)"), so the
 * patterns here use only what JavaScript and PCRE share (character classes, anchors, a negative lookahead). They are
 * input hints; the build's check (content-model.ts) is the one that decides.
 *
 * Written against the Pages CMS configuration docs as read on 2026-11-26 (https://pagescms.org/docs/configuration/,
 * .../configuration/media/, .../configuration/content/, .../configuration/content/fields/ and the per-type pages
 * .../configuration/fields/<type>/ — there is no index page at .../configuration/fields/:
 * top-level `media` / `content`; content entries `name`, `label`, `type` collection | file, `path`, `format`, `fields`,
 * `filename`, `view`, `operations`; field types string, text, number, boolean, image, date, select, object, reference,
 * uuid; field keys `required`, `readonly`, `hidden`, `description`, `default`, `list`, `options`). Checked offline by
 * PAGES_CONFIG_SCHEMA below (the documented keys only); not yet opened in the real Pages CMS (needs an account and the
 * GitHub App: owner approval).
 */
import { z } from "zod";
import { WORK_PHOTO_MAX, type ShopCollection, type TradeExtension } from "./content-model";
import { PHOTO_LIMITS } from "./photos";
import { SHOP_COLLECTION_SPECS as C } from "./collection-spec";

type Field = {
  name: string;
  label: string;
  type: "string" | "text" | "number" | "boolean" | "image" | "date" | "select" | "object" | "reference" | "uuid";
  required?: boolean;
  readonly?: boolean;
  hidden?: boolean;
  description?: string;
  default?: string | number | boolean;
  pattern?: string | { regex: string; message: string };
  list?: boolean | { min?: number; max?: number; collapsible?: boolean | { collapsed?: boolean; summary?: string } };
  options?: Record<string, unknown>;
  fields?: Field[];
};

const DAYS = [
  { name: "mon", label: "月" },
  { name: "tue", label: "火" },
  { name: "wed", label: "水" },
  { name: "thu", label: "木" },
  { name: "fri", label: "金" },
  { name: "sat", label: "土" },
  { name: "sun", label: "日" },
];
const HHMM = { regex: "^(([01][0-9]|2[0-3]):[0-5][0-9])?$", message: "08:30 のように 24 時間で書きます（空なら表示しません）" };
const ID: Field = { name: "id", label: "ID（自動）", type: "uuid", readonly: true, hidden: true };

/** The configuration as data (what `.pages.yml` holds). */
/**
 * PR (4): the photo limits as the editor sees them (Pages CMS has no size limit option; the build enforces them:
 * photos.ts PHOTO_LIMITS — kept equal by a test).
 */
export const PHOTO_HINT = `JPEG・PNG・WebP、${PHOTO_LIMITS.bytes / 1024 / 1024}MB まで、長い辺 ${PHOTO_LIMITS.maxSide}px まで・${PHOTO_LIMITS.maxPixels / 10_000} 万画素まで・短い辺 ${PHOTO_LIMITS.minSide}px 以上、縦横の比は ${PHOTO_LIMITS.maxRatio}:1 まで（スマートフォンの写真は「中」や「大」のサイズで送ると収まります）`;

/** The CMS pattern for a phone number (the build checks it fully: content-model.ts phoneOk). */
const PHONE = { regex: "^([+＋]?[0-9０-９()（）\\-－ 　]{10,24})?$", message: "例: 03-1234-5678（数字・ハイフン・括弧。全角の数字も使えます。空なら表示しません）" };
/** The CMS pattern for an address (no markup; the build checks it fully: addressOk). */
const ADDRESS = { regex: "^(?![\\s\\S]*([Hh][Tt][Tt][Pp][Ss]?:|[Ww][Ww][Ww]\\.|:\\/\\/))[^<>]{0,120}$", message: "住所は 120 字まで。記号 < > とリンク（http・www）は書けません。前後の空白は保存されたまま残り、構築のときに除きます" };

/** The trade extensions' editor fields (only the ones the shop turns on are in its .pages.yml). */
const EXTENSION_FIELDS: Record<TradeExtension, Field> = {
  sizes: {
    name: "sizes",
    label: "サイズと価格",
    type: "object",
    list: { max: 6, collapsible: { collapsed: true, summary: "{label} {priceDisplay}" } },
    fields: [
      { name: "label", label: "サイズ", type: "string", required: true, options: { maxlength: 20 } },
      { name: "priceDisplay", label: "価格の表示", type: "string", description: "頁にそのまま出ます（税込の総額で書きます）", options: { maxlength: 40 } },
    ],
  },
  allergens: { name: "allergens", label: "アレルゲン（店で確かめたもの）", type: "string", list: { max: 10 }, options: { maxlength: 20 } },
  shelfLife: { name: "shelfLife", label: "日持ち", type: "string", options: { maxlength: 40 } },
};

const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "JPG", "JPEG", "PNG", "WEBP"];

/**
 * Issue #380: the 施工実績 collection (only in the .pages.yml of a shop whose profile turns `works` on). The customer
 * edits 車種, 施工種別, the description, the photos (1 to WORK_PHOTO_MAX, provisional), whether it is shown and its
 * order. The photo's class is not offered: a photo added here is the customer's own (C, the model's default), and a
 * generated material cannot be chosen (content-model.ts Work).
 */
const WORKS_ENTRY = {
  name: C.works.id,
  label: "施工実績",
  type: "collection" as const,
  path: C.works.path,
  format: "json" as const,
  filename: "{id}.json",
  view: { fields: ["vehicle", "service", "visible"], primary: "vehicle", sort: ["displayOrder", "vehicle"], default: { sort: "displayOrder", order: "asc" as const } },
  fields: [
    ID,
    { name: "vehicle", label: "車種", type: "string", required: true, description: "例: 架空車 ワゴン 2019年式", options: { maxlength: 60 } },
    { name: "service", label: "施工の種類", type: "string", required: true, description: "例: ガラスコーティング、車内清掃", options: { maxlength: 40 } },
    { name: "description", label: "ひとこと説明", type: "text", options: { maxlength: 300 } },
    {
      name: "photos",
      label: `写真（1枚以上・${WORK_PHOTO_MAX}枚まで。試行中の上限です）`,
      type: "object",
      list: { min: 1, max: WORK_PHOTO_MAX, collapsible: { collapsed: false, summary: "{role} {imageAlt}" } },
      fields: [
        { name: "image", label: "写真", type: "image", required: true, description: PHOTO_HINT, options: { extensions: IMAGE_EXTENSIONS } },
        { name: "imageAlt", label: "写真の説明（読み上げ用）", type: "string", options: { maxlength: 120 } },
        {
          name: "role",
          label: "施工前・施工後",
          type: "select",
          default: "other",
          description: "施工前と施工後はそれぞれ1件に1枚まで（試行中）。頁で写真に「施工前」「施工後」と出ます",
          options: { values: [{ name: "other", label: "指定なし" }, { name: "before", label: "施工前" }, { name: "after", label: "施工後" }] },
        },
      ],
    },
    { name: "visible", label: "公開する", type: "boolean", default: true },
    { name: "displayOrder", label: "並び順（小さいほど上）", type: "number", default: 0, options: { min: 0, max: 9999 } },
  ] as Field[],
};

/** What a shop's .pages.yml depends on: its trade extensions, (Issue #380) the collections it shows and (owner
 * 2026-11-29) whether the shop can keep its address off the site (addressPrivacy: the 「住所をサイトに表示する」 switch). */
export type PagesOptions = { extensions?: readonly TradeExtension[]; collections?: readonly ShopCollection[]; addressPrivacy?: boolean; inquiryLinks?: boolean };

/** The CMS schema of a shop's profile — the one input of pagesConfig / pagesYaml / sveltiaConfig for that shop. */
export const cmsSchema = (p: { extensions: readonly TradeExtension[]; collections?: readonly ShopCollection[]; addressPrivacy?: boolean; inquiryLinks?: boolean }): PagesOptions => ({
  extensions: p.extensions,
  ...(p.collections ? { collections: p.collections } : {}),
  ...(p.addressPrivacy ? { addressPrivacy: true } : {}),
  ...(p.inquiryLinks ? { inquiryLinks: true } : {}),
});

/**
 * The configuration as data (what `.pages.yml` holds), for a shop with the given trade extensions turned on. Issue #380:
 * with `works` in the collections the 施工実績 collection comes first; without `menu` the menu and its categories are
 * left out. A menu-only shop's configuration is exactly as before.
 */
export function pagesConfig(o: PagesOptions = {}) {
  const on = o.collections ?? ["menu"];
  const menuFields: Field[] = [
    ID,
    { name: "name", label: "商品名", type: "string", required: true, options: { maxlength: 80 } },
    { name: "category", label: "分類", type: "reference", required: true, options: { collection: "categories", value: "{fields.id}", label: "{fields.name}" } },
    { name: "priceDisplay", label: "価格の表示", type: "string", description: "頁にそのまま出ます（例: 480円（税込）、時価）", options: { maxlength: 40 } },
    { name: "description", label: "説明", type: "text", options: { maxlength: 400 } },
    { name: "image", label: "写真", type: "image", description: PHOTO_HINT, options: { extensions: ["jpg", "jpeg", "png", "webp", "JPG", "JPEG", "PNG", "WEBP"] } },
    { name: "imageAlt", label: "写真の説明（読み上げ用）", type: "string", options: { maxlength: 120 } },
    {
      name: "imageKind",
      label: "写真の種類",
      type: "select",
      default: "generated",
      description: "イメージ素材（生成した画像）には頁で「イメージ」と表示します。店で撮った写真に差し替えたら「店の写真（自分で追加）」にします",
      // trade generalisation step 1b (2026-11-30): the select offers exactly the model's three values, so an entry saved
      // with shop_provided or customer_cms is no longer "Invalid option" in Pages CMS. Relabelling a delivered generated
      // picture as a shop photo is still refused by its SHA-256 (CONTENT_GENERATED_AS_SHOP); `shop` (the earlier
      // option) is still read as customer_cms.
      options: {
        values: [
          { name: "generated", label: "イメージ素材（Second Root が用意）" },
          { name: "shop_provided", label: "店の写真（受け渡し済み）" },
          { name: "customer_cms", label: "店の写真（自分で追加）" },
        ],
      },
    },
    { name: "soldOut", label: "売り切れ", type: "boolean", default: false },
    { name: "visible", label: "公開する", type: "boolean", default: true },
    { name: "displayOrder", label: "並び順（小さいほど上）", type: "number", default: 0, options: { min: 0, max: 9999 } },
    ...(o.extensions ?? []).map((x) => EXTENSION_FIELDS[x]),
  ];
  return {
    media: { input: "media", output: "/media", extensions: ["jpg", "jpeg", "png", "webp", "JPG", "JPEG", "PNG", "WEBP"], rename: "safe" },
    content: [
      ...(on.includes("works") ? [WORKS_ENTRY] : []),
      ...(on.includes("menu") ? menuEntries(menuFields) : []),
      o.addressPrivacy || o.inquiryLinks ? shopEntryOf(o) : SHOP_ENTRY,
      NEWS_ENTRY,
    ],
  };
}

/** Owner 2026-11-29: a shop that keeps its address private turns this off — no address on the page or in structured data. */
const ADDRESS_PUBLIC: Field = { name: "addressPublic", label: "住所をサイトに表示する", type: "boolean", default: true, description: "オフにすると、住所は頁にも検索エンジン向けの情報にも出ません" };
/** Owner 2026-11-29 (inquiry paths, inquiry.ts): optional email and LINE ID, shown as links on the page when filled in. */
const EMAIL_FIELD: Field = { name: "email", label: "問い合わせのメールアドレス", type: "string", pattern: { regex: "^([^\\s@<>\"'()\\\\,;:?#&%]+@[^\\s@<>\"'()\\\\,;:?#&%]+\\.[^\\s@<>\"'()\\\\,;:?#&%]+)?$", message: "例: info@example.jp（空なら表示しません）" }, options: { maxlength: 120 } };
const LINE_FIELD: Field = { name: "lineId", label: "LINE 公式アカウントの ID", type: "string", pattern: { regex: "^(@[A-Za-z0-9._-]{2,40})?$", message: "@ から始まる ID（例: @example）。空なら表示しません" }, options: { maxlength: 41 } };
const shopEntryOf = (o: PagesOptions) => {
  const fields = [...SHOP_ENTRY.fields];
  if (o.addressPrivacy) fields.splice(fields.findIndex((f) => f.name === "address") + 1, 0, ADDRESS_PUBLIC as (typeof fields)[number]);
  if (o.inquiryLinks) fields.splice(fields.findIndex((f) => f.name === "phone") + 1, 0, EMAIL_FIELD as (typeof fields)[number], LINE_FIELD as (typeof fields)[number]);
  return { ...SHOP_ENTRY, fields };
};

const menuEntries = (menuFields: Field[]) => [
  {
    name: C.menu.id,
    label: "メニュー",
    type: "collection",
    path: C.menu.path,
    format: "json",
    filename: "{id}.json",
    view: { fields: ["name", "priceDisplay", "soldOut", "visible"], primary: "name", sort: ["displayOrder", "name"], default: { sort: "displayOrder", order: "asc" } },
    fields: menuFields,
  },
  {
    name: C.categories.id,
    label: "分類",
    type: "collection",
    path: C.categories.path,
    format: "json",
    filename: "{id}.json",
    view: { fields: ["name", "visible"], primary: "name", sort: ["displayOrder", "name"], default: { sort: "displayOrder", order: "asc" } },
    fields: [
      ID,
      { name: "name", label: "分類名", type: "string", required: true, options: { maxlength: 40 } },
      { name: "displayOrder", label: "並び順", type: "number", default: 0, options: { min: 0, max: 9999 } },
      { name: "visible", label: "公開する", type: "boolean", default: true },
    ],
  },
];

const SHOP_ENTRY = {
  name: "shop",
  label: "営業時間・臨時休業",
  type: "file",
  path: "content/shop.json",
  format: "json",
  operations: { delete: false },
  fields: [
    // owner decision 2026-11-26: the name stays fixed; address and phone are editable with validation
    { name: "name", label: "店名（変更できません）", type: "string", readonly: true },
    { name: "address", label: "住所", type: "string", pattern: ADDRESS, options: { maxlength: 120 } },
    { name: "phone", label: "電話", type: "string", pattern: PHONE, options: { maxlength: 24 } },
    {
      name: "hours",
      label: "営業時間（曜日ごと）",
      type: "object",
      list: { max: 7, collapsible: { collapsed: true, summary: "{day} {open}–{close}" } },
      fields: [
        { name: "day", label: "曜日", type: "select", required: true, options: { values: DAYS } },
        { name: "closed", label: "定休日", type: "boolean", default: false },
        { name: "open", label: "開店", type: "string", pattern: HHMM },
        { name: "close", label: "閉店", type: "string", pattern: HHMM },
      ],
    },
    { name: "hoursNote", label: "営業時間の補足", type: "string", options: { maxlength: 120 } },
    {
      name: "specialClosures",
      label: "臨時休業",
      type: "object",
      list: { max: 60, collapsible: { collapsed: true, summary: "{date} {note}" } },
      fields: [
        { name: "date", label: "日付", type: "date", required: true, options: { format: "yyyy-MM-dd" } },
        { name: "note", label: "理由など", type: "string", options: { maxlength: 80 } },
      ],
    },
  ],
};

const NEWS_ENTRY = {
  name: C.news.id,
  label: "お知らせ",
  type: "collection",
  path: C.news.path,
  format: "json",
  filename: "{id}.json",
  view: { fields: ["title", "publishedAt", "visible"], primary: "title", sort: ["publishedAt"], default: { sort: "publishedAt", order: "desc" } },
  fields: [
    ID,
    { name: "title", label: "見出し", type: "string", required: true, options: { maxlength: 80 } },
    { name: "body", label: "本文", type: "text", options: { maxlength: 1000 } },
    { name: "publishedAt", label: "日付", type: "date", required: true, options: { format: "yyyy-MM-dd" } },
    { name: "visible", label: "公開する", type: "boolean", default: true },
  ],
};

// ---- the documented schema (offline check) ------------------------------------------------------------------------

const FIELD_OPTIONS: Record<Field["type"], string[]> = {
  string: ["minlength", "maxlength"],
  text: ["minlength", "maxlength"],
  number: ["min", "max"],
  boolean: [],
  image: ["media", "path", "multiple", "extensions", "categories", "unique", "rename"],
  date: ["time", "format", "min", "max", "step"],
  select: ["values", "multiple", "min", "max", "placeholder"],
  object: [],
  reference: ["collection", "multiple", "min", "max", "search", "value", "label"],
  uuid: [],
};
const FieldSchema: z.ZodType<unknown> = z.lazy(() =>
  z
    .strictObject({
      name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
      label: z.union([z.string(), z.literal(false)]).optional(),
      type: z.enum(Object.keys(FIELD_OPTIONS) as [Field["type"], ...Field["type"][]]),
      required: z.boolean().optional(),
      readonly: z.boolean().optional(),
      hidden: z.boolean().optional(),
      description: z.string().optional(),
      default: z.union([z.string(), z.number(), z.boolean()]).optional(),
      pattern: z.union([z.string(), z.strictObject({ regex: z.string(), message: z.string() })]).optional(),
      list: z
        .union([z.boolean(), z.strictObject({ min: z.number().optional(), max: z.number().optional(), collapsible: z.union([z.boolean(), z.strictObject({ collapsed: z.boolean().optional(), summary: z.string().optional() })]).optional() })])
        .optional(),
      options: z.record(z.string(), z.unknown()).optional(),
      fields: z.array(FieldSchema).optional(),
    })
    .superRefine((f, ctx) => {
      for (const k of Object.keys(f.options ?? {})) if (!FIELD_OPTIONS[f.type].includes(k)) ctx.addIssue({ code: "custom", message: `option ${k} is not documented for ${f.type}` });
      if ((f.type === "object") !== (f.fields !== undefined)) ctx.addIssue({ code: "custom", message: "only object fields have fields" });
      if (f.pattern !== undefined && f.type !== "string" && f.type !== "text") ctx.addIssue({ code: "custom", message: "pattern is documented for string and text only" });
      if (f.type === "select" && !Array.isArray(f.options?.values)) ctx.addIssue({ code: "custom", message: "select needs options.values" });
      if (f.type === "reference" && typeof f.options?.collection !== "string") ctx.addIssue({ code: "custom", message: "reference needs options.collection" });
    }),
);
const View = z.strictObject({
  fields: z.array(z.string()).optional(),
  primary: z.string().optional(),
  sort: z.array(z.string()).optional(),
  search: z.array(z.string()).optional(),
  default: z.strictObject({ search: z.string().optional(), sort: z.string().optional(), order: z.enum(["asc", "desc"]).optional() }).optional(),
  layout: z.enum(["list", "tree"]).optional(),
});
const Entry = z
  .strictObject({
    name: z.string().regex(/^[a-z][a-z0-9_-]*$/),
    label: z.string().optional(),
    type: z.enum(["collection", "file"]),
    path: z.string().regex(/^[a-z0-9_./-]+$/),
    format: z.enum(["yaml-frontmatter", "json-frontmatter", "toml-frontmatter", "yaml", "json", "toml", "datagrid", "code", "raw"]).optional(),
    filename: z.union([z.string(), z.strictObject({ template: z.string(), field: z.union([z.boolean(), z.literal("create")]) })]).optional(),
    exclude: z.array(z.string()).optional(),
    subfolders: z.boolean().optional(),
    list: z.boolean().optional(),
    view: View.optional(),
    operations: z.strictObject({ create: z.boolean().optional(), rename: z.boolean().optional(), delete: z.boolean().optional() }).optional(),
    fields: z.array(FieldSchema).min(1),
  })
  .superRefine((e, ctx) => {
    if (e.type === "file" && (e.filename !== undefined || e.view !== undefined)) ctx.addIssue({ code: "custom", message: "filename and view apply to collections only" });
  });
export const PAGES_CONFIG_SCHEMA = z.strictObject({
  media: z.union([
    z.string(),
    z.strictObject({
      input: z.string(),
      output: z.string(),
      extensions: z.array(z.string()).optional(),
      categories: z.array(z.enum(["image", "document", "video", "audio", "compressed", "code", "font", "spreadsheet"])).optional(),
      rename: z.union([z.boolean(), z.enum(["safe", "random"])]).optional(),
    }),
  ]),
  content: z.array(Entry).min(1),
});

/** Names of the documented-schema problems (empty when the configuration matches the documented keys). */
export function checkPagesConfig(config: unknown): string[] {
  const r = PAGES_CONFIG_SCHEMA.safeParse(config);
  if (r.success) {
    const names = (config as ReturnType<typeof pagesConfig>).content.map((c) => c.name);
    const problems: string[] = [];
    if (new Set(names).size !== names.length) problems.push("content names are not unique");
    for (const c of (config as ReturnType<typeof pagesConfig>).content)
      for (const f of c.fields as Field[]) if (f.type === "reference" && !names.includes(String(f.options?.collection))) problems.push(`reference to unknown collection ${String(f.options?.collection)}`);
    return problems;
  }
  return r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
}

// ---- YAML -----------------------------------------------------------------------------------------------------------

/**
 * A small block-YAML writer for this configuration's shape: maps with identifier keys, lists, and scalars written as
 * JSON (strings double-quoted, numbers, booleans) — JSON scalars are valid YAML 1.2 scalars.
 */
export function toYaml(value: unknown, indent = 0): string {
  const pad = " ".repeat(indent);
  const scalar = (v: unknown) => JSON.stringify(v);
  const isScalar = (v: unknown) => v === null || typeof v !== "object";
  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}[]\n`;
    return value
      .map((item) => {
        if (isScalar(item)) return `${pad}- ${scalar(item)}\n`;
        const inner = toYaml(item, indent + 2);
        return `${pad}- ${inner.slice(indent + 2)}`;
      })
      .join("");
  }
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => {
        if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(k)) throw new Error(`key ${k} needs quoting`);
        if (isScalar(v)) return `${pad}${k}: ${scalar(v)}\n`;
        if (Array.isArray(v) && v.every(isScalar)) return `${pad}${k}: [${v.map(scalar).join(", ")}]\n`;
        return `${pad}${k}:\n${toYaml(v, indent + 2)}`;
      })
      .join("");
  }
  return `${pad}${scalar(value)}\n`;
}

export const pagesYaml = (o: PagesOptions = {}) => `# Generated from the content model (experiments/pages-cms). Edit the model, not this file.\n${toYaml(pagesConfig(o))}`;
