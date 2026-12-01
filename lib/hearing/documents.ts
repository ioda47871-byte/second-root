/**
 * Documents for people (docs/design/hearing-system.md §5): the material-request message to the customer and the
 * printable question sheet for the meeting. Pure.
 */
import { PHASE_LABEL, AREA_LABEL, AREAS, type Bank, type Condition, type Phase, type Question } from "./schema";
import type { Spec } from "./spec";
import { forbiddenWording } from "./wording";

/** The request message's wording guard (lib/hearing/wording.ts: amounts, price incentives, promises, deadlines). */
export function requestMessageProblems(text: string): string[] {
  return forbiddenWording(text);
}

/**
 * The polite Japanese material-request message. Placeholders {お客様名} / {担当者名} are left for the owner (the
 * generator writes no names). Lists only what is still needed: generated photo / material items with customer-facing
 * wording, and later-collection questions that are unanswered or 未定.
 */
export function buildRequestMessage(spec: Spec): string {
  const later = spec.unconfirmed.filter((u) => u.phase === "later_collection" && (u.reason === "未回答" || u.reason === "未定") && u.ask);
  const materials = [...spec.materials.filter((m) => m.ask).map((m) => m.ask!), ...later.filter((u) => u.area === "materials").map((u) => u.ask!)];
  const photos = spec.photos.filter((m) => m.ask).map((m) => m.ask!);
  const facts = later.filter((u) => u.area !== "materials").map((u) => u.ask!);
  const block = (title: string, lines: string[]) => (lines.length ? [`■ ${title}`, ...lines.map((l) => `・${l}`), ""] : []);
  const lines = [
    "{お客様名} 様",
    "",
    "いつもお世話になっております。Second Root の{担当者名}です。",
    "先日はお時間をいただき、ありがとうございました。",
    "ホームページの制作の準備として、次のものをお送りいただけますと助かります。",
    "お手元にあるものだけで構いません。ご無理のない範囲でお願いいたします。",
    "",
    ...block("ご用意いただきたい資料", materials),
    ...block("ご用意いただきたい写真", photos),
    ...block("お教えいただきたいこと", facts),
  ];
  if (photos.length) lines.push("写真に人やほかの方のお車が写っている場合は、掲載してよいかを先にご確認いただけますと幸いです。", "");
  lines.push(
    "まだ決まっていないことや、お分かりにならないことは、そのままお知らせください。こちらで「未確認」として控え、改めてご相談させてください。",
    "お送りいただく方法は、ご都合のよい方法をお知らせください。",
    "",
    "どうぞよろしくお願いいたします。",
    "",
    "Second Root {担当者名}",
  );
  return lines.join("\n") + "\n";
}

// ---------- the printable question sheet ----------

export function describeCondition(c: Condition, bank: Bank, num: Map<string, number>): string {
  if ("all" in c) return c.all.map((x) => describeCondition(x, bank, num)).join(" かつ ");
  if ("any" in c) return c.any.map((x) => describeCondition(x, bank, num)).join(" または ");
  if ("not" in c) return `「${describeCondition(c.not, bank, num)}」でない`;
  const q = bank.questions.find((x) => x.id === c.q);
  const ref = num.has(c.q) ? `Q${num.get(c.q)}` : (q?.prompt ?? c.q);
  const label = (v: string) => q?.options?.find((o) => o.value === v)?.label ?? v;
  if (c.answered !== undefined) return `${ref} に${c.answered ? "答えがある" : "答えがない"}`;
  if (c.is) return `${ref} が「${label(c.is)}」`;
  if (c.in) return `${ref} が「${c.in.map(label).join("」「")}」のどれか`;
  if (c.has) return `${ref} で「${label(c.has)}」に印`;
  if (c.has_any) return `${ref} で「${c.has_any.map(label).join("」「")}」のどれかに印`;
  return ref;
}

/**
 * The sheet's question numbers for a phase, in the printed order (grouped by area, bank order within an area; retired
 * questions left out). The one implementation of the numbering: the admin screen uses it too, so paper and screen agree.
 */
export function sheetNumbers(bank: Bank, phase: Phase): Map<string, number> {
  const inPhase = bank.questions.filter((q) => q.phase === phase && !q.retired);
  const ordered = AREAS.flatMap((a) => inPhase.filter((q) => q.area === a));
  return new Map(ordered.map((q, i) => [q.id, i + 1]));
}

/**
 * The question sheet as Markdown, for printing and writing on in the meeting. Branches are shown as "（Qn が…のとき）".
 * No customer data: the sheet is the same for every case of the trade.
 */
export function renderQuestionSheet(bank: Bank, phase: Phase = "first_meeting"): string {
  const num = sheetNumbers(bank, phase);
  const qs = bank.questions.filter((q) => num.has(q.id)).sort((a, b) => num.get(a.id)! - num.get(b.id)!);
  const out: string[] = [];
  out.push(`# ${PHASE_LABEL[phase]}ヒアリングの質問シート — ${bank.label}`);
  out.push("");
  out.push("- 案件ID: ________________　日付: ____年__月__日　聞いた人: ________　同席: ________");
  if (phase === "first_meeting") {
    out.push("- 初回は軽く: 目的・情報構造・掲載方針・更新範囲だけを聞く。数値・一覧・写真は後日の回収に回す。");
  } else {
    out.push("- 後日の回収: 店の事実と素材。お店の資料のとおりに受け取り、制作側で補わない。");
  }
  out.push("- 価格の金額・制作の料金・契約の条件はこのシートで扱わない（オーナーが別に）。");
  out.push("- その場で決まらないものは「未定」に印。お客様が決めたものは「決定」に印（後で CLI に `--status confirmed --decided-by customer` で入れる）。");
  out.push("- （Qn が…のとき）と書いた質問は、その条件のときだけ聞く。");
  out.push("");
  for (const area of AREAS) {
    const inArea = qs.filter((q) => q.area === area);
    if (!inArea.length) continue;
    out.push(`## ${AREA_LABEL[area]}`);
    out.push("");
    for (const q of inArea) out.push(...renderSheetQuestion(q, bank, num), "");
  }
  out.push("## メモ（ほかに聞いたこと・お客様の言葉）");
  out.push("");
  out.push("&nbsp;", "", "&nbsp;", "", "&nbsp;");
  out.push("");
  return out.join("\n");
}

function renderSheetQuestion(q: Question, bank: Bank, num: Map<string, number>): string[] {
  const lines: string[] = [];
  const cond = q.when ? `（${describeCondition(q.when, bank, num)}のとき）` : "";
  lines.push(`### Q${num.get(q.id)}. ${q.prompt}${cond}`);
  lines.push("");
  lines.push(`\`${q.id}\`${q.kind === "multi" ? "　いくつでも" : q.kind === "single" ? "　1 つ" : "　自由に"}${q.reserved ? "　※お客様の言葉で記録（制作側が提案しない）" : ""}`);
  if (q.help) lines.push("", `> ${q.help}`);
  lines.push("");
  if (q.options) for (const o of q.options) lines.push(`- [ ] ${o.label}`);
  else lines.push("- 回答: ______________________________________________");
  lines.push("- 状態: ［ ］未定　［ ］決定（お客様が決めた）");
  lines.push("- メモ: ______________________________________________");
  return lines;
}
