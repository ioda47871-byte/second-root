/**
 * Sales research record (Track B Stage 1; docs/design/sales-research-record-spec.md). The PRIVATE record of who was
 * considered as a sales target, why, on what public evidence, how much preparation it took and what happened — so the
 * targeting hypotheses (docs/design/sales-targeting-cross-trade.md, docs/design/sales-target-research-2026-12.md) are
 * tested on measured numbers. Pure (zod only).
 *
 * The canonical record is ONE JSON file in the private store (~/second-root-business/sales-research/, 0700), never in
 * this repository. The repository holds this schema, the code, one fictional fixture and tests.
 *
 * It is NOT the production sales ledger (sales_prospects, sales_outreaches): nothing here reads or writes the database,
 * sends anything or contacts anyone. Contact results are what the owner did and saw, entered by the owner only.
 *
 * Like the case ledger, every row is FLAT (string / number / boolean / null) so a row is one JSON object, one CSV line
 * and one Excel row; tables are append-only (a later row supersedes, nothing is edited from the workbook).
 */
import { z } from "zod";
import { IsoDate, IsoTime, Text } from "../case-ledger/schema";
import { FACT_KINDS, HYPOTHESIS_TOPICS, ORIGINS, PUBLIC_SOURCE_TYPES, TRADES } from "../sales/targeting/cross-trade-evaluator";

export const RESEARCH_SCHEMA = "sr_sales_research_v1";

const OptText = (max = 400) => Text(max).nullable();
const Yen = z.number().int().min(0).max(10_000_000);
const rowId = (p: string) => z.string().regex(new RegExp(`^${p}-\\d{4}$`));
const CandidateRef = rowId("C");

/** Private evidence next to the record (files/…, mail/…, notes/…), an owner-chat date, or a repository Issue/PR. */
export const ResearchRef = z
  .string()
  .regex(/^((files|mail|notes)\/[A-Za-z0-9][A-Za-z0-9._\-/]{0,200}|owner-chat:\d{4}-\d{2}-\d{2}|https:\/\/github\.com\/ioda47871-byte\/second-root\/(issues|pull)\/\d+(#issuecomment-\d+)?)$/)
  .refine((s) => !s.split("/").includes(".."), "path_traversal");

/** Public page URL (http/https only, no spaces). */
export const PublicUrl = z.string().max(500).regex(/^https?:\/\/[^\s/?#]+[^\s]*$/);

export const RECORDERS = ["owner", "claude"] as const;
export const BASES = ["measured", "estimated"] as const;
export const COMPARISON_ARMS = ["with_demo", "without_demo"] as const;
export type ComparisonArm = (typeof COMPARISON_ARMS)[number];

/** Planned / used sales methods. Recording one never sends anything. */
export const SALES_METHODS = ["email", "instagram_dm", "referral_intro", "phone", "visit", "letter", "web_form", "other"] as const;

// ---------- candidates ----------

export const Candidate = z.strictObject({
  id: CandidateRef,
  registered_on: IsoDate,
  /** Private working name (may be the business's name; private store only, never exported to a public summary). */
  label: Text(120),
  /** Neutral public label (e.g. F-auto-1, P2612-b): never the name, never an Issue-like number. */
  pseudonym: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/),
  trade: z.enum(TRADES),
  /** e.g. 板金 / 外構 / エステ / 切削 (free, short). */
  sub_trade: OptText(60),
  /** discovery / manual / referral — never changes the score (design doc §4). */
  origin: z.enum(ORIGINS),
  /** How the candidate was found (search words, the referral path, the owner saw it…). No inference. */
  found_how: Text(300),
  /** Area as written in public (private). Passed to the production-compatibility report only. */
  area: OptText(80),
  /** The reason for proposing, in observable terms. Inferences about money, motivation or skill are refused. */
  proposal_reason: Text(600),
  planned_method: z.enum(SALES_METHODS).nullable(),
  /** Assigned by the store from (id, study salt) with assignComparisonArm — never typed, never chosen. */
  comparison_arm: z.enum(COMPARISON_ARMS),
  recorded_by: z.enum(RECORDERS),
});
export type Candidate = z.infer<typeof Candidate>;

// ---------- evidence (facts) ----------

/**
 * Signals proposed by the 2026-12 research (docs/design/sales-target-research-2026-12.md §4). Recorded so Stage 1 can
 * measure them; the advisory evaluator does NOT score them (its fact types are unchanged).
 */
export const PROPOSED_SIGNALS = [
  "sig_phone_or_fax_only_inquiry",
  "sig_facts_inconsistent_across_listings",
  "sig_irregular_posting",
  "sig_recruiting_office_or_pr",
  "sig_b2b_referral_work",
  "sig_site_outdated_after_change",
  "sig_portal_dependent",
  "sig_facts_only_in_images",
] as const;
export type ProposedSignal = (typeof PROPOSED_SIGNALS)[number];

export const EVIDENCE_KINDS = [...FACT_KINDS, ...PROPOSED_SIGNALS] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

/** The evaluator's public source types plus where the new signals are observed (mapped to "other" for scoring). */
export const SOURCE_TYPES = [...PUBLIC_SOURCE_TYPES, "portal_listing", "job_posting", "association_listing", "sns_post", "public_registry"] as const;

/**
 * public_source = a confirmed public fact (URL + date): the only evidence that is scored.
 * introducer / owner_direct = context, kept but never scored (SR-SALES-008).
 */
export const PROVENANCES = ["public_source", "introducer", "owner_direct"] as const;

export const Evidence = z.strictObject({
  id: rowId("F"),
  candidate_id: CandidateRef,
  kind: z.enum(EVIDENCE_KINDS),
  /** Typed as text; check.ts parses it per kind (a year, a count, true/false, a site problem…). */
  value: Text(120),
  provenance: z.enum(PROVENANCES),
  source_type: z.enum(SOURCE_TYPES).nullable(),
  url: PublicUrl.nullable(),
  observed_on: IsoDate,
  note: OptText(300),
  recorded_by: z.enum(RECORDERS),
});
export type Evidence = z.infer<typeof Evidence>;

// ---------- hypotheses ----------

export const HYPOTHESIS_STATUSES = ["open", "confirmed_at_meeting", "refuted"] as const;
export const Hypothesis = z.strictObject({
  id: rowId("Y"),
  candidate_id: CandidateRef,
  recorded_on: IsoDate,
  topic: z.enum(HYPOTHESIS_TOPICS),
  text: Text(300),
  /** open = a hypothesis. confirmed_at_meeting / refuted = the owner's later row that resolves an open one. */
  status: z.enum(HYPOTHESIS_STATUSES),
  resolves: rowId("Y").nullable(),
  recorded_by: z.enum(RECORDERS),
});
export type Hypothesis = z.infer<typeof Hypothesis>;

// ---------- evaluation snapshots (computed by the store, never typed) ----------

export const EVALUATOR_ID = "cross-trade-evaluator@1";
export const Evaluation = z.strictObject({
  id: rowId("V"),
  candidate_id: CandidateRef,
  evaluated_on: IsoDate,
  evaluator: z.literal(EVALUATOR_ID),
  verdict: z.enum(["exclude", "hold", "priority", "consider", "low"]),
  score: z.number().int().min(0).max(100),
  established: z.number().int().min(0).max(30),
  small_team: z.number().int().min(0).max(20),
  web_gap: z.number().int().min(0).max(35),
  trust_need: z.number().int().min(0).max(15),
  /** `;`-joined codes (flat cells). */
  hold_reasons: z.string().max(300).nullable(),
  exclusions: z.string().max(300).nullable(),
  to_verify: z.string().max(600).nullable(),
  production_accepted: z.boolean(),
  production_reasons: z.string().max(300).nullable(),
  /** SHA-256 of the evaluator input, so a snapshot can be reproduced and compared. */
  input_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  recorded_by: z.enum(RECORDERS),
});
export type Evaluation = z.infer<typeof Evaluation>;

// ---------- the hand check before any contact ----------

export const DncCheck = z.strictObject({
  id: rowId("K"),
  candidate_id: CandidateRef,
  checked_on: IsoDate,
  /** Each list was actually looked at (admin 営業不要 / 除外リスト / existing prospects). */
  dnc_list: z.boolean(),
  exclusion_list: z.boolean(),
  existing_prospects: z.boolean(),
  /** Which keys were compared, `;`-joined from name / address / domain / instagram / email. */
  keys_checked: z.string().regex(/^(name|address|domain|instagram|email)(;(name|address|domain|instagram|email))*$/),
  result: z.enum(["clear", "hit"]),
  note: OptText(300),
  /** The owner does this by hand (design doc §4): never Claude. */
  recorded_by: z.literal("owner"),
});
export type DncCheck = z.infer<typeof DncCheck>;

// ---------- sales effort and costs (canonical for pre-case sales time; see ledger-bridge.ts) ----------

/** prep = research, fact_check, comparison_material, message; demo = demo; contact = follow_up, meeting_prep, meeting. */
export const ACTIVITIES = ["research", "fact_check", "comparison_material", "demo", "message", "follow_up", "meeting_prep", "meeting", "other"] as const;
export const PREP_ACTIVITIES = ["research", "fact_check", "comparison_material", "message"] as const;
export const CONTACT_ACTIVITIES = ["follow_up", "meeting_prep", "meeting"] as const;
/** unit-economics-50k.md §2 sales stages (the case ledger's STAGE_CODES, sales part). */
export const SALES_STAGES = ["S1", "S2", "S3", "S5", "S7", "OTHER"] as const;
export const EFFORT_KINDS = ["owner_bound", "ai_processing"] as const;
export const EFFORT_ACTORS = ["owner", "claude", "codex", "chatgpt"] as const;
export const AI_POOLS = ["claude_subscription", "chatgpt_subscription", "api_metered", "local", "unknown"] as const;

export const Effort = z.strictObject({
  id: rowId("T"),
  candidate_id: CandidateRef,
  date: IsoDate,
  minutes: z.number().int().min(1).max(24 * 60),
  kind: z.enum(EFFORT_KINDS),
  activity: z.enum(ACTIVITIES),
  stage: z.enum(SALES_STAGES),
  actor: z.enum(EFFORT_ACTORS),
  basis: z.enum(BASES),
  ai_pool: z.enum(AI_POOLS).nullable(),
  ai_runs: z.number().int().min(0).max(10_000).nullable(),
  note: OptText(300),
  recorded_by: z.enum(RECORDERS),
});
export type Effort = z.infer<typeof Effort>;

export const COST_CATEGORIES = ["travel", "printing", "postage", "advertising", "software", "outsourcing", "other"] as const;
export const SalesCost = z.strictObject({
  id: rowId("E"),
  candidate_id: CandidateRef,
  date: IsoDate,
  amount_jpy: Yen,
  category: z.enum(COST_CATEGORIES),
  basis: z.enum(BASES),
  receipt_ref: ResearchRef.nullable(),
  entered_by: z.enum(RECORDERS),
  note: OptText(300),
});
export type SalesCost = z.infer<typeof SalesCost>;

// ---------- contact results (owner only) ----------

export const CONTACT_EVENTS = ["sent", "reply", "meeting", "proposal", "won", "lost", "no_reply", "opt_out"] as const;
export const REPLY_KINDS = ["positive", "question", "negative", "opt_out"] as const;
export const Contact = z.strictObject({
  id: rowId("R"),
  candidate_id: CandidateRef,
  date: IsoDate,
  event: z.enum(CONTACT_EVENTS),
  /** Required for `sent` (how the owner contacted). */
  method: z.enum(SALES_METHODS).nullable(),
  /** Required for `reply`. */
  reply_kind: z.enum(REPLY_KINDS).nullable(),
  /** Lost / no-reply / opt-out reason: only what the business said (shop_words), never a guess. */
  reason: OptText(300),
  reason_kind: z.enum(["shop_words"]).nullable(),
  evidence_ref: ResearchRef.nullable(),
  recorded_by: z.literal("owner"),
});
export type Contact = z.infer<typeof Contact>;

// ---------- link to the case ledger, owner decisions ----------

/** A real case (CASE-YYYYMM-NNN) or, in a fictional record, a fictional one (CASEF-…). Never a sales pool. */
export const CaseLink = z.strictObject({
  id: rowId("L"),
  candidate_id: CandidateRef,
  case_id: z.string().regex(/^CASEF?-20\d{2}(0[1-9]|1[0-2])-\d{3}$/),
  linked_on: IsoDate,
  /**
   * The case's opened_on in the case ledger (copied by `link` from the ledger). The research record stops taking
   * effort / costs from min(linked_on, case_opened_on) on (check.ts EFFORT_AFTER_CASE_LINK); linking after the case
   * was opened is refused (LINK_AFTER_CASE_OPENED).
   */
  case_opened_on: IsoDate,
  recorded_by: z.literal("owner"),
});
export type CaseLink = z.infer<typeof CaseLink>;

export const DECISION_KINDS = ["arm_override", "exclude", "hold", "reopen", "close"] as const;
export const Decision = z.strictObject({
  id: rowId("A"),
  candidate_id: CandidateRef,
  date: IsoDate,
  kind: z.enum(DECISION_KINDS),
  /** arm_override: the new arm. Otherwise empty. */
  value: z.enum(COMPARISON_ARMS).nullable(),
  reason: Text(300),
  recorded_by: z.literal("owner"),
});
export type Decision = z.infer<typeof Decision>;

// ---------- the record ----------

export const ResearchRecord = z.strictObject({
  schema: z.literal(RESEARCH_SCHEMA),
  /** true only for fixtures and tests (every URL must then be an example domain: check.ts). */
  fictional: z.boolean(),
  study: z.strictObject({
    /** Per-study salt for assignComparisonArm. Fixed at init; a new study is a new record. */
    salt: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    started_on: IsoDate,
  }),
  candidates: z.array(Candidate).max(5000),
  evidence: z.array(Evidence).max(50_000),
  hypotheses: z.array(Hypothesis).max(10_000),
  evaluations: z.array(Evaluation).max(20_000),
  dnc_checks: z.array(DncCheck).max(10_000),
  effort: z.array(Effort).max(50_000),
  costs: z.array(SalesCost).max(10_000),
  contacts: z.array(Contact).max(20_000),
  case_links: z.array(CaseLink).max(5000),
  decisions: z.array(Decision).max(10_000),
  imports: z
    .array(
      z.strictObject({
        token: z.string().regex(/^[0-9a-f]{32}$/),
        imported_at: IsoTime,
        by: z.enum(RECORDERS),
        added: z.array(z.string().regex(/^[CFYVKTERLA]-\d{4}$/)).max(50_000),
      }),
    )
    .max(2000),
  revision: z.number().int().min(1),
  updated_at: IsoTime,
});
export type ResearchRecord = z.infer<typeof ResearchRecord>;

/** Entry tables, in workbook order. `computed` tables are written by the store only (never typed, never imported). */
export const R_TABLES = {
  candidates: { prefix: "C", schema: Candidate, computed: false },
  evidence: { prefix: "F", schema: Evidence, computed: false },
  hypotheses: { prefix: "Y", schema: Hypothesis, computed: false },
  evaluations: { prefix: "V", schema: Evaluation, computed: true },
  dnc_checks: { prefix: "K", schema: DncCheck, computed: false },
  effort: { prefix: "T", schema: Effort, computed: false },
  costs: { prefix: "E", schema: SalesCost, computed: false },
  contacts: { prefix: "R", schema: Contact, computed: false },
  case_links: { prefix: "L", schema: CaseLink, computed: false },
  decisions: { prefix: "A", schema: Decision, computed: false },
} as const;
export type RTable = keyof typeof R_TABLES;
export const R_TABLE_NAMES = Object.keys(R_TABLES) as RTable[];
export type RRow = Record<string, string | number | boolean | null>;
/** Tables only the owner may write (their recorder column is the literal "owner"). */
export const OWNER_ONLY_TABLES = ["dnc_checks", "contacts", "case_links", "decisions"] as const satisfies readonly RTable[];
