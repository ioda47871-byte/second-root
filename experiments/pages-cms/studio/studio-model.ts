/**
 * DEV-380 studio pack (2026-12-10, LOCAL PROTOTYPE, FICTIONAL DATA ONLY): the content model of Second Root's own site as
 * a CMS pack — 実案件 (case), 自主制作 (concept), ガイド (guide), お知らせ (news). Requirements: the renewal thread's
 * memo (research/sr-renewal-01/phase1/p15-v2-changes-and-cms-note-v1.md §B) and the CMS integration design v1 §3 A,
 * with the independent review's gates (files/cms/20261209/04-independent-review-chatgpt-v1.md):
 *
 *   - which fields of a real case may be published is NOT a field the editor sets: it comes from a permission ledger
 *     (studio-check.ts PermissionLedger) kept on the protected branch, outside the CMS's folders. A field the ledger does
 *     not allow is never written out; a voice or a number also needs its evidence there.
 *   - the concept type has no voice, result or robots field at all: it is always noindex, outside the sitemap, and the
 *     fictional notice is fixed text in code (studio-check.ts CONCEPT_NOTICE), not content.
 *   - prices, plan conditions and the case / concept labels are code (the renewal's PR #447 owns the prices): no field.
 *
 * Nothing here is wired into the Next.js site; reading these files there is the renewal's P2 (separately approved).
 */
import { z } from "zod";
import type { CollectionSpec } from "../collection-spec";

/** One plain line: no control character, no markup, no link (links are code, not content). */
const Line = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => !/[\u0000-\u001f\u007f]/.test(s), "control_character")
    .refine((s) => !/[<>]|https?:|www\.|:\/\//i.test(s), "markup_or_link");
const Para = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => !/[\u0000-\u0009\u000b-\u001f\u007f]/.test(s), "control_character")
    .refine((s) => !/[<>]|https?:|www\.|:\/\//i.test(s), "markup_or_link");
const Required = (max: number) => Line(max).refine((s) => s.trim().length > 0, "empty");
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const Uuid = z.string().regex(UUID_RE);
/** The page address part: lower-case letters, digits and hyphens (the URL is /case/<slug>/ etc.). */
const Slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const MediaPath = z.union([z.literal(""), z.string().regex(/^\/media\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(png|jpe?g|webp)$/i)]);
/** A real calendar date (2026-02-30 is refused; review #hwb26g T3). */
const IsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "date_invalid");
/** Search title and description: each page's own, plain text, lengths as search results show them. */
const Seo = { seoTitle: Line(60).default(""), seoDescription: Line(160).default("") };
/** The plans a guide may point at, by key. Their names and prices live in the site's code (PR #447), never here. */
export const PLAN_KEYS = ["jisseki", "standard", "full"] as const;

export const Case = z.strictObject({
  id: Uuid,
  slug: Slug,
  title: Required(80),
  /** needs the ledger's permission (the shop's name, its area and the outcome identify a real shop) */
  shopName: Line(80).default(""),
  area: Line(40).default(""),
  trade: Required(40),
  scope: Para(600).default(""),
  problem: Para(1200).default(""),
  organized: Para(1200).default(""),
  made: Para(1200).default(""),
  afterLaunch: Para(1200).default(""),
  /** a customer's words and figures: the ledger's permission AND its evidence, both, or the build stops */
  voice: Para(800).default(""),
  numbers: Para(400).default(""),
  image: MediaPath.default(""),
  imageAlt: Line(120).default(""),
  publishedAt: IsoDate,
  visible: z.boolean().default(true),
  ...Seo,
});
export type Case = z.infer<typeof Case>;
/** The case fields the ledger must allow before they are written out (everything else of a case is the studio's own work). */
export const CASE_PERMISSION_FIELDS = ["shopName", "area", "afterLaunch", "voice", "numbers", "image"] as const;
export type CasePermissionField = (typeof CASE_PERMISSION_FIELDS)[number];
/** Of those, the ones that also need evidence (a source the owner can show). */
export const CASE_EVIDENCE_FIELDS = ["voice", "numbers"] as const;

export const Concept = z.strictObject({
  id: Uuid,
  slug: Slug,
  title: Required(80),
  assumedTrade: Required(40),
  theme: Line(80).default(""),
  intent: Para(1200).default(""),
  infoDesign: Para(1200).default(""),
  craft: Para(1200).default(""),
  ifRealShop: Para(1200).default(""),
  /** the demo's path on this site (/works/...), never an outside address */
  demoPath: z.union([z.literal(""), z.string().regex(/^\/works\/[a-z0-9-]{1,64}\/$/)]).default(""),
  image: MediaPath.default(""),
  /** must say （自主制作） (the renewal memo B3) */
  imageAlt: Line(120).default(""),
  visible: z.boolean().default(true),
  ...Seo,
});
export type Concept = z.infer<typeof Concept>;

export const Guide = z.strictObject({
  id: Uuid,
  slug: Slug,
  title: Required(80),
  category: Required(40),
  body: Para(20000).refine((s) => s.trim().length > 0, "empty"),
  publishedAt: IsoDate,
  updatedAt: IsoDate.optional(),
  relatedCases: z.array(Uuid).max(6).default([]),
  /** a guide that points at a concept shows it with the 「自主制作の例」 label (code adds it, studio-check.ts) */
  relatedConcepts: z.array(Uuid).max(6).default([]),
  relatedPlan: z.enum(PLAN_KEYS).optional(),
  visible: z.boolean().default(true),
  ...Seo,
});
export type Guide = z.infer<typeof Guide>;

export const News = z.strictObject({
  id: Uuid,
  slug: Slug,
  title: Required(80),
  publishedAt: IsoDate,
  body: Para(4000).default(""),
  visible: z.boolean().default(true),
});
export type News = z.infer<typeof News>;

/** The studio pack's collections, in the CollectionSpec shape every pack uses. Separate folders from the shops' works / menu. */
export const STUDIO_COLLECTION_SPECS = {
  case: { id: "case", path: "content/case", titleField: "title", image: { field: "image", list: false, max: 1 } },
  concept: { id: "concept", path: "content/concept", titleField: "title", image: { field: "image", list: false, max: 1 } },
  guide: { id: "guide", path: "content/guide", titleField: "title" },
  news: { id: "news", path: "content/news", titleField: "title" },
} as const satisfies Record<string, CollectionSpec>;
export type StudioCollectionId = keyof typeof STUDIO_COLLECTION_SPECS;
export const STUDIO_SCHEMAS = { case: Case, concept: Concept, guide: Guide, news: News } as const;
/** Each collection's page address. */
export const STUDIO_BASE = { case: "/case/", concept: "/case/concept/", guide: "/guide/", news: "/news/" } as const;
/**
 * Slugs a collection may not use because its address would collide with another page (review #hwb26g T3): a case
 * called "concept" would be /case/concept/, the concepts' list.
 */
export const RESERVED_SLUGS = { case: ["concept"], concept: [], guide: [], news: [] } as const satisfies Record<StudioCollectionId, readonly string[]>;
/** Where the studio's CMS admin page is served (owner 2026-12-10): never the site's /admin (its sales tool), /demo or /api. */
export const STUDIO_ADMIN_PATH = "/cms/";
