/**
 * The production spec generated from the hearing answers (docs/design/hearing-system.md §4). Pure.
 *
 * Labels:
 *   確定  — only in the hearing results, and only for an answer the customer or the owner decided (status confirmed,
 *           recorded by the owner). Nothing the generator produces is ever 確定.
 *   提案  — every generated item (sitemap, pages, features, CMS items, photos, materials, tasks), and answers the owner
 *           recorded as a producer proposal.
 *   未確認 — unanswered questions, 未定 answers and answers recorded as unconfirmed.
 *
 * Identity Lock: the generator writes no shop fact. Generated text is the bank's generic text plus the LABELS of the
 * options the customer chose; free-text answers appear only, verbatim, in the hearing results. Price amounts, contract
 * terms and the customer's wishes are never generated.
 */
import { effectiveValues, evaluate, questionById, questionStates, valueText } from "./engine";
import {
  AREAS,
  AREA_LABEL,
  PHASES,
  PHASE_LABEL,
  RULE_SECTIONS,
  SPEC_SCHEMA,
  STATUS_LABEL,
  type AnswerValue,
  type Area,
  type Bank,
  type Condition,
  type HearingRecord,
  type Phase,
  type RuleSection,
  type SpecLabel,
} from "./schema";

export type HearingResult = {
  question_id: string;
  phase: Phase;
  area: Area;
  prompt: string;
  answer: string | null;
  label: SpecLabel;
  source: string | null;
  decided_by: string | null;
  decided_on: string | null;
  note: string | null;
  revisions: number;
};

export type GenItem = {
  key: string;
  text: string;
  label: "提案";
  /** The questions the item rests on. */
  basis: string[];
  /** At least one basis answer is not confirmed (or missing): confirm before relying on the item. */
  basis_unconfirmed: boolean;
  note?: string;
  ask?: string;
};

export type SitemapEntry = { id: string; parent: string | null; title: string; role: string; label: "提案"; basis: string[]; depth: number };
export type PageEntry = { id: string; title: string; role: string; label: "提案"; sections: GenItem[] };
export type UnconfirmedEntry = { question_id: string; phase: Phase; prompt: string; reason: "未回答" | "未定" | "未確認の回答"; label: "未確認"; ask: string | null };

export type Spec = {
  schema: typeof SPEC_SCHEMA;
  case_id: string;
  fictional: boolean;
  trade: string;
  trade_label: string;
  bank_versions: Record<string, string>;
  hearing_revision: number;
  generated_at: string;
  generated_by: string;
  boundaries: { generated_items_are_proposals: true; ai_never_decides: string[]; identity_lock: string };
  counts: Record<SpecLabel, number>;
  hearing_results: HearingResult[];
  inactive_answers: string[];
  sitemap: SitemapEntry[];
  pages: PageEntry[];
  features: GenItem[];
  cms: GenItem[];
  photos: GenItem[];
  materials: GenItem[];
  unconfirmed: UnconfirmedEntry[];
  tasks: GenItem[];
};

export const AI_NEVER_DECIDES = ["価格（制作の料金・お店の価格の数値）", "契約の条件（範囲・日程・支払い）", "お客様の希望（目的・対象・時期）"];

function refs(c: Condition | undefined): string[] {
  if (!c) return [];
  if ("all" in c) return c.all.flatMap(refs);
  if ("any" in c) return c.any.flatMap(refs);
  if ("not" in c) return refs(c.not);
  return [c.q];
}

export function generateSpec(bank: Bank, record: HearingRecord, opts: { now: string; by: string }): Spec {
  // reading order: phase, then area (SR-SALES-002 order), then bank order (Array.prototype.sort is stable)
  const order = (q: { phase: Phase; area: Area }) => PHASES.indexOf(q.phase) * 100 + AREAS.indexOf(q.area);
  const states = questionStates(bank, record).sort((a, b) => order(a.question) - order(b.question));
  const values = effectiveValues(bank, record);
  const stateOf = new Map(states.map((s) => [s.question.id, s]));
  const confirmed = (qid: string) => {
    const s = stateOf.get(qid);
    return !!s && s.visible && s.answer?.status === "confirmed" && s.answer.value !== null;
  };
  const render = (text: string) =>
    text.replace(/\{labels:([a-z0-9_.]+)\}/g, (_, qid: string) => {
      const s = stateOf.get(qid);
      if (!s || !s.visible) return "（対象外）";
      if (!s.answer || s.answer.value === null) return "（未確認）";
      return valueText(s.question, s.answer.value);
    });
  const templateRefs = (text: string) => [...text.matchAll(/\{labels:([a-z0-9_.]+)\}/g)].map((m) => m[1]);
  const item = (key: string, text: string, basisIn: string[], extra: { note?: string; ask?: string } = {}): GenItem => {
    const basis = [...new Set([...basisIn, ...templateRefs(text)])];
    return { key, text: render(text), label: "提案", basis, basis_unconfirmed: basis.some((q) => !confirmed(q)), ...(extra.note ? { note: extra.note } : {}), ...(extra.ask ? { ask: extra.ask } : {}) };
  };

  // hearing results
  const hearing_results: HearingResult[] = states
    .filter((s) => s.visible)
    .map((s) => ({
      question_id: s.question.id,
      phase: s.question.phase,
      area: s.question.area,
      prompt: s.question.prompt,
      answer: s.answer ? (s.answer.value === null ? null : valueText(s.question, s.answer.value)) : null,
      label: s.answer && s.answer.value !== null ? STATUS_LABEL[s.answer.status] : "未確認",
      source: s.answer?.source ?? null,
      decided_by: s.answer?.decided_by ?? null,
      decided_on: s.answer?.decided_on ?? null,
      note: s.answer?.note ?? null,
      revisions: record.answers.filter((a) => a.question_id === s.question.id).length,
    }));

  // rules
  const fired = bank.rules.filter((r) => evaluate(r.when, values));
  const bySection = Object.fromEntries(RULE_SECTIONS.map((s) => [s, [] as { item: GenItem; page?: string; only?: string[] }[]])) as Record<RuleSection, { item: GenItem; page?: string; only?: string[] }[]>;
  for (const r of fired) {
    for (const s of RULE_SECTIONS) {
      for (const t of r.add[s] ?? []) bySection[s].push({ item: item(t.key, t.text, refs(r.when), { note: t.note, ask: t.ask }), page: t.page, only: t.only });
    }
  }

  // sitemap
  const sitemap: SitemapEntry[] = [];
  const pages: PageEntry[] = [];
  const visibleNodes = new Map<string, number>(); // base node id -> depth
  for (const n of bank.sitemap) {
    const parentDepth = n.parent === null ? -1 : visibleNodes.get(n.parent);
    if (parentDepth === undefined || !evaluate(n.when, values)) continue;
    const depth = parentDepth + 1;
    const basis = [...refs(n.when), ...(n.each ? [n.each] : [])];
    const expansions: { id: string; title: string; value?: string }[] = [];
    if (n.each) {
      const q = questionById(bank, n.each)!;
      const v: AnswerValue = values.get(n.each) ?? null;
      const chosen = v === null ? [] : Array.isArray(v) ? v : [v];
      for (const value of chosen.filter((x) => !(n.each_except ?? []).includes(x))) {
        expansions.push({ id: `${n.id}:${value}`, title: n.title.replace("{label}", valueText(q, value)), value });
      }
      if (!expansions.length) continue;
    } else expansions.push({ id: n.id, title: n.title });
    visibleNodes.set(n.id, depth);
    for (const e of expansions) {
      sitemap.push({ id: e.id, parent: n.parent, title: e.title, role: n.role, label: "提案", basis, depth });
      const sections = [
        ...n.sections.map((text, i) => item(`${n.id}_s${i + 1}`, text, basis)),
        ...bySection.page_sections.filter((x) => x.page === n.id && (!x.only || (e.value !== undefined && x.only.includes(e.value)))).map((x) => x.item),
      ];
      pages.push({ id: e.id, title: e.title, role: n.role, label: "提案", sections });
    }
  }

  // unconfirmed
  const unconfirmed: UnconfirmedEntry[] = states
    .filter((s) => s.visible && (!s.answer || s.answer.value === null || s.answer.status === "unconfirmed"))
    .map((s) => ({
      question_id: s.question.id,
      phase: s.question.phase,
      prompt: s.question.prompt,
      reason: !s.answer ? "未回答" : s.answer.value === null ? "未定" : "未確認の回答",
      label: "未確認",
      ask: s.question.ask ?? null,
    }));

  const tasks = bySection.tasks.map((x) => x.item);
  if (unconfirmed.length) tasks.unshift(item("resolve_unconfirmed", `未確認の事項（${unconfirmed.length} 件）をお客様に確認する`, []));

  const spec: Spec = {
    schema: SPEC_SCHEMA,
    case_id: record.case_id,
    fictional: record.fictional,
    trade: bank.trade,
    trade_label: bank.label,
    bank_versions: bank.versions,
    hearing_revision: record.revision,
    generated_at: opts.now,
    generated_by: opts.by,
    boundaries: {
      generated_items_are_proposals: true,
      ai_never_decides: AI_NEVER_DECIDES,
      identity_lock: "店の事実はお客様の回答とお店の資料からだけ。生成した文は事実を作らない。分からない事実は未確認のまま。",
    },
    counts: { 確定: 0, 提案: 0, 未確認: 0 },
    hearing_results,
    inactive_answers: states.filter((s) => s.inactive).map((s) => s.question.id),
    sitemap,
    pages,
    features: bySection.features.map((x) => x.item),
    cms: bySection.cms.map((x) => x.item),
    photos: bySection.photos.map((x) => x.item),
    materials: bySection.materials.map((x) => x.item),
    unconfirmed,
    tasks,
  };
  spec.counts = countLabels(spec);
  return spec;
}

export function countLabels(spec: Spec): Record<SpecLabel, number> {
  const c: Record<SpecLabel, number> = { 確定: 0, 提案: 0, 未確認: 0 };
  const all: { label: SpecLabel }[] = [
    ...spec.hearing_results,
    ...spec.sitemap,
    ...spec.pages.flatMap((p) => p.sections),
    ...spec.features,
    ...spec.cms,
    ...spec.photos,
    ...spec.materials,
    ...spec.unconfirmed,
    ...spec.tasks,
  ];
  for (const x of all) c[x.label]++;
  return c;
}

// ---------- Markdown ----------

const tag = (l: SpecLabel) => `【${l}】`;
const caveat = (i: GenItem) => (i.basis_unconfirmed ? "（根拠の回答に未確認あり）" : "");
const genList = (items: GenItem[]) => (items.length ? items.map((i) => `- ${tag(i.label)} ${i.text}${caveat(i)}${i.note ? ` — ${i.note}` : ""}`).join("\n") : "- （該当なし）");
const cell = (s: string) => s.replace(/\|/g, "／").replace(/\n/g, " ");

export function renderSpecMarkdown(spec: Spec, requestMessage: string): string {
  const out: string[] = [];
  out.push(`# 制作仕様（${spec.trade_label}）— ${spec.case_id}${spec.fictional ? "（架空の案件）" : ""}`);
  out.push("");
  out.push(`- 生成: ${spec.generated_at}（${spec.generated_by}）／ヒアリングの版: ${spec.hearing_revision}／質問の版: ${Object.entries(spec.bank_versions).map(([k, v]) => `${k} ${v}`).join("、")}`);
  out.push(`- 印: 【確定】お客様またはオーナーが決めた／【提案】制作側の提案（生成した項目はすべてこれ）／【未確認】まだ分からない`);
  out.push(`- 件数: 確定 ${spec.counts.確定}・提案 ${spec.counts.提案}・未確認 ${spec.counts.未確認}`);
  out.push(`- AI が決めないもの: ${spec.boundaries.ai_never_decides.join("、")}。この仕様は承認でも約束でもない。`);
  out.push(`- ${spec.boundaries.identity_lock}`);
  out.push("");
  out.push("## 1. ヒアリングの結果");
  out.push("");
  for (const phase of ["first_meeting", "later_collection"] as const) {
    const rows = spec.hearing_results.filter((r) => r.phase === phase);
    if (!rows.length) continue;
    out.push(`### ${PHASE_LABEL[phase]}`);
    out.push("");
    out.push("| 印 | 区分 | 質問 | 回答 | 決めた人・日 | メモ |");
    out.push("|---|---|---|---|---|---|");
    for (const r of rows) {
      const who = r.decided_by ? `${r.decided_by === "customer" ? "お客様" : "オーナー"} ${r.decided_on}` : "";
      out.push(`| ${tag(r.label)} | ${AREA_LABEL[r.area]} | ${cell(r.prompt)} | ${cell(r.answer ?? "—")}${r.revisions > 1 ? `（${r.revisions - 1} 回修正）` : ""} | ${who} | ${cell(r.note ?? "")} |`);
    }
    out.push("");
  }
  if (spec.inactive_answers.length) {
    out.push(`- 分岐で対象外になった回答（記録には残す・仕様には使わない）: ${spec.inactive_answers.join("、")}`);
    out.push("");
  }
  out.push("## 2. サイトマップの案");
  out.push("");
  for (const s of spec.sitemap) out.push(`${"  ".repeat(s.depth)}- ${tag(s.label)} ${s.title} — ${s.role}`);
  out.push("");
  out.push("## 3. 必要な頁");
  out.push("");
  for (const p of spec.pages) {
    out.push(`### ${tag(p.label)} ${p.title}`);
    out.push("");
    out.push(`役割: ${p.role}`);
    out.push("");
    out.push(genList(p.sections));
    out.push("");
  }
  const sections: [string, GenItem[]][] = [
    ["4. 必要な機能", spec.features],
    ["5. CMS で管理する項目", spec.cms],
    ["6. 必要な写真", spec.photos],
    ["7. 必要な資料", spec.materials],
  ];
  for (const [h, items] of sections) {
    out.push(`## ${h}`);
    out.push("");
    out.push(genList(items));
    out.push("");
  }
  out.push("## 8. 未確認の事項");
  out.push("");
  if (!spec.unconfirmed.length) out.push("- （なし）");
  for (const u of spec.unconfirmed) out.push(`- ${tag(u.label)} [${PHASE_LABEL[u.phase]}] ${u.prompt}（${u.reason}）`);
  out.push("");
  out.push("## 9. 素材の依頼文（お客様あて・下書き）");
  out.push("");
  out.push("送る前にオーナーが読み、宛名と署名を入れる。価格・日程・約束は書かない。");
  out.push("");
  out.push("```text");
  out.push(requestMessage.trimEnd());
  out.push("```");
  out.push("");
  out.push("## 10. 制作タスク");
  out.push("");
  out.push(genList(spec.tasks));
  out.push("");
  return out.join("\n");
}
