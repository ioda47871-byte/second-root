/**
 * Case ledger (docs/design/case-ledger-spec.md): the private record of one paid case, from lead to payment and profit.
 * Pure (zod only). The canonical record is one JSON file per case in the PRIVATE store (~/second-root-business/, 0700),
 * never in this repository. The repository holds this schema, fictional fixtures and anonymised learnings only.
 *
 * Every entry row is FLAT (string / number / boolean / null) so the same row is a JSON object, a CSV line and an Excel
 * row without any nesting rules (workbook.ts, store.ts). check.ts enforces the cross-field rules, above all:
 *   - AI (Claude) never decides a price, a contract term or a customer's wish: a hearing item is `confirmed` only with
 *     `decided_by` customer / owner, and money amounts are entered by the owner only (AMOUNT_NOT_OWNER_ENTERED).
 *   - Measured and estimated numbers are kept apart on every time entry and expense (`basis`).
 */
import { z } from "zod";

export const CASE_SCHEMA = "sr_case_ledger_v1";

/**
 * Case id: CASE-YYYYMM-NNN (real, private store only) or CASEF-YYYYMM-NNN (fictional: tests and the public repo).
 * YYYYMM is the month the case was opened; NNN is a per-month sequence (store.ts nextCaseId).
 * CASE-POOL-YYYYMM / CASEF-POOL-YYYYMM is the month's SALES POOL: the sales time (and sales expenses) spent on leads
 * that never became a case of their own, so the all-in rate (aggregate.ts summarizeAll) does not forget them.
 */
export const CASE_ID_RE = /^CASE(F?)-(?:POOL-(20\d{2})(0[1-9]|1[0-2])|(20\d{2})(0[1-9]|1[0-2])-(\d{3}))$/;
export const CaseId = z.string().regex(CASE_ID_RE);
export function parseCaseId(id: string): { fictional: boolean; pool: boolean; ym: string } | null {
  const m = CASE_ID_RE.exec(id);
  if (!m) return null;
  const pool = m[2] !== undefined;
  return { fictional: m[1] === "F", pool, ym: pool ? `${m[2]}${m[3]}` : `${m[4]}${m[5]}` };
}
/** Tables a sales pool may hold (no customer, so no hearing, materials, changes, documents or payments). */
export const POOL_TABLES = ["time_entries", "expenses", "improvement_notes"] as const;

/** The existing sales ledger's ids (supabase/migrations/20260927000000: sales_prospects.id, sales_outreaches.id). */
const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

/** A real calendar date (2026-02-30 is refused). */
export const IsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "date_invalid");
export const IsoTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{3})?)?(Z|[+-]\d{2}:\d{2})$/);

/** Plain text, one paragraph allowed: no control characters except newline, no markup. */
export const Text = (max = 400) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[\u0000-\u0009\u000b-\u001f\u007f]|<\s*\/?\s*[a-z!]/i.test(s), "unsafe_text");
const OptText = (max = 400) => Text(max).nullable();

/**
 * A reference to private evidence: a path relative to the case directory (files/..., mail/...), or an owner-chat
 * date, or a repository Issue/PR. Never an absolute path (the store moves between machines) and never "..".
 */
export const EvidenceRef = z
  .string()
  .regex(/^((files|mail|docs|notes)\/[A-Za-z0-9][A-Za-z0-9._\-/]{0,200}|owner-chat:\d{4}-\d{2}-\d{2}|https:\/\/github\.com\/ioda47871-byte\/second-root\/(issues|pull)\/\d+(#issuecomment-\d+)?)$/)
  .refine((s) => !s.split("/").includes(".."), "path_traversal");

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const Yen = z.number().int().min(0).max(100_000_000);

/** Who can be the subject of a statement or a decision. `claude` is never a decider (check.ts). */
export const PEOPLE = ["customer", "owner"] as const;
export const RECORDERS = ["owner", "claude"] as const;
/** Measured (clock / receipt) vs estimated (assumption). Never mixed in one number without saying so (aggregate.ts). */
export const BASES = ["measured", "estimated"] as const;

export const TRADES = ["bakery", "baked_goods", "cafe", "restaurant", "salon", "builder", "auto", "retail", "other"] as const;

/** The life of a case. Lost / cancelled end it; the rest are in order. Changes are logged in `stage_history`. */
export const STAGES = ["lead", "meeting", "proposal", "contracted", "production", "delivered", "invoiced", "paid", "closed", "lost", "cancelled"] as const;
export type Stage = (typeof STAGES)[number];

// ---------- entry rows (flat) ----------

/** ヒアリング・仕様: what the customer confirmed, what the producer proposes, and what is still open — never merged. */
export const HEARING_TOPICS = ["pages", "content", "design_taste", "menu_or_services", "hours_access", "photos", "domain", "cms", "seo", "schedule", "budget", "contract_terms", "customer_wish", "other"] as const;
export const HEARING_STATUSES = ["confirmed", "producer_proposal", "unconfirmed"] as const;
/** Topics on which only the customer or the owner may decide (AI_DECIDED_RESERVED_TOPIC). */
export const RESERVED_TOPICS = ["budget", "contract_terms", "customer_wish"] as const;
export const HearingItem = z.strictObject({
  id: z.string().regex(/^H-\d{4}$/),
  recorded_on: IsoDate,
  topic: z.enum(HEARING_TOPICS),
  statement: Text(1000),
  status: z.enum(HEARING_STATUSES),
  /** Whose words / idea this is. `claude_draft` = an AI-drafted proposal; it can never be `confirmed`. */
  source: z.enum(["customer_words", "owner_note", "claude_draft"]),
  decided_by: z.enum(PEOPLE).nullable(),
  decided_on: IsoDate.nullable(),
  evidence_ref: EvidenceRef.nullable(),
  recorded_by: z.enum(RECORDERS),
  /** A later item that replaces this one (append-only: an item is superseded, not edited). */
  superseded_by: z.string().regex(/^H-\d{4}$/).nullable(),
});
export type HearingItem = z.infer<typeof HearingItem>;
/**
 * Hearing rows whose evidence_ref is this file are DERIVED: mirrors of the hearing record (lib/hearing, sync-ledger),
 * appended only through store.ts appendHearingRows. They are never edited (DERIVED_ROW_EDIT); a later mirror row
 * supersedes them.
 */
export const DERIVED_HEARING_REF = "notes/hearing.json";
export const isDerivedHearingRow = (row: { evidence_ref?: unknown }) => row.evidence_ref === DERIVED_HEARING_REF;

/** 素材: requested → received → verified (or rejected), with rights and consent kept on the same row. */
export const MATERIAL_KINDS = ["photo", "logo", "text", "menu", "map", "document", "other"] as const;
export const MATERIAL_STATUSES = ["requested", "received", "verified", "rejected"] as const;
export const Material = z.strictObject({
  id: z.string().regex(/^M-\d{4}$/),
  kind: z.enum(MATERIAL_KINDS),
  description: Text(300),
  status: z.enum(MATERIAL_STATUSES),
  requested_on: IsoDate.nullable(),
  received_on: IsoDate.nullable(),
  verified_on: IsoDate.nullable(),
  /** Only the owner verifies (a Claude check is advisory and goes in `note`). */
  verified_by: z.literal("owner").nullable(),
  rights_holder: z.enum(["customer", "third_party", "second_root", "unknown"]),
  /** Consent to use it on the site: none yet, verbal (note the date in evidence), written. */
  usage_consent: z.enum(["none", "verbal", "written"]),
  people_in_material: z.enum(["no", "yes", "unknown"]),
  person_consent: z.enum(["not_needed", "none", "verbal", "written"]),
  consent_ref: EvidenceRef.nullable(),
  file_ref: EvidenceRef.nullable(),
  sha256: Sha256.nullable(),
  note: OptText(400),
});
export type Material = z.infer<typeof Material>;

/** 仕様変更と承認の履歴: one row per request; approval is a decision by the customer or the owner, never by AI. */
export const SpecChange = z.strictObject({
  id: z.string().regex(/^X-\d{4}$/),
  requested_on: IsoDate,
  requested_by: z.enum(["customer", "owner", "producer"]),
  summary: Text(600),
  /** Whether it is inside what the contract covers: the owner judges; `unknown` until then. */
  scope: z.enum(["in_scope", "out_of_scope", "unknown"]),
  /** Whether it uses one of the contract's revision rounds (null = not judged yet). Our own bug fixes are false. */
  counts_as_revision: z.boolean().nullable(),
  status: z.enum(["proposed", "approved", "rejected", "withdrawn", "done"]),
  approved_by: z.enum(PEOPLE).nullable(),
  approved_on: IsoDate.nullable(),
  evidence_ref: EvidenceRef.nullable(),
  estimate_minutes: z.number().int().min(0).max(100_000).nullable(),
  recorded_by: z.enum(RECORDERS),
});
export type SpecChange = z.infer<typeof SpecChange>;

/**
 * 作業時間. Two axes, so every one of the six required distinctions is a cell of the table, not a guess:
 *   kind:    owner_bound (the owner's own time) / ai_processing (Claude, Codex... running) / customer_wait (calendar
 *            time waiting for the customer; not labour)
 *   purpose: sales (before the contract) / case_production (this case only) / first_time_rnd (first time we ever do
 *            it) / reusable_asset (a template or tool the next case reuses) / waiting (only with customer_wait)
 * `stage` is the unit-economics code (docs/design/unit-economics-50k.md §2: S1–S7 sales, D1–D10 delivery) or OTHER.
 */
export const TIME_KINDS = ["owner_bound", "ai_processing", "customer_wait"] as const;
export const TIME_PURPOSES = ["sales", "case_production", "first_time_rnd", "reusable_asset", "waiting"] as const;
export const STAGE_CODES = ["S1", "S2", "S3", "S5", "S7", "D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10", "OTHER"] as const;
export const ACTORS = ["owner", "claude", "codex", "chatgpt", "customer"] as const;
export const TimeEntry = z.strictObject({
  id: z.string().regex(/^T-\d{4}$/),
  date: IsoDate,
  minutes: z.number().int().min(1).max(24 * 60 * 14),
  kind: z.enum(TIME_KINDS),
  purpose: z.enum(TIME_PURPOSES),
  stage: z.enum(STAGE_CODES),
  actor: z.enum(ACTORS),
  basis: z.enum(BASES),
  /** For measured entries: the clock (optional but recommended). */
  started_at: IsoTime.nullable(),
  ended_at: IsoTime.nullable(),
  /**
   * AI time has a CAPACITY cost even when its cash cost is 0 (usage limits of a signed-in subscription, M4 in
   * unit-economics-50k.md): which pool it drew from and how many runs (Codex calls, image generations...).
   * Required for ai_processing (AI_POOL_MISSING), null otherwise.
   */
  ai_pool: z.enum(["claude_subscription", "chatgpt_subscription", "api_metered", "local", "unknown"]).nullable(),
  ai_runs: z.number().int().min(0).max(10_000).nullable(),
  note: OptText(300),
});
export type TimeEntry = z.infer<typeof TimeEntry>;

/** 経費. Only `paid_by: second_root` is a cost of the case; customer-paid items are recorded so nothing is forgotten. */
export const EXPENSE_CATEGORIES = ["domain", "hosting", "transfer_fee", "travel", "stock_material", "software", "outsourcing", "other"] as const;
export const Expense = z.strictObject({
  id: z.string().regex(/^E-\d{4}$/),
  date: IsoDate,
  amount_jpy: Yen,
  category: z.enum(EXPENSE_CATEGORIES),
  paid_by: z.enum(["second_root", "customer"]),
  reimbursable: z.boolean(),
  basis: z.enum(BASES),
  receipt_ref: EvidenceRef.nullable(),
  entered_by: z.enum(RECORDERS),
  note: OptText(300),
});
export type Expense = z.infer<typeof Expense>;

/**
 * 見積・契約・請求: the STATUS of each document, not its terms. The text of a quote or a contract lives in the private
 * document it points to (`doc_ref`); the ledger never holds or proposes a price or a term. Amounts are tax-included
 * yen as written on the document, entered by the owner only.
 */
export const DOC_KINDS = ["quote", "contract", "invoice", "receipt"] as const;
export const DOC_STATUSES = ["not_started", "drafted", "sent", "accepted", "signed", "rejected", "void", "paid"] as const;
export const DocumentRow = z.strictObject({
  id: z.string().regex(/^D-\d{4}$/),
  kind: z.enum(DOC_KINDS),
  status: z.enum(DOC_STATUSES),
  /** Free label for what the document is for, e.g. 着手金 / 残金 (the split itself is a term the owner decided). */
  label: OptText(80),
  amount_jpy_tax_included: Yen.nullable(),
  entered_by: z.enum(RECORDERS),
  issued_on: IsoDate.nullable(),
  due_on: IsoDate.nullable(),
  /** The quote / contract / invoice this one follows (e.g. an invoice → its contract). */
  related_doc_id: z.string().regex(/^D-\d{4}$/).nullable(),
  doc_ref: EvidenceRef.nullable(),
  note: OptText(300),
});
export type DocumentRow = z.infer<typeof DocumentRow>;

/** 入金: money that actually arrived (measured). The owner confirms it against the bank record. */
export const Payment = z.strictObject({
  id: z.string().regex(/^P-\d{4}$/),
  invoice_id: z.string().regex(/^D-\d{4}$/),
  received_on: IsoDate,
  amount_jpy: Yen.refine((n) => n > 0, "amount_zero"),
  method: z.enum(["bank_transfer", "cash", "card", "other"]),
  confirmed_by: z.literal("owner"),
  evidence_ref: EvidenceRef.nullable(),
});
export type Payment = z.infer<typeof Payment>;

/**
 * 改善メモ. `private_detail` may name the case (private store only); `public_summary` is the anonymised learning that
 * may become a public Issue — only when `publishable` and it passes learnings.ts (no names, contacts, URLs, amounts).
 */
export const NOTE_AREAS = ["sales", "hearing", "materials", "design", "implementation", "qa", "delivery", "admin", "tooling", "support"] as const;
export const ImprovementNote = z.strictObject({
  id: z.string().regex(/^N-\d{4}$/),
  recorded_on: IsoDate,
  area: z.enum(NOTE_AREAS),
  observation: Text(800),
  proposal: OptText(800),
  private_detail: OptText(1500),
  public_summary: OptText(600),
  publishable: z.boolean(),
  recorded_by: z.enum(RECORDERS),
});
export type ImprovementNote = z.infer<typeof ImprovementNote>;

export const StageChange = z.strictObject({
  stage: z.enum(STAGES),
  on: IsoDate,
  by: z.enum(RECORDERS),
  note: OptText(200),
});
export type StageChange = z.infer<typeof StageChange>;

export const CaseRecord = z.strictObject({
  schema: z.literal(CASE_SCHEMA),
  case_id: CaseId,
  /** true for CASEF ids only (check.ts FICTIONAL_MISMATCH). Fictional cases are the only ones the repo may hold. */
  fictional: z.boolean(),
  /** The private working name (may be the shop's name: private store only). */
  title: Text(120),
  /**
   * A neutral label usable in public learnings (e.g. P2612-a, F-bakery-1). Never the shop's name, never an Issue-like
   * number (S380, #263: check.ts PSEUDONYM_IDENTIFYING).
   */
  pseudonym: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/),
  /**
   * Words that identify the case and must never appear in a public learning, whatever the title says: the shop's
   * name and its parts, people's names, the area (learnings.ts). Private store only.
   */
  private_terms: z.array(Text(80)).max(50),
  trade: z.enum(TRADES),
  stage: z.enum(STAGES),
  stage_history: z.array(StageChange).min(1).max(200),
  opened_on: IsoDate,
  /**
   * Links to the existing sales ledger, all optional (the December private CSV cases have no DB row). No DB column
   * points back here yet: linking is one-way until a later, separately approved migration.
   */
  links: z.strictObject({
    sales_prospect_id: Uuid.nullable(),
    sales_outreach_id: Uuid.nullable(),
    private_csv_ref: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/).nullable(),
    /** SHA-256 of the filled-in template this case was created from (import-new refuses the same file twice). */
    source_sha256: Sha256.nullable(),
  }),
  /**
   * The owner's tax position, used only to take the output tax out of revenue for the profit figure (aggregate.ts).
   * unknown → profit uses tax-included revenue, with a warning. Never a statement of tax payable.
   */
  tax_treatment: z.enum(["unknown", "taxable", "exempt"]),
  hearing: z.array(HearingItem).max(500),
  materials: z.array(Material).max(1000),
  spec_changes: z.array(SpecChange).max(500),
  time_entries: z.array(TimeEntry).max(5000),
  expenses: z.array(Expense).max(1000),
  documents: z.array(DocumentRow).max(200),
  payments: z.array(Payment).max(200),
  improvement_notes: z.array(ImprovementNote).max(500),
  /**
   * Every workbook import: its _meta token, the row ids it added (so re-importing the same workbook skips them) and the
   * rows an owner's accepted edit changed, with the recorder they had before (the row itself now names the owner).
   */
  imports: z
    .array(
      z.strictObject({
        token: z.string().regex(/^[0-9a-f]{32}$/),
        imported_at: IsoTime,
        by: z.enum(RECORDERS),
        added: z.array(z.string().regex(/^[HMXTEDPN]-\d{4}$/)).max(5000),
        edited: z.array(z.strictObject({ id: z.string().regex(/^[HMXTEDPN]-\d{4}$/), recorder_was: z.enum(RECORDERS).nullable() })).max(5000),
      }),
    )
    .max(2000),
  /** Incremented on every write by the store; the generated workbook remembers it (STALE_WORKBOOK). */
  revision: z.number().int().min(1),
  updated_at: IsoTime,
});
export type CaseRecord = z.infer<typeof CaseRecord>;

/** The entry tables, in workbook order. Key = CaseRecord field; prefix = the row-id letter. */
export const TABLES = {
  hearing: { prefix: "H", schema: HearingItem },
  materials: { prefix: "M", schema: Material },
  spec_changes: { prefix: "X", schema: SpecChange },
  time_entries: { prefix: "T", schema: TimeEntry },
  expenses: { prefix: "E", schema: Expense },
  documents: { prefix: "D", schema: DocumentRow },
  payments: { prefix: "P", schema: Payment },
  improvement_notes: { prefix: "N", schema: ImprovementNote },
} as const;
export type TableName = keyof typeof TABLES;
export const TABLE_NAMES = Object.keys(TABLES) as TableName[];
export type Row = Record<string, string | number | boolean | null>;
