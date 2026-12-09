/**
 * DEV-380 studio pack (LOCAL PROTOTYPE): the checks between the editor's content and what the site may publish.
 *
 *   loadStudio(root)             reads content/{case,concept,guide,news}/<uuid>.json, each validated (strict: an unknown
 *                                key is refused), file named by its id, slugs unique per collection
 *   readLedger(root)             the permission ledger, permissions/case-permissions.json — on the protected branch,
 *                                outside the CMS's folders (the CMS configuration has no collection for it)
 *   publicStudio(content, ledger, origin)
 *                                what the site may publish: per page its path, robots, canonical, sitemap membership and
 *                                the public data. A case field the ledger does not allow is left out; a voice / number
 *                                allowed without evidence stops; a case the ledger does not list stops (a real case is
 *                                published only with the owner's approval); every concept is noindex, outside the
 *                                sitemap, with the fixed notice; a guide's related concept carries the fixed label.
 *                                Last, the whole output is searched for every value the ledger did NOT allow (a leak
 *                                through another field stops the build).
 *   checkCmsChange(paths)        the paths a CMS change (a PR from the CMS branch) may touch: content/{case,concept,
 *                                guide,news}/*.json and media pictures — never code, the ledger, the CI or the CMS
 *                                configuration (review gate 3: the editor's side cannot change what checks it)
 *
 * Errors carry a code (StudioError.code) and the file / entry they are about.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { CASE_EVIDENCE_FIELDS, CASE_PERMISSION_FIELDS, STUDIO_BASE, STUDIO_COLLECTION_SPECS, STUDIO_SCHEMAS, UUID_RE, type Case, type CasePermissionField, type Concept, type Guide, type News, type StudioCollectionId } from "./studio-model";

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

export type StudioContent = { case: Case[]; concept: Concept[]; guide: Guide[]; news: News[] };

export async function loadStudio(root: string): Promise<StudioContent> {
  const out = {} as Record<StudioCollectionId, unknown[]>;
  for (const id of Object.keys(STUDIO_COLLECTION_SPECS) as StudioCollectionId[]) {
    const dir = join(root, STUDIO_COLLECTION_SPECS[id].path);
    const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort();
    const slugs = new Set<string>();
    out[id] = [];
    for (const n of names) {
      const where = `${STUDIO_COLLECTION_SPECS[id].path}/${n}`;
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
      if (slugs.has(e.slug)) throw new StudioError("CONTENT_SLUG_DUPLICATE", `${where} ${e.slug}`);
      slugs.add(e.slug);
      out[id].push(e);
    }
  }
  return out as unknown as StudioContent;
}

const LedgerEntry = z.strictObject({
  allow: z.array(z.enum(CASE_PERMISSION_FIELDS)),
  /** where the owner can show the voice / the number came from (a note, a file name; never the text itself) */
  evidence: z.strictObject({ voice: z.string().min(1).optional(), numbers: z.string().min(1).optional() }).default({}),
  approvedBy: z.string().min(1),
  approvedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export const PermissionLedger = z.strictObject({ schema: z.literal("case_permissions_v1"), cases: z.record(z.string().regex(UUID_RE), LedgerEntry) });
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

export type StudioPage = { path: string; robots: "index, follow" | "noindex, nofollow"; canonical: string; inSitemap: boolean; data: Record<string, unknown> };

const nonEmpty = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== "" && v !== undefined && !(Array.isArray(v) && v.length === 0)));

export function publicStudio(content: StudioContent, ledger: PermissionLedger, origin: string): { pages: StudioPage[]; sitemap: string[] } {
  const pages: StudioPage[] = [];
  const withheld: { value: string; where: string }[] = [];
  const page = (path: string, index: boolean, data: Record<string, unknown>) =>
    pages.push({ path, robots: index ? "index, follow" : "noindex, nofollow", canonical: `${origin}${path}`, inSitemap: index, data: nonEmpty(data) });

  const cases = content.case.filter((c) => c.visible);
  const concepts = content.concept.filter((c) => c.visible);
  const caseIds = new Set(content.case.map((c) => c.id));
  const conceptById = new Map(content.concept.map((c) => [c.id, c]));

  for (const c of cases) {
    const where = `case/${c.id}`;
    const entry = ledger.cases[c.id];
    if (!entry) throw new StudioError("CASE_NOT_PERMITTED", where);
    const allowed = new Set<CasePermissionField>(entry.allow);
    const data: Record<string, unknown> = { slug: c.slug, title: c.title, trade: c.trade, scope: c.scope, problem: c.problem, organized: c.organized, made: c.made, publishedAt: c.publishedAt, seoTitle: c.seoTitle, seoDescription: c.seoDescription };
    for (const f of CASE_PERMISSION_FIELDS) {
      const v = c[f];
      if (v === "") continue;
      if (!allowed.has(f)) {
        // (a withheld picture's alt text goes with it, but is not searched for: it describes the picture and may share
        // words with the title; the shop's name, which is what identifies it, is withheld and searched for on its own)
        withheld.push({ value: v, where: `${where}.${f}` });
        continue;
      }
      if ((CASE_EVIDENCE_FIELDS as readonly string[]).includes(f) && !entry.evidence[f as "voice" | "numbers"]) throw new StudioError("EVIDENCE_MISSING", `${where}.${f}`);
      data[f] = v;
      if (f === "image") data.imageAlt = c.imageAlt;
    }
    if (data.image && !c.imageAlt) throw new StudioError("IMAGE_ALT_MISSING", where);
    page(`${STUDIO_BASE.case}${c.slug}/`, true, data);
  }
  for (const c of concepts) {
    if (c.image && !c.imageAlt.includes(CONCEPT_ALT_MARK)) throw new StudioError("CONCEPT_ALT_MARK_MISSING", `concept/${c.id}`);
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

  // defence in depth: no withheld value may appear anywhere in what is published (another field, a title, a description)
  const published = JSON.stringify(pages);
  for (const w of withheld) if (w.value.trim().length >= 2 && published.includes(w.value)) throw new StudioError("WITHHELD_VALUE_PUBLISHED", w.where);
  return { pages, sitemap: pages.filter((p) => p.inSitemap).map((p) => p.canonical) };
}

const CMS_PATHS = [/^content\/(case|concept|guide|news)\/[0-9a-f-]{36}\.json$/, /^media\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(png|jpe?g|webp)$/i];

/** The paths of a CMS change that are NOT allowed (empty: the change only touches content and pictures). */
export const checkCmsChange = (paths: readonly string[]): string[] => paths.filter((p) => !CMS_PATHS.some((re) => re.test(p)));
