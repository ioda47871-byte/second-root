/**
 * Issue #403 / docs/design/commercial-quality-research-base.md §3: the experiment record of the commercial-quality causal
 * research (`sr_design_experiment_v1`). Pure (zod and the two reused vocabularies only).
 *
 * The committed record (design-library/research/commercial-quality/experiments/<research_id>.json) holds text, numbers
 * and SHA-256s only. Third-party HTML/CSS/screenshots, reproduction pages, renders and conversation ZIPs stay in the
 * private store (~/second-root-research/, spec §2.1). A record is never an approval and never a success case: its
 * `boundaries` are literal `true`s.
 *
 * Owner and AI are kept apart (spec §5.3): the owner's evaluation carries the owner's words verbatim and a quote kind
 * from the selection ledger's vocabulary (the DEV-113 ledger's QUOTE_KINDS, pinned equal by the test); AI evaluations are
 * a separate list and always advisory. check.ts enforces the rest (AI_AS_OWNER, the causal grade caps).
 */
import { z } from "zod";
import { Sha } from "../research-log/schema";

/**
 * The owner-statement kinds of the DEV-113 selection ledger (its QUOTE_KINDS). That adapter may be imported only by
 * its own CLI (its isolation test), so the list is repeated here and the unit test pins it equal to the ledger's: a
 * change there fails here.
 */
export const QUOTE_KINDS = ["explicit_selection", "conditional_selection", "explicit_rejection", "relative_preference", "deferral", "preference_without_adoption"] as const;

export const EXPERIMENT_SCHEMA = "sr_design_experiment_v1";

/** CQ = commercial quality; the number is the case's Issue number or a fictional series (CQF01, ...). Spec §3.2. */
export const RESEARCH_ID_RE = /^CQ(?:F?[0-9]{1,6})-[0-9A-Za-z]+(?:-[0-9A-Za-z]+){0,3}$/;
export const ResearchId = z.string().regex(RESEARCH_ID_RE);
const SeriesId = z.string().regex(/^CQF?[0-9]{1,6}$/);
const VariantId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/);
const IsoTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/);
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Plain text: no control characters, no markup (the record is shown on review pages). */
const Text = (max = 400) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[\u0000-\u0009\u000b-\u001f\u007f]|<\s*\/?\s*[a-z!]/i.test(s), "unsafe_text");
const SourceRef = z.string().regex(/^(https:\/\/github\.com\/ioda47871-byte\/second-root\/(issues|pull)\/\d+(#issuecomment-\d+)?|design-library\/[A-Za-z0-9._/-]+|owner-chat:\d{4}-\d{2}-\d{2})$/).refine((s) => !s.includes(".."), "path_traversal");
const Url = z.string().url().regex(/^https:\/\//);

/** Spec §3.3: the condition vocabulary (fixed and changed conditions use the same words). Additions are reviewed changes. */
export const DIMENSIONS = [
  "type.heading_size",
  "type.heading_weight",
  "type.family_ja",
  "type.family_latin",
  "type.body_size",
  "type.line_height",
  "type.letter_spacing",
  "colour.palette",
  "colour.accent",
  "colour.ground_switch",
  "space.section_vertical",
  "space.inline",
  "space.between_elements",
  "layout.content_width",
  "photo.resolution",
  "photo.display_size",
  "photo.aspect",
  "photo.composition",
  "photo.role",
  "photo.reuse_count",
  "photo.provenance",
  "photo.crop",
  "layout.section_pattern",
  "layout.section_order",
  "layout.section_rhythm",
  "layout.shape",
  "brand.logo_scale",
  "brand.logo_position",
  "nav.structure",
  "cta.style",
  "cta.route",
  "copy.specificity",
  "copy.text",
  "info.categories",
  "info.works",
  "info.service_pages",
  "markup",
  "script",
  "assets.set",
  "page.scope",
] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export const KINDS = ["reproduction", "ablation", "degradation", "improvement", "synthesis", "extraction", "transfer", "expansion"] as const;
export const DESIGNS = ["analysis_only", "reproduction_only", "observational", "bundled_controlled", "single_variable_controlled"] as const;
export const GRADES = ["C0", "C1", "C2", "C3", "C4"] as const;
export type Grade = (typeof GRADES)[number];
export const CAP_REASONS = [
  "NO_COMPARISON",
  "DESIGN_LIMIT",
  "OWNER_EVALUATION_MISSING",
  "OWNER_WORDS_NOT_VERBATIM",
  "DIFF_NOT_VERIFIED",
  "DIFF_EXCEEDS_DECLARED",
  "UNINTENDED_CHANGE",
  "NOT_SINGLE_VARIABLE",
  "FIXED_NOT_VERIFIED",
  "RENDER_NOT_REPRODUCED",
  "NOT_REPLICATED",
] as const;
export type CapReason = (typeof CAP_REASONS)[number];

const Original = z.strictObject({
  /** A neutral label: the real file name (which may name a shop) lives in the private index only (spec §2.1). */
  label: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/),
  sha256: Sha.nullable(),
  location: z.enum(["conversation_only", "private_store", "repo"]),
  provenance: z.strictObject({
    made_by: z.enum(["chatgpt_owner_side", "claude", "codex", "owner"]),
    made_on: IsoDate.nullable(),
    source_ref: SourceRef.nullable(),
  }),
  verification: z.enum(["sha_not_recorded", "sha_recorded_unverified", "verified_private", "repo_tracked"]),
});

const Condition = z.strictObject({
  dimension: z.enum(DIMENSIONS),
  note: Text(300),
  /** How the condition was confirmed: by the variant diff, by a measurement on our render, or only reported. */
  verification: z.enum(["diff", "render_measure", "reported"]),
});
const Change = z.strictObject({
  dimension: z.enum(DIMENSIONS),
  from: Text(200),
  to: Text(200),
  /** false: a change that came with the intended one (it caps the grade, spec §5.2). */
  intended: z.boolean(),
});

const DiffFile = z.strictObject({ path: z.string().regex(/^[A-Za-z0-9._/-]{1,200}$/).refine((s) => !s.split("/").includes(".."), "path_traversal"), change: z.enum(["added", "removed", "modified"]) });
const Comparison = z.strictObject({
  baseline: VariantId.nullable(),
  variants: z.array(VariantId).max(20),
  diff: z.strictObject({
    status: z.enum(["verified", "reported_not_verified", "unknown"]),
    /** Present when verified: the two tree SHA-256s the diff was computed from (the CLI's `diff --record`). */
    baseline_tree_sha256: Sha.nullable(),
    variant_tree_sha256: Sha.nullable(),
    files: z.array(DiffFile).max(200),
  }),
});

export const VIEWPORTS = ["pc_1440", "sp_390", "w_320", "w_768", "w_1100", "w_1880"] as const;
const Render = z.strictObject({
  variant: VariantId,
  viewport: z.enum(VIEWPORTS),
  png_sha256: Sha.nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  renderer: z.enum(["sr_research_render_v1", "conversation_embedded"]),
  js: z.enum(["off", "on", "unknown"]),
  location: z.enum(["private_store", "conversation_only"]),
  findings: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{1,40}$/)).max(40),
});
const Implementation = z.strictObject({ variant: VariantId, tree_sha256: Sha.nullable(), files: z.number().int().min(0).nullable(), location: z.enum(["private_store", "conversation_only"]) });

/** Measured, never evidence of quality (spec §4.3): where two renders differ. Kept apart from the reasons. */
const ImageDifference = z.strictObject({ baseline: VariantId, variant: VariantId, viewport: z.enum(VIEWPORTS), full: z.number().min(0).max(1), first_screen: z.number().min(0).max(1) });

export const OwnerEvaluation = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("pending") }),
  z.strictObject({ status: z.literal("none"), note: Text(200) }),
  z.strictObject({
    status: z.literal("given"),
    /**
     * The owner's words as given (Issue or chat). A paraphrase goes in `interpretation`. Empty ("") when only a summary
     * of the evaluation exists (e.g. CQ380-01 in Issue #403): then `interpretation` is required and the grade caps at C0
     * (OWNER_WORDS_NOT_VERBATIM).
     */
    words_verbatim: z.union([Text(1000), z.literal("")]),
    owner_words_redacted: z.boolean(),
    quote_kind: z.enum(QUOTE_KINDS),
    given_on: IsoDate,
    source_ref: SourceRef,
    decided_by: z.literal("owner"),
    /** Claude wrote the record from the owner's words; it is not the owner's signature. */
    recorded_by: z.literal("claude"),
    interpretation: z.strictObject({ by: z.enum(["claude_session", "chatgpt_via_owner"]), text: Text(400), confidence: z.enum(["stated", "inferred"]) }).nullable(),
  }),
]);
export type OwnerEvaluation = z.infer<typeof OwnerEvaluation>;

const AiEvaluation = z.strictObject({
  by: z.enum(["claude_session", "chatgpt_via_owner", "claude_audit"]),
  advisory_only: z.literal(true),
  rubric: Text(120).nullable(),
  summary: Text(800),
  recorded_at: IsoTime,
});

const Reason = z.strictObject({
  statement: Text(400),
  evidence: z.enum(["owner_words", "measurement", "ai_inference"]),
  /** For `measurement`: what was measured. An image difference is never a reason (IMAGE_DIFF_AS_EVIDENCE). */
  measurement_kind: z.enum(["dimension_match", "check_finding", "image_difference"]).nullable(),
  principle_refs: z.array(z.string().regex(/^(P[0-9]{1,2}|PC-[0-9]{2,3})$/)).max(10),
});
const FailureReason = Reason.extend({ code: z.string().regex(/^([A-Z][A-Z0-9_]{2,60}|new:[a-z][a-z0-9_]{2,60})$/) });

export const ExperimentRecord = z.strictObject({
  schema: z.literal(EXPERIMENT_SCHEMA),
  research_id: ResearchId,
  series: SeriesId,
  parent_ids: z.array(ResearchId).max(5),
  kind: z.enum(KINDS),
  subject: z.strictObject({
    kind: z.enum(["fictional_shop", "real_case_pseudonymous", "reference_only"]),
    /** fictional: the fixture's site id (e.g. auto, bakery); real case: a pseudonym (S380), never the shop's name. */
    ref: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/),
    trade: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
  }),
  references: z.array(z.string().regex(/^REF-[A-Z0-9-]{2,30}$/)).max(10),
  originals: z.array(Original).max(30),
  purpose: Text(600),
  hypothesis: z.strictObject({ statement: Text(600), prediction: Text(400), falsifier: Text(400) }),
  fixed_conditions: z.array(Condition).max(30),
  changed_conditions: z.array(Change).max(30),
  comparison: Comparison,
  renders: z.array(Render).max(60),
  implementation: z.array(Implementation).max(20),
  image_differences: z.array(ImageDifference).max(60),
  qa: z.strictObject({ checked: z.array(Text(300)).max(20), unverified: z.array(Text(300)).max(20) }),
  owner_evaluation: OwnerEvaluation,
  /** Earlier owner evaluations, oldest first (append-only: a new evaluation supersedes, never edits). */
  superseded_owner_evaluations: z.array(OwnerEvaluation).max(20),
  ai_evaluations: z.array(AiEvaluation).max(20),
  success_reasons: z.array(Reason).max(20),
  failure_reasons: z.array(FailureReason).max(20),
  causal: z.strictObject({
    design: z.enum(DESIGNS),
    grade: z.enum(GRADES),
    grade_cap_reasons: z.array(z.enum(CAP_REASONS)).max(CAP_REASONS.length),
    direction: z.enum(["degrade", "improve", "both", "none"]),
    null_result: z.boolean(),
    confounders: z.array(Text(300)).max(20),
    /** Experiments that replicate this one's single variable in another context (needed for C4). */
    replicated_by: z.array(ResearchId).max(10),
  }),
  transfer: z.strictObject({
    status: z.enum(["untested", "tested_holds", "tested_fails", "not_applicable"]),
    applies_to_trades: z.array(z.string().regex(/^[a-z][a-z0-9_]{1,40}$/)).max(20),
    conditions: z.array(Text(300)).max(20),
    not_applicable_when: z.array(Text(300)).max(20),
    tested_in: z.array(ResearchId).max(20),
  }),
  limits: z.array(Text(300)).max(30),
  effort: z.strictObject({
    image_generations: z.number().int().min(0).nullable(),
    adopted_generations: z.number().int().min(0).nullable(),
    html_variants: z.number().int().min(0).nullable(),
    renders: z.number().int().min(0).nullable(),
    minutes: z.number().int().min(0).nullable(),
    made_with: z.array(z.enum(["chatgpt_owner_side", "claude", "codex", "owner"])).max(4),
  }),
  status: z.enum(["draft", "awaiting_owner", "evaluated", "closed"]),
  boundaries: z.strictObject({ internal_only: z.literal(true), not_a_success_case: z.literal(true), not_an_approval: z.literal(true) }),
  record_sources: z.array(SourceRef).max(20),
  recorded_by: z.literal("claude"),
  recorded_at: IsoTime,
});
export type ExperimentRecord = z.infer<typeof ExperimentRecord>;

/** A third-party reference site (spec §2.3): URL, scope, our own words. Never its pictures, copy or code. */
export const ReferenceSite = z.strictObject({
  schema: z.literal("sr_design_reference_site_v1"),
  ref_id: z.string().regex(/^REF-[A-Z0-9-]{2,30}$/),
  url: Url,
  trade: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
  why_chosen: Text(400),
  observed_on: IsoDate,
  scope: z.strictObject({ pc: z.boolean(), sp: z.boolean(), pages: z.array(Text(120)).max(30) }),
  rights: z.literal("analysis_only"),
  reproduction_scope: z.literal("internal_only"),
  owner_supplied_screenshots: z.strictObject({ count: z.number().int().min(0), sha256: z.array(Sha).max(200), location: z.literal("private_store") }),
  observations: z.array(Text(400)).max(30),
  do_not_transfer: z.array(Text(200)).min(1).max(30),
  recorded_by: z.literal("claude"),
  recorded_at: IsoTime,
});
export type ReferenceSite = z.infer<typeof ReferenceSite>;
