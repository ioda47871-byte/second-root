/**
 * Hearing system (docs/design/hearing-system.md): the declarative question bank, the per-case answer record and the
 * labels of the generated production spec. Pure (zod only).
 *
 *   - The QUESTION BANK is data (banks/*.ts), validated here when it is registered (banks/index.ts). A trade is added by
 *     writing one more data module and one registry line; the engine, the generator and the CLI do not change.
 *   - The ANSWER RECORD (`sr_hearing_v1`) lives only in the PRIVATE store, next to the case ledger's record:
 *     <root>/cases/<case_id>/notes/hearing.json. It is append-only: an edit is a new answer that `replaces` the old one,
 *     so the history of every question is kept.
 *   - Statuses and the "who decided" columns are the case ledger's own (lib/case-ledger/schema.ts): confirmed /
 *     producer_proposal / unconfirmed, decided_by customer / owner, recorded_by owner / claude. They are not redefined.
 */
import { z } from "zod";
import { CaseId, EvidenceRef, HEARING_STATUSES, HEARING_TOPICS, IsoDate, IsoTime, PEOPLE, RECORDERS, Text, TRADES } from "../case-ledger/schema";

export const BANK_SCHEMA = "sr_hearing_bank_v1";
export const HEARING_SCHEMA = "sr_hearing_v1";
export const SPEC_SCHEMA = "sr_hearing_spec_v1";

/** 初回 (first meeting) or 後日の回収 (collected later: numbers, lists, facts, materials). */
export const PHASES = ["first_meeting", "later_collection"] as const;
export type Phase = (typeof PHASES)[number];
export const PHASE_LABEL: Record<Phase, string> = { first_meeting: "初回", later_collection: "後日の回収" };

/**
 * The first meeting stays light (SR-SALES-002): purpose, information structure, publishing policy, update scope.
 * Later collection: facts (hours, warranty, payment...) and materials (logo, photos, documents).
 */
export const FIRST_MEETING_AREAS = ["purpose", "structure", "publishing", "update"] as const;
export const LATER_AREAS = ["facts", "materials"] as const;
export const AREAS = [...FIRST_MEETING_AREAS, ...LATER_AREAS] as const;
export type Area = (typeof AREAS)[number];
export const AREA_LABEL: Record<Area, string> = {
  purpose: "目的",
  structure: "情報構造",
  publishing: "掲載方針",
  update: "更新範囲",
  facts: "店の事実",
  materials: "素材",
};

const Slug = z.string().regex(/^[a-z][a-z0-9_]{0,40}$/);
export const QuestionId = z.string().regex(/^[a-z][a-z0-9]*(\.[a-z][a-z0-9_]*){1,3}$/);
const Label = z.string().trim().min(1).max(200);

// ---------- conditions (branching) ----------

/**
 * A condition on the CURRENT answers. `q` is a question id that must come earlier in the bank (so visibility is
 * computed in one pass). `is` = single value equals; `in` = single value is one of; `has` = a multi answer includes;
 * `answered` = the question has a non-empty answer. An unanswered or "未定" (null) answer satisfies none of is/in/has.
 */
export type Condition =
  | { q: string; is?: string; in?: string[]; has?: string; has_any?: string[]; answered?: boolean }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };
export const ConditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z
      .strictObject({ q: QuestionId, is: Slug.optional(), in: z.array(Slug).min(1).optional(), has: Slug.optional(), has_any: z.array(Slug).min(1).optional(), answered: z.boolean().optional() })
      .refine((c) => [c.is, c.in, c.has, c.has_any, c.answered].filter((v) => v !== undefined).length === 1, "exactly_one_test"),
    z.strictObject({ all: z.array(ConditionSchema).min(1) }),
    z.strictObject({ any: z.array(ConditionSchema).min(1) }),
    z.strictObject({ not: ConditionSchema }),
  ]),
);

// ---------- questions ----------

export const Option = z.strictObject({ value: Slug, label: Label });
export const QUESTION_KINDS = ["single", "multi", "text"] as const;

export const Question = z.strictObject({
  id: QuestionId,
  phase: z.enum(PHASES),
  area: z.enum(AREAS),
  /** The case ledger's hearing topic (the ledger mirror uses it; RESERVED topics are never drafted by AI). */
  topic: z.enum(HEARING_TOPICS),
  kind: z.enum(QUESTION_KINDS),
  /** The producer's wording (the meeting sheet). Japanese. */
  prompt: Label,
  help: z.string().trim().min(1).max(400).optional(),
  options: z.array(Option).min(2).max(20).optional(),
  when: ConditionSchema.optional(),
  /**
   * The customer's own wish or judgement (purpose, target, schedule...). AI never drafts or proposes an answer here
   * (AI_PROPOSES_RESERVED_TOPIC), whatever the topic.
   */
  reserved: z.boolean().optional(),
  /** The customer-facing wording used in the material-request message (later collection). Polite, no promises. */
  ask: z.string().trim().min(1).max(200).optional(),
  /** Never shown again; answers already given stay valid (question ids are never deleted or reused). */
  retired: z.boolean().optional(),
});
export type Question = z.infer<typeof Question>;

// ---------- generated items (rules) ----------

/** Sections of the spec that rules add to. Every generated item is a producer proposal (提案), never 確定. */
export const RULE_SECTIONS = ["page_sections", "features", "cms", "photos", "materials", "tasks"] as const;
export type RuleSection = (typeof RULE_SECTIONS)[number];
export const RULE_SECTION_LABEL: Record<RuleSection, string> = {
  page_sections: "頁の節",
  features: "必要な機能",
  cms: "CMS で管理する項目",
  photos: "必要な写真",
  materials: "必要な資料",
  tasks: "制作タスク",
};

export const ItemTemplate = z.strictObject({
  key: Slug,
  /** Producer-facing text. May contain `{labels:<question id>}` (the chosen option labels). Never a shop fact. */
  text: z.string().trim().min(1).max(300),
  /** For page_sections: the sitemap node the section belongs to. */
  page: Slug.optional(),
  /** For page_sections on an `each` node: only the expanded pages of these option values (e.g. ["bodywork"]). */
  only: z.array(Slug).min(1).optional(),
  /** Customer-facing wording for the material-request message (photos / materials only). */
  ask: z.string().trim().min(1).max(200).optional(),
  note: z.string().trim().min(1).max(300).optional(),
});
export type ItemTemplate = z.infer<typeof ItemTemplate>;

export const Rule = z.strictObject({
  id: Slug,
  when: ConditionSchema.optional(),
  add: z.strictObject(Object.fromEntries(RULE_SECTIONS.map((s) => [s, z.array(ItemTemplate).min(1).optional()])) as Record<RuleSection, z.ZodOptional<z.ZodArray<typeof ItemTemplate>>>),
});
export type Rule = z.infer<typeof Rule>;

/**
 * A sitemap node. `each`: one node per chosen option of that multi / single question (title `{label}` = the option
 * label), e.g. one service page per chosen work type.
 */
export const SitemapNode = z.strictObject({
  id: Slug,
  parent: Slug.nullable(),
  title: z.string().trim().min(1).max(80),
  role: z.string().trim().min(1).max(200),
  sections: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
  when: ConditionSchema.optional(),
  each: QuestionId.optional(),
  /** Excluded from each-expansion (e.g. "other"). */
  each_except: z.array(Slug).optional(),
});
export type SitemapNode = z.infer<typeof SitemapNode>;

export const BankPack = z.strictObject({
  schema: z.literal(BANK_SCHEMA),
  /** "common" for the questions every trade shares; otherwise the trade's slug (e.g. automotive). */
  trade: Slug,
  label: Label,
  /** The case ledger's trade value a case must have to use this pack (common: null). */
  ledger_trade: z.enum(TRADES).nullable(),
  version: z.string().regex(/^\d{4}-\d{2}-\d{2}\.\d+$/),
  questions: z.array(Question).max(300),
  rules: z.array(Rule).max(300),
  sitemap: z.array(SitemapNode).max(60),
});
export type BankPack = z.infer<typeof BankPack>;

/** A trade's bank merged with the common one (common first). This is what the engine runs on. */
export type Bank = {
  trade: string;
  label: string;
  ledger_trade: (typeof TRADES)[number] | null;
  versions: Record<string, string>;
  questions: Question[];
  rules: Rule[];
  sitemap: SitemapNode[];
};

// ---------- the per-case answer record (private store only) ----------

export const ANSWER_SOURCES = ["customer_words", "owner_note", "claude_draft"] as const;
export const AnswerValue = z.union([Slug, z.array(Slug).min(1).max(20), Text(1000)]).nullable();
export type AnswerValue = z.infer<typeof AnswerValue>;

export const Answer = z.strictObject({
  seq: z.number().int().min(1),
  question_id: QuestionId,
  /** single: option value; multi: option values; text: the words as said. null = 未定 (asked, not decided). */
  value: AnswerValue,
  status: z.enum(HEARING_STATUSES),
  source: z.enum(ANSWER_SOURCES),
  decided_by: z.enum(PEOPLE).nullable(),
  decided_on: IsoDate.nullable(),
  note: Text(1000).nullable(),
  evidence_ref: EvidenceRef.nullable(),
  recorded_by: z.enum(RECORDERS),
  recorded_at: IsoTime,
  /** The answer this one replaces (an edit). null for the first answer to a question. */
  replaces: z.number().int().min(1).nullable(),
  reason: Text(400).nullable(),
});
export type Answer = z.infer<typeof Answer>;

/**
 * One ledger row written by sync-ledger. `mirror`: the answer itself. `reopened`: the answer again after its question came back. `closed`: the answer's question was hidden by a
 * branch, so its mirror row was superseded by a closing row (the answer stays in this record as inactive).
 */
export const LedgerSync = z.strictObject({
  seq: z.number().int().min(1),
  ledger_row: z.string().regex(/^H-\d{4}$/),
  /** Older files have no kind: they only held mirrors. `reopened`: a revived answer mirrored again after a closing row. */
  kind: z.enum(["mirror", "closed", "reopened"]).default("mirror"),
});

export const HearingRecord = z.strictObject({
  schema: z.literal(HEARING_SCHEMA),
  case_id: CaseId,
  fictional: z.boolean(),
  trade: Slug,
  /** The bank versions the record was started with (informational; question ids never change meaning). */
  bank_versions: z.record(Slug, z.string()),
  started_on: IsoDate,
  started_by: z.enum(RECORDERS),
  answers: z.array(Answer).max(3000),
  /** Answers mirrored into the case ledger's hearing table (sync-ledger). */
  ledger_sync: z.array(LedgerSync).max(3000),
  revision: z.number().int().min(0),
  updated_at: IsoTime,
});
export type HearingRecord = z.infer<typeof HearingRecord>;

// ---------- spec labels ----------

/** 確定 = the customer or the owner decided it; 提案 = a producer proposal; 未確認 = not yet known. */
export const LABELS = ["確定", "提案", "未確認"] as const;
export type SpecLabel = (typeof LABELS)[number];
export const STATUS_LABEL: Record<(typeof HEARING_STATUSES)[number], SpecLabel> = {
  confirmed: "確定",
  producer_proposal: "提案",
  unconfirmed: "未確認",
};
