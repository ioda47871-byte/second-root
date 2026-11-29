/**
 * Issue #403 / docs/design/commercial-quality-research-base.md §5: the checks of an experiment record and the causal
 * grade CAP. Pure: the caller passes the record (and, for the set checks, the other records and the known failure codes).
 *
 * The one rule above all (spec §0, §5.2): a different picture is never evidence of a cause. The grade rises only with
 * what the record proves about the comparison (a verified diff of the variants, a single intended change, fixed
 * conditions confirmed, our own renders) AND the owner's evaluation in the owner's own words (a summary of it only, with
 * empty words_verbatim, caps at C0: OWNER_WORDS_NOT_VERBATIM). `image_differences` are read by nothing here.
 *
 * Errors (fixed codes, the record is refused):
 *   RECORD_SCHEMA_INVALID   the shape (ExperimentRecord) does not hold
 *   AI_AS_OWNER             an owner-words reason without the owner's evaluation, an owner evaluation copied from an AI
 *                           summary, or an owner evaluation without a source
 *   IMAGE_DIFF_AS_EVIDENCE  a reason that rests on an image difference
 *   GRADE_ABOVE_CAP         the record's grade is above the computed cap
 *   CAP_REASONS_STALE       the record's grade_cap_reasons are not the computed ones
 *   UNKNOWN_FAILURE_CODE    a failure code neither in principles-v1 nor marked `new:`
 *   DIFF_INCOMPLETE         a verified diff without both tree SHA-256s
 *   VARIANT_UNKNOWN         a render, implementation or image difference names a variant the comparison does not hold
 *   REAL_CASE_NOT_CONFIRMED a real-case record where the owner has not confirmed committing real-case records (spec §2.2 ①)
 *   DUPLICATE_ID            two records with one research_id (set check)
 *   REPLICATION_UNKNOWN     replicated_by names a record not in the set (set check)
 */
import { CAP_REASONS, ExperimentRecord, GRADES, type CapReason, type Dimension, type Grade } from "./schema";

export type CheckCode =
  | "RECORD_SCHEMA_INVALID"
  | "AI_AS_OWNER"
  | "IMAGE_DIFF_AS_EVIDENCE"
  | "GRADE_ABOVE_CAP"
  | "CAP_REASONS_STALE"
  | "UNKNOWN_FAILURE_CODE"
  | "DIFF_INCOMPLETE"
  | "VARIANT_UNKNOWN"
  | "REAL_CASE_NOT_CONFIRMED"
  | "DUPLICATE_ID"
  | "REPLICATION_UNKNOWN";
export type CheckError = { code: CheckCode; detail: string };

const rank = (g: Grade) => GRADES.indexOf(g);
const lower = (a: Grade, b: Grade): Grade => (rank(a) <= rank(b) ? a : b);

/** What a design can reach at best (spec §5.1 / §5.2). */
const DESIGN_MAX: Record<ExperimentRecord["causal"]["design"], Grade> = {
  analysis_only: "C0",
  reproduction_only: "C1",
  observational: "C1",
  bundled_controlled: "C2",
  single_variable_controlled: "C4",
};

/** The file classes a dimension may change (spec §4.1): a diff outside the declared classes is DIFF_EXCEEDS_DECLARED. */
export type FileClass = "html" | "css" | "js" | "image" | "other";
export function fileClass(path: string): FileClass {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  if (ext === "html" || ext === "htm") return "html";
  if (ext === "css") return "css";
  if (ext === "js" || ext === "mjs") return "js";
  if (["png", "jpg", "jpeg", "webp", "gif", "svg", "avif"].includes(ext)) return "image";
  return "other";
}
export function classesOf(d: Dimension): FileClass[] {
  if (d === "photo.resolution" || d === "photo.composition" || d === "photo.provenance" || d === "assets.set") return ["image"];
  if (d.startsWith("photo.")) return ["image", "css", "html"];
  if (d === "script") return ["js"];
  if (d === "markup") return ["html", "css"];
  if (d.startsWith("copy.") || d.startsWith("info.") || d === "page.scope" || d === "layout.section_order" || d === "nav.structure" || d === "cta.route") return ["html", "css"];
  if (d === "brand.logo_scale" || d === "brand.logo_position") return ["css", "html", "image"];
  return ["css"];
}

export type GradeCap = { grade: Grade; reasons: CapReason[] };

/**
 * The highest grade the record's evidence allows, and every reason that lowered it (sorted in CAP_REASONS order).
 * `replications`: the records named in causal.replicated_by, as checked records (for C4); absent → none count.
 */
export function gradeCap(r: ExperimentRecord, replications: readonly ExperimentRecord[] = []): GradeCap {
  const reasons = new Set<CapReason>();
  let cap: Grade = "C4";
  const limit = (g: Grade, why: CapReason) => {
    if (rank(g) < rank(cap)) cap = g;
    if (rank(g) < 4) reasons.add(why);
  };
  const max = DESIGN_MAX[r.causal.design];
  if (rank(max) < 4) limit(max, "DESIGN_LIMIT");
  const compared = r.causal.design === "reproduction_only" ? r.references.length > 0 || r.comparison.baseline !== null : r.comparison.baseline !== null && r.comparison.variants.length > 0;
  if (!compared) limit("C0", "NO_COMPARISON");
  if (r.owner_evaluation.status !== "given") limit("C0", "OWNER_EVALUATION_MISSING");
  else if (r.owner_evaluation.words_verbatim === "") limit("C0", "OWNER_WORDS_NOT_VERBATIM");
  if (r.comparison.diff.status !== "verified") limit("C1", "DIFF_NOT_VERIFIED");
  else {
    const declared = new Set(r.changed_conditions.flatMap((c) => classesOf(c.dimension)));
    if (r.comparison.diff.files.some((f) => !declared.has(fileClass(f.path)))) limit("C2", "DIFF_EXCEEDS_DECLARED");
  }
  if (r.changed_conditions.some((c) => !c.intended)) limit("C2", "UNINTENDED_CHANGE");
  if (r.causal.design === "single_variable_controlled" && new Set(r.changed_conditions.filter((c) => c.intended).map((c) => c.dimension)).size !== 1) limit("C2", "NOT_SINGLE_VARIABLE");
  if (r.fixed_conditions.some((c) => c.verification === "reported")) limit("C2", "FIXED_NOT_VERIFIED");
  if (!r.renders.some((x) => x.renderer === "sr_research_render_v1" && x.png_sha256 !== null)) limit("C2", "RENDER_NOT_REPRODUCED");
  // C4: the same single intended change, in the same direction, at C3 itself, in another subject
  const mine = r.changed_conditions.filter((c) => c.intended).map((c) => c.dimension);
  const replicated = replications.some(
    (o) =>
      r.causal.replicated_by.includes(o.research_id) &&
      o.subject.ref !== r.subject.ref &&
      o.causal.direction === r.causal.direction &&
      o.changed_conditions.filter((c) => c.intended).map((c) => c.dimension).join() === mine.join() &&
      rank(gradeCap(o).grade) >= 3,
  );
  if (!replicated) limit("C3", "NOT_REPLICATED");
  return { grade: cap, reasons: CAP_REASONS.filter((x) => reasons.has(x)) };
}

export type CheckOptions = {
  /** principles-v1.json failure codes (a code outside them must be marked `new:`). */
  knownFailureCodes: readonly string[];
  /** The owner confirmed committing real-case records (spec §2.2 ①). Default false. */
  allowRealCase?: boolean;
  /** The other records of the set, for C4 replications. */
  others?: readonly ExperimentRecord[];
};

/** Checks one record. Returns the parsed record (or null), its computed cap and every error. */
export function checkRecord(value: unknown, o: CheckOptions): { record: ExperimentRecord | null; cap: GradeCap | null; errors: CheckError[] } {
  const parsed = ExperimentRecord.safeParse(value);
  if (!parsed.success) {
    const where = parsed.error.issues[0]?.path.join(".") ?? "";
    return { record: null, cap: null, errors: [{ code: "RECORD_SCHEMA_INVALID", detail: where }] };
  }
  const r = parsed.data;
  const errors: CheckError[] = [];
  const add = (code: CheckCode, detail: string) => errors.push({ code, detail });

  if (r.subject.kind === "real_case_pseudonymous" && !o.allowRealCase) add("REAL_CASE_NOT_CONFIRMED", r.research_id);

  // owner and AI apart (spec §5.3)
  // an owner-words reason needs the owner's own words, not only a summary of them
  const ownerGiven = r.owner_evaluation.status === "given" && r.owner_evaluation.words_verbatim !== "";
  for (const x of [...r.success_reasons, ...r.failure_reasons]) {
    if (x.evidence === "owner_words" && !ownerGiven) add("AI_AS_OWNER", `reason without the owner's words: ${x.statement.slice(0, 40)}`);
    if (x.evidence === "measurement" && x.measurement_kind === null) add("RECORD_SCHEMA_INVALID", "measurement_kind");
    if (x.evidence !== "measurement" && x.measurement_kind !== null) add("RECORD_SCHEMA_INVALID", "measurement_kind");
    if (x.measurement_kind === "image_difference") add("IMAGE_DIFF_AS_EVIDENCE", x.statement.slice(0, 40));
  }
  if (r.owner_evaluation.status === "given") {
    const words = r.owner_evaluation.words_verbatim.replace(/\s+/g, "");
    if (words === "" && r.owner_evaluation.interpretation === null) add("RECORD_SCHEMA_INVALID", "owner_evaluation: no words and no interpretation");
    if (words !== "" && r.ai_evaluations.some((a) => a.summary.replace(/\s+/g, "").includes(words))) add("AI_AS_OWNER", "owner words copied from an AI evaluation");
  }

  for (const x of r.failure_reasons) if (!x.code.startsWith("new:") && !o.knownFailureCodes.includes(x.code)) add("UNKNOWN_FAILURE_CODE", x.code);

  const d = r.comparison.diff;
  if (d.status === "verified" && (d.baseline_tree_sha256 === null || d.variant_tree_sha256 === null)) add("DIFF_INCOMPLETE", r.research_id);

  const variants = new Set([...(r.comparison.baseline ? [r.comparison.baseline] : []), ...r.comparison.variants]);
  for (const v of [...r.renders.map((x) => x.variant), ...r.implementation.map((x) => x.variant), ...r.image_differences.flatMap((x) => [x.baseline, x.variant])]) if (!variants.has(v)) add("VARIANT_UNKNOWN", v);

  const others = o.others ?? [];
  for (const id of r.causal.replicated_by) if (!others.some((x) => x.research_id === id)) add("REPLICATION_UNKNOWN", id);
  const cap = gradeCap(r, others);
  if (rank(r.causal.grade) > rank(cap.grade)) add("GRADE_ABOVE_CAP", `${r.causal.grade} > ${cap.grade}`);
  if ([...r.causal.grade_cap_reasons].sort().join() !== [...cap.reasons].sort().join()) add("CAP_REASONS_STALE", cap.reasons.join(","));
  return { record: r, cap, errors };
}

/** Checks a set of records (one research_id each; replications resolved inside the set). */
export function checkSet(values: readonly unknown[], o: Omit<CheckOptions, "others">): { records: ExperimentRecord[]; errors: (CheckError & { research_id: string | null })[] } {
  const parsed = values.map((v) => ExperimentRecord.safeParse(v)).map((p) => (p.success ? p.data : null));
  const others = parsed.filter((x): x is ExperimentRecord => x !== null);
  const errors: (CheckError & { research_id: string | null })[] = [];
  const seen = new Set<string>();
  for (const r of others) {
    if (seen.has(r.research_id)) errors.push({ code: "DUPLICATE_ID", detail: r.research_id, research_id: r.research_id });
    seen.add(r.research_id);
  }
  values.forEach((v, i) => {
    const res = checkRecord(v, { ...o, others });
    for (const e of res.errors) errors.push({ ...e, research_id: parsed[i]?.research_id ?? null });
  });
  return { records: others, errors };
}

/** Sets the record's grade to its cap (the highest it may claim) and its cap reasons. Pure; returns a new record. */
export const withCap = (r: ExperimentRecord, others: readonly ExperimentRecord[] = []): ExperimentRecord => {
  const cap = gradeCap(r, others);
  return { ...r, causal: { ...r.causal, grade: lower(r.causal.grade, cap.grade), grade_cap_reasons: cap.reasons } };
};
