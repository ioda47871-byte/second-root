/**
 * The hearing engine (docs/design/hearing-system.md §3): bank validation and merge, branching, the current answer of
 * each question, the next questions, progress, and the record rules. Pure: no file access (store.ts does that).
 */
import type { Actor } from "../case-ledger/actor";
import { RESERVED_TOPICS } from "../case-ledger/schema";
import { forbiddenWording } from "./wording";
import {
  Answer,
  BankPack,
  BRIEF_SECTIONS,
  FIRST_MEETING_AREAS,
  HearingRecord,
  LATER_AREAS,
  PHASES,
  RULE_SECTIONS,
  type AnswerValue,
  type Bank,
  type Condition,
  type Phase,
  type Question,
} from "./schema";

export type Finding = { code: string; path: string; message?: string };

export class HearingError extends Error {
  constructor(
    public code: string,
    public findings: Finding[] = [],
  ) {
    super(findings.length ? `${code}: ${findings.map((f) => `${f.code}@${f.path}${f.message ? ` (${f.message})` : ""}`).join("; ")}` : code);
  }
}

// ---------- bank ----------

function conditionRefs(c: Condition): { q: string; values: string[] }[] {
  if ("all" in c) return c.all.flatMap(conditionRefs);
  if ("any" in c) return c.any.flatMap(conditionRefs);
  if ("not" in c) return conditionRefs(c.not);
  return [{ q: c.q, values: [c.is, c.has, ...(c.in ?? []), ...(c.has_any ?? [])].filter((v): v is string => typeof v === "string") }];
}

/** The common pack as this trade uses it (pack.common): without the omitted parts, with the trade's 必須 marks. */
function commonFor(common: BankPack, pack: BankPack): BankPack {
  const u = pack.common;
  if (!u) return common;
  return {
    ...common,
    questions: common.questions.filter((q) => !u.omit_questions.includes(q.id)).map((q) => (u.must.includes(q.id) ? { ...q, must: true } : q)),
    rules: common.rules.filter((r) => !u.omit_rules.includes(r.id)),
    sitemap: common.sitemap.filter((n) => !u.omit_sitemap.includes(n.id)),
  };
}

/** Every omitted / marked name exists, and nothing kept in common still refers to something omitted. */
function commonUseProblems(common: BankPack, pack: BankPack): Finding[] {
  const u = pack.common;
  if (!u) return [];
  const out: Finding[] = [];
  const unknown = (names: string[], have: string[], path: string) => names.filter((n) => !have.includes(n)).forEach((n) => out.push({ code: "COMMON_NAME_UNKNOWN", path, message: n }));
  unknown([...u.omit_questions, ...u.must], common.questions.map((q) => q.id), "common.questions");
  unknown(u.omit_rules, common.rules.map((r) => r.id), "common.rules");
  unknown(u.omit_sitemap, common.sitemap.map((n) => n.id), "common.sitemap");
  const kept = commonFor(common, pack);
  const check = (ids: string[], path: string) => ids.filter((id) => u.omit_questions.includes(id)).forEach((id) => out.push({ code: "COMMON_DEPENDS_ON_OMITTED", path, message: id }));
  const refs = (c: Condition | undefined) => (c ? conditionRefs(c).map((r) => r.q) : []);
  for (const q of kept.questions) check(refs(q.when), q.id);
  for (const r of kept.rules) {
    check(refs(r.when), r.id);
    for (const s of RULE_SECTIONS) for (const t of r.add[s] ?? []) {
      check([...t.text.matchAll(/\{labels:([a-z0-9_.]+)\}/g)].map((m) => m[1]), `${r.id}.${t.key}`);
      if (t.page && !kept.sitemap.some((n) => n.id === t.page)) out.push({ code: "COMMON_DEPENDS_ON_OMITTED", path: `${r.id}.${t.key}`, message: t.page });
    }
  }
  for (const n of kept.sitemap) {
    check([...refs(n.when), ...(n.each ? [n.each] : [])], n.id);
    if (n.parent !== null && !kept.sitemap.some((x) => x.id === n.parent)) out.push({ code: "COMMON_DEPENDS_ON_OMITTED", path: n.id, message: n.parent });
  }
  return out;
}

/**
 * Validates one pack against itself and the packs before it (`earlier`: e.g. common for a trade pack).
 * Returns the problems (empty = valid). The registry refuses a pack with problems.
 */
export function validatePack(input: unknown, earlierIn: BankPack[] = []): { pack: BankPack | null; problems: Finding[]; warnings: Finding[] } {
  const parsed = BankPack.safeParse(input);
  if (!parsed.success) return { pack: null, problems: parsed.error.issues.map((i) => ({ code: "BANK_SCHEMA", path: i.path.join("."), message: i.message })), warnings: [] };
  const pack = parsed.data;
  const problems: Finding[] = earlierIn.flatMap((e) => (e.trade === "common" ? commonUseProblems(e, pack) : []));
  const earlier = earlierIn.map((e) => (e.trade === "common" ? commonFor(e, pack) : e));
  const warnings: Finding[] = [];
  const known = new Map<string, Question>();
  for (const e of earlier) for (const q of e.questions) known.set(q.id, q);
  const checkCond = (c: Condition | undefined, path: string, before: Map<string, Question>) => {
    if (!c) return;
    for (const r of conditionRefs(c)) {
      const q = before.get(r.q);
      if (!q) {
        problems.push({ code: "CONDITION_REFERS_TO_LATER_OR_UNKNOWN", path, message: r.q });
        continue;
      }
      if (q.kind === "text" && r.values.length) problems.push({ code: "CONDITION_ON_TEXT_VALUE", path, message: r.q });
      if (q.retired) warnings.push({ code: "RETIRED_DEPENDENCY", path, message: `${r.q} is retired: the condition can only be true through old answers` });
      const opts = new Set((q.options ?? []).map((o) => o.value));
      for (const v of r.values) if (!opts.has(v)) problems.push({ code: "CONDITION_OPTION_UNKNOWN", path, message: `${r.q}=${v}` });
    }
  };
  pack.questions.forEach((q, i) => {
    const p = `questions[${i}](${q.id})`;
    if (known.has(q.id)) problems.push({ code: "QUESTION_ID_DUPLICATE", path: p });
    if (!q.id.startsWith(`${pack.trade}.`)) problems.push({ code: "QUESTION_ID_PREFIX", path: p, message: `ids in this pack start with "${pack.trade}."` });
    if (q.kind === "text" && q.options) problems.push({ code: "TEXT_WITH_OPTIONS", path: p });
    if (q.kind !== "text" && !q.options) problems.push({ code: "CHOICE_WITHOUT_OPTIONS", path: p });
    if (q.options && new Set(q.options.map((o) => o.value)).size !== q.options.length) problems.push({ code: "OPTION_DUPLICATE", path: p });
    for (const o of q.options ?? []) {
      if (o.alone && q.kind !== "multi") problems.push({ code: "ALONE_ON_NON_MULTI", path: p, message: o.value });
      if (o.goes_with && !o.alone) problems.push({ code: "GOES_WITH_WITHOUT_ALONE", path: p, message: o.value });
      for (const v of o.goes_with ?? []) if (!q.options!.some((x) => x.value === v)) problems.push({ code: "GOES_WITH_UNKNOWN", path: p, message: v });
    }
    if ((q.ranked || q.max !== undefined) && q.kind !== "multi") problems.push({ code: "RANK_ON_NON_MULTI", path: p });
    if (q.group && !q.row) problems.push({ code: "GROUP_WITHOUT_ROW", path: p });
    if (q.phase === "first_meeting" && !(FIRST_MEETING_AREAS as readonly string[]).includes(q.area))
      problems.push({ code: "FIRST_MEETING_AREA", path: p, message: "the first meeting asks purpose / structure / publishing / update only (SR-SALES-002)" });
    if (q.phase === "later_collection" && !(LATER_AREAS as readonly string[]).includes(q.area) && !(FIRST_MEETING_AREAS as readonly string[]).includes(q.area))
      problems.push({ code: "AREA_UNKNOWN", path: p });
    if ((RESERVED_TOPICS as readonly string[]).includes(q.topic) && !q.reserved) problems.push({ code: "RESERVED_TOPIC_NOT_MARKED", path: p });
    if (q.ask) for (const code of forbiddenWording(q.ask)) problems.push({ code: `ASK_WORDING_${code}`, path: p });
    checkCond(q.when, `${p}.when`, known);
    known.set(q.id, q);
  });
  const nodeIds = new Set<string>();
  for (const e of earlier) for (const n of e.sitemap) nodeIds.add(n.id);
  pack.sitemap.forEach((n, i) => {
    const p = `sitemap[${i}](${n.id})`;
    if (nodeIds.has(n.id)) problems.push({ code: "SITEMAP_ID_DUPLICATE", path: p });
    if (n.parent !== null && !nodeIds.has(n.parent)) problems.push({ code: "SITEMAP_PARENT_UNKNOWN", path: p, message: n.parent });
    checkCond(n.when, `${p}.when`, known);
    if (n.each) {
      const q = known.get(n.each);
      if (!q || q.kind === "text") problems.push({ code: "SITEMAP_EACH_INVALID", path: p, message: n.each });
    }
    nodeIds.add(n.id);
  });
  const ruleIds = new Set<string>();
  const keys = new Set<string>();
  for (const e of earlier) for (const r of e.rules) for (const s of RULE_SECTIONS) for (const t of r.add[s] ?? []) keys.add(`${s}:${t.key}`);
  pack.rules.forEach((r, i) => {
    const p = `rules[${i}](${r.id})`;
    if (ruleIds.has(r.id)) problems.push({ code: "RULE_ID_DUPLICATE", path: p });
    ruleIds.add(r.id);
    checkCond(r.when, `${p}.when`, known);
    for (const s of RULE_SECTIONS) {
      if (r.add[s] && !pack.brief && BRIEF_SECTIONS.includes(s)) problems.push({ code: "BRIEF_SECTION_WITHOUT_BRIEF", path: `${p}.${s}` });
      for (const t of r.add[s] ?? []) {
        if (keys.has(`${s}:${t.key}`)) problems.push({ code: "ITEM_KEY_DUPLICATE", path: `${p}.${s}`, message: t.key });
        keys.add(`${s}:${t.key}`);
        if (s === "page_sections" && (!t.page || !nodeIds.has(t.page))) problems.push({ code: "PAGE_SECTION_NODE_UNKNOWN", path: `${p}.${s}`, message: t.page ?? "(none)" });
        if (s !== "page_sections" && (t.page || t.only)) problems.push({ code: "PAGE_ON_NON_PAGE_ITEM", path: `${p}.${s}` });
        if (t.only) {
          const node = [...earlier.flatMap((e) => e.sitemap), ...pack.sitemap].find((n) => n.id === t.page);
          const eachQ = node?.each ? known.get(node.each) : undefined;
          if (!eachQ) problems.push({ code: "ONLY_WITHOUT_EACH_NODE", path: `${p}.${s}`, message: t.key });
          else for (const v of t.only) if (!eachQ.options?.some((o) => o.value === v)) problems.push({ code: "ONLY_OPTION_UNKNOWN", path: `${p}.${s}`, message: v });
        }
        for (const m of t.text.matchAll(/\{labels:([a-z0-9_.]+)\}/g)) {
          const tq = known.get(m[1]);
          if (!tq) problems.push({ code: "TEMPLATE_QUESTION_UNKNOWN", path: `${p}.${s}`, message: m[1] });
          // a free-text answer must never flow into generated text (Identity Lock)
          else if (tq.kind === "text") problems.push({ code: "TEMPLATE_ON_TEXT_QUESTION", path: `${p}.${s}`, message: m[1] });
        }
        if (t.ask) for (const code of forbiddenWording(t.ask)) problems.push({ code: `ASK_WORDING_${code}`, path: `${p}.${s}`, message: t.key });
        if (/\{(?!labels:)[^}]*\}/.test(t.text)) problems.push({ code: "TEMPLATE_PLACEHOLDER_UNKNOWN", path: `${p}.${s}`, message: t.key });
      }
    }
  });
  if (pack.brief) {
    const b = pack.brief;
    const eq = known.get(b.errands_q);
    if (!eq || eq.kind !== "multi" || !eq.ranked) problems.push({ code: "BRIEF_ERRANDS_QUESTION", path: "brief.errands_q", message: b.errands_q });
    const values = (eq?.options ?? []).map((o) => o.value);
    // every errand option has its own end condition, once
    if ([...values].sort().join() !== b.errands.map((e) => e.value).sort().join()) problems.push({ code: "BRIEF_ERRANDS_MISMATCH", path: "brief.errands" });
    for (const e of b.errands) for (const id of e.needs) if (!known.has(id)) problems.push({ code: "BRIEF_QUESTION_UNKNOWN", path: `brief.errands.${e.value}`, message: id });
    for (const id of b.quotes) if (known.get(id)?.kind !== "text") problems.push({ code: "BRIEF_QUOTE_NOT_TEXT", path: "brief.quotes", message: id });
  }
  return { pack, problems, warnings };
}

export function mergeBank(commonIn: BankPack, trade: BankPack): Bank {
  const common = commonFor(commonIn, trade);
  return {
    trade: trade.trade,
    label: trade.label,
    ledger_trade: trade.ledger_trade,
    versions: { [common.trade]: common.version, [trade.trade]: trade.version },
    questions: [...common.questions, ...trade.questions],
    rules: [...common.rules, ...trade.rules],
    sitemap: [...common.sitemap, ...trade.sitemap],
    ...(trade.brief ? { brief: trade.brief } : {}),
  };
}

export const questionById = (bank: Bank, id: string) => bank.questions.find((q) => q.id === id);

// ---------- answers and branching ----------

/** The latest answer of each question (an edit replaces the earlier one; history stays in `answers`). */
export function latestAnswers(record: HearingRecord): Map<string, Answer> {
  const m = new Map<string, Answer>();
  for (const a of record.answers) m.set(a.question_id, a);
  return m;
}

export function evaluate(c: Condition | undefined, values: Map<string, AnswerValue>): boolean {
  if (!c) return true;
  if ("all" in c) return c.all.every((x) => evaluate(x, values));
  if ("any" in c) return c.any.some((x) => evaluate(x, values));
  if ("not" in c) return !evaluate(c.not, values);
  const v = values.get(c.q);
  const present = v !== undefined && v !== null;
  if (c.answered !== undefined) return c.answered === present;
  if (!present) return false;
  if (c.is !== undefined) return v === c.is;
  if (c.in !== undefined) return typeof v === "string" && c.in.includes(v);
  if (c.has !== undefined) return Array.isArray(v) ? v.includes(c.has) : v === c.has;
  if (c.has_any !== undefined) return Array.isArray(v) ? v.some((x) => c.has_any!.includes(x)) : typeof v === "string" && c.has_any.includes(v);
  return false;
}

export type QuestionState = {
  question: Question;
  visible: boolean;
  answer: Answer | null;
  /** Answered but hidden by a branch (a parent answer changed): kept in the record, left out of the spec. */
  inactive: boolean;
  /**
   * Visible and answered, but the question was hidden by a branch at some point after this answer was given, and
   * came back when a parent changed again. The old answer needs a fresh look: the spec shows it as 未確認 until a new
   * answer (edit) is recorded.
   */
  revived: boolean;
};

/**
 * Visibility in bank order (docs §3.4): a question's condition sees only the answers of questions that are themselves
 * visible, so hiding a parent hides the whole branch under it, whatever the old answers below it say.
 */
function visibleSet(bank: Bank, answers: Answer[]): { visible: Set<string>; latest: Map<string, Answer> } {
  const latest = new Map<string, Answer>();
  for (const a of answers) latest.set(a.question_id, a);
  const effective = new Map<string, AnswerValue>();
  const visible = new Set<string>();
  for (const q of bank.questions) {
    if (q.retired || !evaluate(q.when, effective)) continue;
    visible.add(q.id);
    const a = latest.get(q.id);
    if (a) effective.set(q.id, a.value);
  }
  return { visible, latest };
}

export function questionStates(bank: Bank, record: HearingRecord): QuestionState[] {
  const { visible, latest } = visibleSet(bank, record.answers);
  // revived: replay the history after each visible answer and look for a moment its question was hidden
  const revived = new Set<string>();
  const candidates = bank.questions.filter((q) => visible.has(q.id) && latest.has(q.id));
  if (candidates.length) {
    for (let k = 1; k < record.answers.length; k++) {
      const pending = candidates.filter((q) => !revived.has(q.id) && latest.get(q.id)!.seq <= k);
      if (!pending.length) continue;
      const at = visibleSet(bank, record.answers.slice(0, k)).visible;
      for (const q of pending) if (!at.has(q.id)) revived.add(q.id);
    }
  }
  return bank.questions.map((q) => {
    const answer = latest.get(q.id) ?? null;
    const vis = visible.has(q.id);
    return { question: q, visible: vis, answer, inactive: !vis && answer !== null, revived: vis && revived.has(q.id) };
  });
}

/** The answers that count: visible questions only. */
export function effectiveValues(bank: Bank, record: HearingRecord): Map<string, AnswerValue> {
  const m = new Map<string, AnswerValue>();
  for (const s of questionStates(bank, record)) if (s.visible && s.answer) m.set(s.question.id, s.answer.value);
  return m;
}

/** The next questions to ask: visible and not answered, first meeting before later collection, bank order. */
export function nextQuestions(bank: Bank, record: HearingRecord, opts: { phase?: Phase; limit?: number } = {}): Question[] {
  const states = questionStates(bank, record).filter((s) => s.visible && !s.answer && (!opts.phase || s.question.phase === opts.phase));
  const ordered = PHASES.flatMap((p) => states.filter((s) => s.question.phase === p));
  return ordered.slice(0, opts.limit ?? ordered.length).map((s) => s.question);
}

export type Progress = {
  phase: Phase;
  visible: number;
  answered: number;
  confirmed: number;
  producer_proposal: number;
  unconfirmed: number;
  pending_null: number;
  unanswered: number;
};

export function progress(bank: Bank, record: HearingRecord): { phases: Progress[]; inactive: string[]; revived: string[]; edits: number } {
  const states = questionStates(bank, record);
  const phases = PHASES.map((phase) => {
    const vis = states.filter((s) => s.visible && s.question.phase === phase);
    const ans = vis.filter((s) => s.answer);
    return {
      phase,
      visible: vis.length,
      answered: ans.length,
      confirmed: ans.filter((s) => s.answer!.status === "confirmed").length,
      producer_proposal: ans.filter((s) => s.answer!.status === "producer_proposal").length,
      unconfirmed: ans.filter((s) => s.answer!.status === "unconfirmed").length,
      pending_null: ans.filter((s) => s.answer!.value === null).length,
      unanswered: vis.length - ans.length,
    };
  });
  return {
    phases,
    inactive: states.filter((s) => s.inactive).map((s) => s.question.id),
    revived: states.filter((s) => s.revived).map((s) => s.question.id),
    edits: record.answers.filter((a) => a.replaces !== null).length,
  };
}

export function history(record: HearingRecord, questionId: string): Answer[] {
  return record.answers.filter((a) => a.question_id === questionId);
}

// ---------- values ----------

/**
 * Parses what was typed for a question: single = an option value or its label; multi = values / labels separated by
 * , 、 or ;; text = as typed. "-" or "未定" = null (asked, not decided). Throws VALUE_* on anything else.
 */
export function parseValue(q: Question, raw: string): AnswerValue {
  const s = raw.trim();
  if (s === "-" || s === "未定") return null;
  if (q.kind === "text") return s;
  const opts = (q.options ?? []).filter((o) => !o.retired);
  const one = (t: string) => {
    const o = opts.find((x) => x.value === t || x.label === t);
    if (!o) throw new HearingError("VALUE_OPTION_UNKNOWN", [{ code: "VALUE_OPTION_UNKNOWN", path: q.id, message: `${t}; options: ${opts.map((x) => x.value).join(" ")}` }]);
    return o.value;
  };
  if (q.kind === "single") return one(s);
  const parts = s.split(/[,、;；]/).map((t) => t.trim()).filter(Boolean);
  return [...new Set(parts.map(one))];
}

export function valueText(q: Question, v: AnswerValue): string {
  if (v === null) return "未定";
  if (q.kind === "text") return String(v);
  const label = (x: string) => q.options?.find((o) => o.value === x)?.label ?? x;
  if (Array.isArray(v)) return v.map((x, i) => (q.ranked ? `${i + 1}. ${label(x)}` : label(x))).join("、");
  return label(v);
}

/** The marks of one multi answer that cannot both be true: an `alone` option and the others marked with it. */
export function clashOf(q: Question, v: AnswerValue): { alone: string; others: string[] } | null {
  if (!Array.isArray(v)) return null;
  for (const o of q.options ?? []) {
    if (!o.alone || !v.includes(o.value)) continue;
    const others = v.filter((x) => x !== o.value && !(o.goes_with ?? []).includes(x));
    if (others.length) return { alone: o.value, others };
  }
  return null;
}

/** The questions whose answers made a condition true (of an `any`, only the branches that are true). */
function causes(c: Condition, values: Map<string, AnswerValue>): string[] {
  if ("all" in c) return c.all.flatMap((x) => causes(x, values));
  if ("any" in c) return c.any.filter((x) => evaluate(x, values)).flatMap((x) => causes(x, values));
  if ("not" in c) return conditionRefs(c.not).map((r) => r.q);
  return [c.q];
}

/**
 * Every question behind something that is still to be decided (the brief's conflicts): the marks that clash inside one
 * question, and the answers that made a conflict rule true. Nothing is handed on from these until they are settled.
 */
export function unsettledQuestions(bank: Bank, record: HearingRecord): Set<string> {
  const values = effectiveValues(bank, record);
  return new Set([
    ...bank.questions.filter((q) => clashOf(q, values.get(q.id) ?? null)).map((q) => q.id),
    ...bank.rules.filter((r) => r.add.conflicts && r.when && evaluate(r.when, values)).flatMap((r) => causes(r.when!, values)),
  ]);
}

// ---------- record rules ----------

/** Validates a record against the schema and the bank. Errors make a record unwritable. */
export function checkRecord(input: unknown, bank: Bank): { record: HearingRecord | null; errors: Finding[] } {
  const parsed = HearingRecord.safeParse(input);
  if (!parsed.success) return { record: null, errors: parsed.error.issues.map((i) => ({ code: "SCHEMA", path: i.path.join("."), message: i.message })) };
  const r = parsed.data;
  const errors: Finding[] = [];
  const err = (code: string, path: string, message?: string) => errors.push({ code, path, message });
  if (r.case_id.startsWith("CASEF-") !== r.fictional) err("FICTIONAL_MISMATCH", "fictional");
  if (/-POOL-/.test(r.case_id)) err("POOL_HAS_NO_HEARING", "case_id");
  if (r.trade !== bank.trade) err("TRADE_MISMATCH", "trade", `${r.trade} != ${bank.trade}`);
  const lastSeq = new Map<string, number>();
  const bySeq = new Map<number, Answer>();
  r.answers.forEach((a, i) => {
    const p = `answers[${i}](${a.question_id})`;
    if (a.seq !== i + 1) err("SEQ_ORDER", p);
    bySeq.set(a.seq, a);
    const q = questionById(bank, a.question_id);
    if (!q) {
      err("QUESTION_UNKNOWN", p);
      return;
    }
    // value against the question
    if (a.value !== null) {
      if (q.kind === "text" && typeof a.value !== "string") err("VALUE_KIND_MISMATCH", p);
      if (q.kind === "single" && (typeof a.value !== "string" || !q.options!.some((o) => o.value === a.value))) err("VALUE_OPTION_UNKNOWN", p);
      if (q.kind === "multi" && (!Array.isArray(a.value) || a.value.some((v) => !q.options!.some((o) => o.value === v)))) err("VALUE_OPTION_UNKNOWN", p);
    }
    if (q.max !== undefined && Array.isArray(a.value) && a.value.length > q.max) err("VALUE_TOO_MANY", p, `at most ${q.max}`);
    // the case ledger's hearing rules, the same codes (lib/case-ledger/check.ts)
    if (a.status === "confirmed") {
      if (!a.decided_by || !a.decided_on) err("CONFIRMED_WITHOUT_DECIDER", p, "a confirmed answer needs decided_by (customer/owner) and decided_on");
      if (a.source === "claude_draft") err("AI_DRAFT_CONFIRMED", p);
      if (a.recorded_by === "claude") err("CONFIRMED_BY_CLAUDE", p, "only the owner records a confirmed answer");
    } else if (a.decided_by || a.decided_on) err("DECIDER_ON_OPEN_ITEM", p);
    if (a.value === null && a.status !== "unconfirmed") err("UNDECIDED_NOT_UNCONFIRMED", p, "未定 (null) is always unconfirmed");
    const reserved = q.reserved || (RESERVED_TOPICS as readonly string[]).includes(q.topic);
    if (reserved && a.source === "claude_draft") err("AI_PROPOSES_RESERVED_TOPIC", p, "the customer's wishes, price and contract terms are never drafted by AI");
    if (reserved && a.status === "producer_proposal") err("RESERVED_NOT_PROPOSAL", p, "the customer's wish is the customer's words (unconfirmed or confirmed), never a producer proposal");
    if (a.source === "claude_draft" && a.recorded_by !== "claude") err("CLAUDE_DRAFT_NOT_BY_CLAUDE", p);
    if (a.source === "owner_note" && a.recorded_by === "claude") err("OWNER_NOTE_BY_CLAUDE", p, "Claude records customer words (unconfirmed) or its own draft, not the owner's note");
    if (a.status === "producer_proposal" && a.source === "customer_words") err("PROPOSAL_AS_CUSTOMER_WORDS", p, "a producer proposal is an owner note or a Claude draft, not the customer's words");
    if (a.decided_on && a.decided_on > a.recorded_at.slice(0, 10)) err("DECIDED_AFTER_RECORDED", p, "decided_on is after the day it was recorded");
    // append-only history
    const prev = lastSeq.get(a.question_id);
    if (prev === undefined && a.replaces !== null) err("REPLACES_INVALID", p, "a first answer replaces nothing");
    if (prev !== undefined && a.replaces !== prev) err("EDIT_MUST_REPLACE_LATEST", p, `replaces should be ${prev}`);
    if (prev !== undefined && !a.reason) err("EDIT_WITHOUT_REASON", p);
    lastSeq.set(a.question_id, a.seq);
  });
  const synced = new Set<string>();
  r.ledger_sync.forEach((s, i) => {
    if (!bySeq.has(s.seq)) err("LEDGER_SYNC_SEQ_UNKNOWN", `ledger_sync[${i}]`);
    // a row id stands for one sync entry; the same answer may be closed and reopened more than once
    if (synced.has(s.ledger_row)) err("LEDGER_SYNC_DUPLICATE", `ledger_sync[${i}]`);
    synced.add(s.ledger_row);
  });
  return { record: errors.length ? null : r, errors };
}

export type AnswerInput = {
  question_id: string;
  value: AnswerValue;
  status?: Answer["status"];
  source?: Answer["source"];
  decided_by?: Answer["decided_by"];
  decided_on?: string | null;
  note?: string | null;
  evidence_ref?: string | null;
  reason?: string | null;
};

/**
 * Appends an answer (mode "answer": the question must be unanswered; "edit": it must have an answer, which is
 * replaced). The recorder comes from the actor. With actor=claude: no confirmed answer, no replacing a confirmed
 * answer (a human decision is changed by a human), no draft on a reserved question.
 */
export function appendAnswer(bank: Bank, record: HearingRecord, input: AnswerInput, actor: Actor, mode: "answer" | "edit", now: string): HearingRecord {
  const q = questionById(bank, input.question_id);
  if (!q || q.retired) throw new HearingError("QUESTION_UNKNOWN", [{ code: "QUESTION_UNKNOWN", path: input.question_id }]);
  const state = questionStates(bank, record).find((s) => s.question.id === q.id)!;
  if (!state.visible) throw new HearingError("QUESTION_HIDDEN", [{ code: "QUESTION_HIDDEN", path: q.id, message: "not asked with the current answers (a branch hides it)" }]);
  const latest = latestAnswers(record).get(q.id) ?? null;
  if (mode === "answer" && latest) throw new HearingError("ALREADY_ANSWERED", [{ code: "ALREADY_ANSWERED", path: q.id, message: `seq ${latest.seq}; use edit` }]);
  if (mode === "edit" && !latest) throw new HearingError("NOT_ANSWERED", [{ code: "NOT_ANSWERED", path: q.id, message: "use answer" }]);
  const status = input.status ?? "unconfirmed";
  const problems: Finding[] = [];
  if (actor === "claude") {
    if (status === "confirmed") problems.push({ code: "CONFIRMED_BY_CLAUDE_ACTOR", path: q.id, message: "record the customer's words as unconfirmed; the owner confirms" });
    if (latest?.status === "confirmed") problems.push({ code: "REPLACE_CONFIRMED_BY_CLAUDE_ACTOR", path: q.id, message: "a confirmed answer is changed by the owner" });
  }
  if (actor === "owner" && input.source === "claude_draft") problems.push({ code: "CLAUDE_DRAFT_NOT_BY_CLAUDE", path: q.id });
  if (problems.length) throw new HearingError("ACTOR_REFUSED", problems);
  const answer: Answer = Answer.parse({
    seq: record.answers.length + 1,
    question_id: q.id,
    value: input.value,
    status,
    source: input.source ?? "customer_words",
    decided_by: input.decided_by ?? null,
    decided_on: input.decided_on ?? null,
    note: input.note ?? null,
    evidence_ref: input.evidence_ref ?? null,
    recorded_by: actor,
    recorded_at: now,
    replaces: mode === "edit" ? latest!.seq : null,
    reason: input.reason ?? null,
  });
  return { ...record, answers: [...record.answers, answer] };
}
