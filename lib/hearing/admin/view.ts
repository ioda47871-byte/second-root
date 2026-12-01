/**
 * The hearing admin screen's data shaping (docs/design/hearing-admin-ui.md §3). Pure: it takes a bank and a hearing
 * record that are already in memory and returns plain objects for a screen. It never reads or writes a file, and it
 * never decides anything: labels come from the record (確定・提案・未確認) and from the spec generator.
 *
 *   caseListRow     one row of the case list (progress, what to ask next, how many items need the customer)
 *   sessionView     the hearing session: questions by area with their branch condition, answer, label and history,
 *                   for one phase (初回 / 後日の回収); answers hidden by a branch are listed apart
 *   unconfirmedView the unconfirmed list (spec §8), grouped by why it is open, with who can close it
 *   specPreview     the generated spec with its 確定 / 提案 / 未確認 badges and counts
 *   sheetView       the printable meeting sheet (no customer data: the same for every case of the trade)
 *
 * The owner-only parts of a write are taken from the store's own rule (answerOwnerActions), so the screen shows the
 * same confirmation the CLI's terminal gate asks for. Showing it is not performing it: the prototype writes nothing.
 */
import { AREA_LABEL, AREAS, PHASE_LABEL, STATUS_LABEL, type Answer, type Area, type Bank, type HearingRecord, type Phase, type Question, type SpecLabel } from "../schema";
import { describeCondition, sheetNumbers } from "../documents";
import { history, nextQuestions, progress, questionStates, valueText, type Progress } from "../engine";
import { generateSpec, type GenItem, type Spec } from "../spec";
import { answerOwnerActions } from "../store";

export const RECORDER_LABEL: Record<Answer["recorded_by"], string> = { owner: "オーナー", claude: "Claude" };
export const DECIDER_LABEL: Record<"customer" | "owner", string> = { customer: "お客様", owner: "オーナー" };
export const SOURCE_LABEL: Record<Answer["source"], string> = { customer_words: "お客様の言葉", owner_note: "オーナーのメモ", claude_draft: "Claude の下書き" };

/** What a screen shows for a question: the spec label, or 未回答 (asked nothing yet). */
export type ScreenLabel = SpecLabel | "未回答";

/** The question numbers of the printed sheet (one implementation, in documents.ts), so paper and screen agree. */
export { sheetNumbers };

const FICTIONAL_CASE_RE = /^CASEF-\d{6}-\d{3}$/;
/** The prototype runs on fictional records only (fictional === true and a CASEF-YYYYMM-NNN id). Anything else is refused. */
export function assertFictional(record: HearingRecord): void {
  if (record.fictional !== true || typeof record.case_id !== "string" || !FICTIONAL_CASE_RE.test(record.case_id)) throw new Error(`PROTOTYPE_FICTIONAL_ONLY: ${String(record.case_id)}`);
}

// ---------- case list ----------

export type CaseListRow = {
  case_id: string;
  fictional: boolean;
  trade_label: string;
  started_on: string;
  updated_at: string;
  revision: number;
  answers: number;
  edits: number;
  phases: Progress[];
  hearing: Record<SpecLabel, number>;
  /** Visible questions not answered yet. spec §1 counts them inside 未確認; the list shows them apart. */
  unanswered: number;
  to_confirm: number;
  next: { id: string; number: number; phase: Phase; prompt: string } | null;
  inactive: number;
  revived: number;
};

export function caseListRow(bank: Bank, record: HearingRecord, spec: Spec = generateSpec(bank, record, { now: record.updated_at, by: "view" })): CaseListRow {
  const p = progress(bank, record);
  const [n] = nextQuestions(bank, record, { limit: 1 });
  return {
    case_id: record.case_id,
    fictional: record.fictional,
    trade_label: bank.label,
    started_on: record.started_on,
    updated_at: record.updated_at,
    revision: record.revision,
    answers: record.answers.length,
    edits: p.edits,
    phases: p.phases,
    hearing: spec.counts.hearing,
    unanswered: p.phases.reduce((n, ph) => n + ph.unanswered, 0),
    to_confirm: spec.counts.to_confirm,
    next: n ? { id: n.id, number: sheetNumbers(bank, n.phase).get(n.id)!, phase: n.phase, prompt: n.prompt } : null,
    inactive: p.inactive.length,
    revived: p.revived.length,
  };
}

// ---------- hearing session ----------

export type HistoryEntry = {
  seq: number;
  recorded_at: string;
  recorded_by: string;
  label: SpecLabel;
  value: string;
  source: string;
  decided: string | null;
  replaces: number | null;
  reason: string | null;
};

/**
 * Who may do what with this question now (the same rules as the engine and the store; the screen only explains them).
 *   answer_by_claude / edit_by_claude: Claude may record the customer's words (unconfirmed) — never 確定, never over a 確定
 *   owner_retype_on_edit: editing needs the owner's explicit confirmation with the case id retyped (customer_approval)
 */
export type QuestionPermissions = {
  answer_by_claude: boolean;
  edit_by_claude: boolean;
  owner_retype_on_edit: boolean;
  owner_retype_on_confirm: boolean;
  reserved: boolean;
};

export type SessionQuestion = {
  id: string;
  number: number;
  phase: Phase;
  area: Area;
  kind: Question["kind"];
  prompt: string;
  help: string | null;
  condition: string | null;
  options: { value: string; label: string; chosen: boolean }[];
  answer: string | null;
  label: ScreenLabel;
  source: string | null;
  decided: string | null;
  note: string | null;
  revisions: number;
  history: HistoryEntry[];
  revived: boolean;
  permissions: QuestionPermissions;
};

export type SessionView = {
  case_id: string;
  phase: Phase;
  phase_label: string;
  areas: { area: Area; label: string; questions: SessionQuestion[] }[];
  /** Answered, then hidden by a branch: kept in the record, not used by the spec. Shown apart, read-only. */
  /** `retired`: the question itself was retired (not asked any more), as opposed to hidden by a branch. */
  inactive: { id: string; prompt: string; answer: string; phase: Phase; retired: boolean }[];
  counts: Record<ScreenLabel, number>;
};

const decidedText = (a: Answer) => (a.decided_by && a.decided_on ? `${DECIDER_LABEL[a.decided_by]} ${a.decided_on}` : null);

function historyOf(q: Question, record: HearingRecord): HistoryEntry[] {
  return history(record, q.id).map((a) => ({
    seq: a.seq,
    recorded_at: a.recorded_at,
    recorded_by: RECORDER_LABEL[a.recorded_by],
    label: STATUS_LABEL[a.status],
    value: valueText(q, a.value),
    source: SOURCE_LABEL[a.source],
    decided: decidedText(a),
    replaces: a.replaces,
    reason: a.reason,
  }));
}

export function sessionView(bank: Bank, record: HearingRecord, phase: Phase): SessionView {
  // the same numbers as the printed sheet of this phase; a condition on the other phase's question names its prompt
  const num = sheetNumbers(bank, phase);
  const states = questionStates(bank, record);
  const counts: Record<ScreenLabel, number> = { 確定: 0, 提案: 0, 未確認: 0, 未回答: 0 };
  const shown: SessionQuestion[] = [];
  for (const s of states) {
    const q = s.question;
    if (q.phase !== phase || !s.visible) continue;
    const a = s.answer;
    const label: ScreenLabel = !a ? "未回答" : a.value === null || s.revived ? "未確認" : STATUS_LABEL[a.status];
    counts[label]++;
    const chosen = new Set(a?.value === null || !a ? [] : Array.isArray(a.value) ? a.value : [a.value]);
    const reserved = q.reserved === true;
    const editActions = a ? answerOwnerActions(record, { question_id: q.id, value: a.value }, "edit") : [];
    const confirmActions = answerOwnerActions(record, { question_id: q.id, value: a?.value ?? null, status: "confirmed", decided_by: "customer" }, a ? "edit" : "answer");
    shown.push({
      id: q.id,
      number: num.get(q.id)!,
      phase: q.phase,
      area: q.area,
      kind: q.kind,
      prompt: q.prompt,
      help: q.help ?? null,
      condition: q.when ? describeCondition(q.when, bank, num) : null,
      options: (q.options ?? []).map((o) => ({ value: o.value, label: o.label, chosen: chosen.has(o.value) })),
      answer: a ? valueText(q, a.value) : null,
      label,
      source: a ? SOURCE_LABEL[a.source] : null,
      decided: a ? decidedText(a) : null,
      note: a?.note ?? null,
      revisions: a ? history(record, q.id).length : 0,
      history: a ? historyOf(q, record) : [],
      revived: s.revived,
      permissions: {
        answer_by_claude: !a,
        edit_by_claude: !!a && a.status !== "confirmed",
        owner_retype_on_edit: editActions.length > 0,
        owner_retype_on_confirm: confirmActions.length > 0,
        reserved,
      },
    });
  }
  shown.sort((x, y) => x.number - y.number);
  return {
    case_id: record.case_id,
    phase,
    phase_label: PHASE_LABEL[phase],
    areas: AREAS.map((area) => ({ area, label: AREA_LABEL[area], questions: shown.filter((q) => q.area === area) })).filter((g) => g.questions.length),
    inactive: states.filter((s) => s.inactive).map((s) => ({ id: s.question.id, prompt: s.question.prompt, answer: valueText(s.question, s.answer!.value), phase: s.question.phase, retired: s.question.retired === true })),
    counts,
  };
}

// ---------- unconfirmed list ----------

export type UnconfirmedGroup = {
  reason: Spec["unconfirmed"][number]["reason"];
  /** Who closes an item of this kind (the screen's explanation; the rules live in the engine and the store). */
  who_closes: string;
  items: { id: string; number: number; phase: Phase; area_label: string; prompt: string; ask: string | null }[];
};

const WHO_CLOSES: Record<UnconfirmedGroup["reason"], string> = {
  未回答: "お客様に聞く（Claude も、お客様の言葉を未確認として書き写せる）",
  未定: "お客様が決めたら記録する。確定にするのはオーナー（お客様の決定は案件IDの打ち直し）",
  未確認の回答: "読み合わせでお客様に確かめ、オーナーが確定にする（案件IDの打ち直し）",
  分岐で戻った回答: "もう一度聞いて直す（edit、理由が必須）。元の回答が確定なら、直すのはオーナーだけで案件IDの打ち直しが要る",
};

export function unconfirmedView(bank: Bank, spec: Spec): UnconfirmedGroup[] {
  const num = new Map([...sheetNumbers(bank, "first_meeting"), ...sheetNumbers(bank, "later_collection")]);
  const reasons: UnconfirmedGroup["reason"][] = ["未確認の回答", "分岐で戻った回答", "未定", "未回答"];
  return reasons
    .map((reason) => ({
      reason,
      who_closes: WHO_CLOSES[reason],
      items: spec.unconfirmed
        .filter((u) => u.reason === reason)
        .map((u) => ({ id: u.question_id, number: num.get(u.question_id) ?? 0, phase: u.phase, area_label: AREA_LABEL[u.area], prompt: u.prompt, ask: u.ask })),
    }))
    .filter((g) => g.items.length);
}

// ---------- spec preview ----------

export type PreviewItem = { text: string; label: SpecLabel; caveat: boolean; note: string | null };
export type SpecPreview = {
  case_id: string;
  counts: Spec["counts"];
  boundaries: Spec["boundaries"];
  results: { phase_label: string; rows: { number: number; area_label: string; prompt: string; answer: string; label: SpecLabel; decided: string | null; revived: boolean; revisions: number }[] }[];
  sitemap: { title: string; role: string; depth: number; label: SpecLabel }[];
  pages: { title: string; role: string; label: SpecLabel; sections: PreviewItem[] }[];
  lists: { title: string; items: PreviewItem[] }[];
  profile: { key: string; value: string; label: SpecLabel }[];
};

const preview = (i: GenItem): PreviewItem => ({ text: i.text, label: i.label, caveat: i.basis_unconfirmed, note: i.note ?? null });

export function specPreview(bank: Bank, spec: Spec): SpecPreview {
  const num = new Map([...sheetNumbers(bank, "first_meeting"), ...sheetNumbers(bank, "later_collection")]);
  return {
    case_id: spec.case_id,
    counts: spec.counts,
    boundaries: spec.boundaries,
    results: (["first_meeting", "later_collection"] as const)
      .map((phase) => ({
        phase_label: PHASE_LABEL[phase],
        rows: spec.hearing_results
          .filter((r) => r.phase === phase)
          .map((r) => ({
            number: num.get(r.question_id) ?? 0,
            area_label: AREA_LABEL[r.area],
            prompt: r.prompt,
            answer: r.answer ?? "—",
            label: r.label,
            decided: r.decided_by && r.decided_on ? `${DECIDER_LABEL[r.decided_by as "customer" | "owner"]} ${r.decided_on}` : null,
            revived: r.revived,
            revisions: r.revisions,
          })),
      }))
      .filter((g) => g.rows.length),
    sitemap: spec.sitemap.map((s) => ({ title: s.title, role: s.role, depth: s.depth, label: s.label })),
    pages: spec.pages.map((p) => ({ title: p.title, role: p.role, label: p.label, sections: p.sections.map(preview) })),
    lists: [
      { title: "必要な機能", items: spec.features.map(preview) },
      { title: "CMS で管理する項目", items: spec.cms.map(preview) },
      { title: "必要な写真", items: spec.photos.map(preview) },
      { title: "必要な資料", items: spec.materials.map(preview) },
      { title: "制作タスク", items: spec.tasks.map(preview) },
    ],
    profile: spec.profile_mapping.candidates.map((c) => ({ key: c.key, value: c.value, label: c.label })),
  };
}

// ---------- printable meeting sheet ----------

export type SheetView = {
  trade_label: string;
  phase: Phase;
  phase_label: string;
  areas: { label: string; questions: { number: number; id: string; prompt: string; help: string | null; kind: Question["kind"]; condition: string | null; reserved: boolean; options: string[] }[] }[];
};

export function sheetView(bank: Bank, phase: Phase): SheetView {
  const num = sheetNumbers(bank, phase);
  const qs = bank.questions.filter((q) => num.has(q.id));
  return {
    trade_label: bank.label,
    phase,
    phase_label: PHASE_LABEL[phase],
    areas: AREAS.map((area) => ({
      label: AREA_LABEL[area],
      questions: qs
        .filter((q) => q.area === area)
        .map((q) => ({
          number: num.get(q.id)!,
          id: q.id,
          prompt: q.prompt,
          help: q.help ?? null,
          kind: q.kind,
          condition: q.when ? describeCondition(q.when, bank, num) : null,
          reserved: q.reserved === true,
          options: (q.options ?? []).map((o) => o.label),
        })),
    })).filter((g) => g.questions.length),
  };
}
