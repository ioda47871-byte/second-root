/**
 * DEV-380 studio pack (LOCAL PROTOTYPE): the checks between the editor's content and what the site may publish.
 *
 *   loadStudio(root)             reads content/{case,concept,guide,news}/<uuid>.json, each validated (strict: an unknown
 *                                key is refused), file named by its id, slugs unique per collection and not reserved.
 *                                A missing folder is an empty collection; any other read error, a symlink, a non-file,
 *                                more than MAX_ENTRIES files or one over MAX_ENTRY_BYTES stops (review #hwb26g T3)
 *   readLedger(root)             the permission ledger, permissions/case-permissions.json — on the protected branch,
 *                                outside the CMS's folders (the CMS configuration has no collection for it)
 *   publicStudio(content, ledger, origin, mediaShas)
 *                                what the site may publish (review #hwb26g S1: the ledger is bound to the CONTENT it
 *                                approved, not to field names):
 *                                - a visible case is published only when the ledger lists it AND the case's whole entry
 *                                  still has the SHA-256 the owner approved (entrySha256): any edit after approval —
 *                                  a field, a title, a hidden flag — stops the build until it is approved again
 *                                - of a case's identifying fields only those the ledger allows are written out; a
 *                                  voice or a number also needs an evidence id; an allowed picture must still have the
 *                                  approved bytes (imageSha256)
 *                                - every concept is noindex, outside the sitemap, with the fixed notice; its picture's
 *                                  alt says （自主制作）; a guide's related concept carries the fixed label
 *                                - `media`: the ONLY pictures the build may copy to the public output (approved case
 *                                  pictures and visible concepts' pictures). A withheld picture is never copied, so it has
 *                                  no URL to reach directly
 *                                - auxiliary: every withheld value of EVERY case (hidden ones too) is searched for, in a
 *                                  normalised form (NFKC, no spaces, lower case), in the whole output
 *   checkPublishedFiles(files, media)
 *                                the built site's file list against `media`: a picture under media/ that is not in it
 *                                stops (a copy step that copied too much, an OG image, a stray file)
 *   checkCmsChange(paths)        the paths a CMS change may touch (names only; studio/cms-diff-check.ts checks the
 *                                git diff itself: modes, renames, deletions, sizes, formats, metadata)
 *
 * Errors carry a code (StudioError.code) and the file / entry they are about.
 */
import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { CASE_EVIDENCE_FIELDS, CASE_PERMISSION_FIELDS, RESERVED_SLUGS, STUDIO_BASE, STUDIO_COLLECTION_SPECS, STUDIO_SCHEMAS, UUID_RE, type Case, type CasePermissionField, type Concept, type Guide, type News, type StudioCollectionId } from "./studio-model";

export class StudioError extends Error {
  constructor(
    readonly code: string,
    readonly where: string,
  ) {
    super(`${code} ${where}`);
  }
}

/** Fixed text (code, not content): shown on every concept page and next to every concept a guide points at. */
export const CONCEPT_NOTICE = "これは Second Root の自主制作です。実在のお店の依頼・実績ではありません。";
export const CONCEPT_LABEL = "自主制作の例";
export const CONCEPT_ALT_MARK = "（自主制作）";
export const LEDGER_PATH = "permissions/case-permissions.json";
export const MAX_ENTRIES = 500;
export const MAX_ENTRY_BYTES = 64 * 1024;

export type StudioContent = { case: Case[]; concept: Concept[]; guide: Guide[]; news: News[] };

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
/** The SHA-256 of an entry as the owner approves it: its JSON with the keys sorted (file formatting does not matter). */
export const entrySha256 = (entry: Record<string, unknown>): string => sha256(JSON.stringify(Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)))));
/** A value as the leak search compares it: NFKC, no white space, lower case. */
const norm = (s: string) => s.normalize("NFKC").replace(/\s+/g, "").toLowerCase();

export async function loadStudio(root: string): Promise<StudioContent> {
  const out = {} as Record<StudioCollectionId, unknown[]>;
  for (const id of Object.keys(STUDIO_COLLECTION_SPECS) as StudioCollectionId[]) {
    const rel = STUDIO_COLLECTION_SPECS[id].path;
    const dir = join(root, rel);
    let names: string[];
    try {
      names = (await readdir(dir)).sort();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") names = [];
      else throw new StudioError("CONTENT_UNREADABLE", rel);
    }
    if (names.length > MAX_ENTRIES) throw new StudioError("CONTENT_TOO_MANY", rel);
    const slugs = new Set<string>();
    out[id] = [];
    for (const n of names) {
      const where = `${rel}/${n}`;
      const st = await lstat(join(dir, n));
      if (!st.isFile()) throw new StudioError("CONTENT_NOT_A_FILE", where);
      if (!n.endsWith(".json")) throw new StudioError("CONTENT_UNEXPECTED_FILE", where);
      if (st.size > MAX_ENTRY_BYTES) throw new StudioError("CONTENT_TOO_LARGE", where);
      let raw: unknown;
      try {
        raw = JSON.parse(await readFile(join(dir, n), "utf8"));
      } catch {
        throw new StudioError("CONTENT_INVALID", where);
      }
      const r = (STUDIO_SCHEMAS[id] as z.ZodTypeAny).safeParse(raw);
      if (!r.success) throw new StudioError("CONTENT_INVALID", `${where} ${r.error.issues.map((i) => `${i.path.join(".")}:${i.message}`).join(", ")}`);
      const e = r.data as { id: string; slug: string };
      if (n !== `${e.id}.json`) throw new StudioError("CONTENT_FILE_NAME", where);
      if ((RESERVED_SLUGS[id] as readonly string[]).includes(e.slug)) throw new StudioError("CONTENT_SLUG_RESERVED", `${where} ${e.slug}`);
      if (slugs.has(e.slug)) throw new StudioError("CONTENT_SLUG_DUPLICATE", `${where} ${e.slug}`);
      slugs.add(e.slug);
      out[id].push(e);
    }
  }
  return out as unknown as StudioContent;
}

const Sha = z.string().regex(/^[0-9a-f]{64}$/);
/** An evidence id: a record the owner keeps outside the repository (never the text itself). */
const EvidenceId = z.string().regex(/^[A-Z]{2,8}-[0-9A-Za-z-]{1,40}$/);
const LedgerEntry = z.strictObject({
  /** the SHA-256 of the whole case entry the owner approved (entrySha256); any later edit needs a new approval */
  entrySha256: Sha,
  allow: z.array(z.enum(CASE_PERMISSION_FIELDS)),
  /** the approved picture's bytes, when `image` is allowed */
  imageSha256: Sha.optional(),
  evidence: z.strictObject({ voice: EvidenceId.optional(), numbers: EvidenceId.optional() }).default({}),
  approvedBy: z.string().min(1),
  approvedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export const PermissionLedger = z.strictObject({ schema: z.literal("case_permissions_v2"), cases: z.record(z.string().regex(UUID_RE), LedgerEntry) });
export type PermissionLedger = z.infer<typeof PermissionLedger>;

export async function readLedger(root: string): Promise<PermissionLedger> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(join(root, LEDGER_PATH), "utf8"));
  } catch {
    throw new StudioError("LEDGER_MISSING", LEDGER_PATH);
  }
  const r = PermissionLedger.safeParse(raw);
  if (!r.success) throw new StudioError("LEDGER_INVALID", LEDGER_PATH);
  return r.data;
}

/** The SHA-256 of every picture under media/ (path as content writes it: "/media/<name>"). */
export async function mediaShasOf(root: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let names: string[];
  try {
    names = await readdir(join(root, "media"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return out;
    throw new StudioError("MEDIA_UNREADABLE", "media");
  }
  for (const n of names) {
    const st = await lstat(join(root, "media", n));
    if (!st.isFile()) throw new StudioError("MEDIA_NOT_A_FILE", `media/${n}`);
    out.set(`/media/${n}`, sha256(await readFile(join(root, "media", n))));
  }
  return out;
}

export type StudioPage = { path: string; robots: "index, follow" | "noindex, nofollow"; canonical: string; inSitemap: boolean; data: Record<string, unknown> };
export type StudioPublic = { pages: StudioPage[]; sitemap: string[]; media: string[] };

const nonEmpty = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== "" && v !== undefined && !(Array.isArray(v) && v.length === 0)));

export function publicStudio(content: StudioContent, ledger: PermissionLedger, origin: string, mediaShas: ReadonlyMap<string, string>): StudioPublic {
  const pages: StudioPage[] = [];
  const media = new Set<string>();
  const withheld: { value: string; where: string }[] = [];
  const page = (path: string, index: boolean, data: Record<string, unknown>) =>
    pages.push({ path, robots: index ? "index, follow" : "noindex, nofollow", canonical: `${origin}${path}`, inSitemap: index, data: nonEmpty(data) });

  const cases = content.case.filter((c) => c.visible);
  const concepts = content.concept.filter((c) => c.visible);
  const caseIds = new Set(content.case.map((c) => c.id));
  const conceptById = new Map(content.concept.map((c) => [c.id, c]));

  // every identifying value of a hidden case is withheld (it may not leak through another page)
  for (const c of content.case.filter((x) => !x.visible)) for (const f of CASE_PERMISSION_FIELDS) if (c[f]) withheld.push({ value: c[f], where: `case/${c.id}.${f}` });

  for (const c of cases) {
    const where = `case/${c.id}`;
    const entry = ledger.cases[c.id];
    if (!entry) throw new StudioError("CASE_NOT_PERMITTED", where);
    if (entrySha256(c) !== entry.entrySha256) throw new StudioError("APPROVAL_STALE", where);
    const allowed = new Set<CasePermissionField>(entry.allow);
    const data: Record<string, unknown> = { slug: c.slug, title: c.title, trade: c.trade, scope: c.scope, problem: c.problem, organized: c.organized, made: c.made, publishedAt: c.publishedAt, seoTitle: c.seoTitle, seoDescription: c.seoDescription };
    for (const f of CASE_PERMISSION_FIELDS) {
      const v = c[f];
      if (v === "") continue;
      if (!allowed.has(f)) {
        // (a withheld picture's alt text goes with it but is not searched for: it describes the picture and may share
        // words with the title; the shop's name, which identifies it, is withheld and searched for on its own)
        withheld.push({ value: v, where: `${where}.${f}` });
        continue;
      }
      if ((CASE_EVIDENCE_FIELDS as readonly string[]).includes(f) && !entry.evidence[f as "voice" | "numbers"]) throw new StudioError("EVIDENCE_MISSING", `${where}.${f}`);
      if (f === "image") {
        const actual = mediaShas.get(v);
        if (!actual) throw new StudioError("IMAGE_MISSING", `${where} ${v}`);
        if (!entry.imageSha256 || actual !== entry.imageSha256) throw new StudioError("IMAGE_APPROVAL_STALE", `${where} ${v}`);
        if (!c.imageAlt) throw new StudioError("IMAGE_ALT_MISSING", where);
        media.add(v);
        data.imageAlt = c.imageAlt;
      }
      data[f] = v;
    }
    page(`${STUDIO_BASE.case}${c.slug}/`, true, data);
  }
  for (const c of concepts) {
    if (c.image) {
      if (!c.imageAlt.includes(CONCEPT_ALT_MARK)) throw new StudioError("CONCEPT_ALT_MARK_MISSING", `concept/${c.id}`);
      if (!mediaShas.has(c.image)) throw new StudioError("IMAGE_MISSING", `concept/${c.id} ${c.image}`);
      media.add(c.image);
    }
    const rest: Record<string, unknown> = { ...c };
    delete rest.id;
    delete rest.visible;
    page(`${STUDIO_BASE.concept}${c.slug}/`, false, { ...rest, notice: CONCEPT_NOTICE, label: CONCEPT_LABEL });
  }
  for (const g of content.guide.filter((x) => x.visible)) {
    const where = `guide/${g.id}`;
    for (const id of g.relatedCases) if (!caseIds.has(id)) throw new StudioError("REFERENCE_UNKNOWN", `${where} case ${id}`);
    for (const id of g.relatedConcepts) if (!conceptById.has(id)) throw new StudioError("REFERENCE_UNKNOWN", `${where} concept ${id}`);
    const related = [
      ...g.relatedCases.map((id) => cases.find((c) => c.id === id)).filter((c): c is Case => Boolean(c)).map((c) => ({ path: `${STUDIO_BASE.case}${c.slug}/`, title: c.title })),
      ...g.relatedConcepts.map((id) => conceptById.get(id)!).filter((c) => c.visible).map((c) => ({ path: `${STUDIO_BASE.concept}${c.slug}/`, title: c.title, label: CONCEPT_LABEL })),
    ];
    page(`${STUDIO_BASE.guide}${g.slug}/`, true, { slug: g.slug, title: g.title, category: g.category, body: g.body, publishedAt: g.publishedAt, updatedAt: g.updatedAt, relatedPlan: g.relatedPlan, related, seoTitle: g.seoTitle, seoDescription: g.seoDescription });
  }
  for (const n of content.news.filter((x) => x.visible)) page(`${STUDIO_BASE.news}${n.slug}/`, true, { slug: n.slug, title: n.title, publishedAt: n.publishedAt, body: n.body });

  // every picture a page names must be one the build may copy
  const published = JSON.stringify(pages);
  for (const m of published.match(/\/media\/[A-Za-z0-9][A-Za-z0-9._-]*/g) ?? []) if (!media.has(m)) throw new StudioError("PUBLISHED_MEDIA_NOT_ALLOWED", m);
  // auxiliary: no withheld value, normalised, anywhere in what is published
  const flat = norm(published);
  for (const w of withheld) if (norm(w.value).length >= 2 && flat.includes(norm(w.value))) throw new StudioError("WITHHELD_VALUE_PUBLISHED", w.where);
  return { pages, sitemap: pages.filter((p) => p.inSitemap).map((p) => p.canonical), media: [...media].sort() };
}

/** The built site's files (paths relative to its root) against the pictures it may hold: an extra media/ file stops. */
export function checkPublishedFiles(files: readonly string[], media: readonly string[]): void {
  const allowed = new Set(media.map((m) => m.replace(/^\//, "")));
  for (const f of files) if (/^media\//.test(f) && !allowed.has(f)) throw new StudioError("PUBLISHED_MEDIA_NOT_ALLOWED", f);
}

/** The exact paths a CMS change may touch: an entry file named by a UUID, or a picture. */
export const CMS_PATHS = [/^content\/(case|concept|guide|news)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/, /^media\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(png|jpe?g|webp)$/i];
export const isCmsPath = (p: string) => !p.includes("..") && CMS_PATHS.some((re) => re.test(p));
/** The paths of a CMS change that are NOT allowed (empty: the change only touches content and pictures). */
export const checkCmsChange = (paths: readonly string[]): string[] => paths.filter((p) => !isCmsPath(p));
