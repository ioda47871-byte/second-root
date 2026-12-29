/**
 * The production brief (spec.md §0, docs/design/hearing-system.md §4.1): what the producer reads before drawing anything.
 * Pure. Built only for trades whose pack has `brief` (banks/food.ts).
 *
 * It decides no page skeleton. It lists what is missing, what contradicts, the customers' errands in order, what the
 * shop changes, the photos that may be used and what is not made. Free-text answers are quoted verbatim with their own
 * label (`quotes`); every generated item stays 提案 (spec.ts).
 */
import { valueText, type QuestionState } from "./engine";
import { STATUS_LABEL, type BriefDef, type SpecLabel } from "./schema";
import type { GenItem, Spec, UnconfirmedEntry } from "./spec";

export type BriefNeed = { question_id: string; prompt: string; state: "確定" | "提案" | "回答あり・未確認" | "まだ無い"; answer: string | null };
export type BriefErrand = { rank: number; value: string; label: string; done_when: string; needs: BriefNeed[]; answer_label: SpecLabel };
export type Brief = {
  /** 必須 questions without an answer (未回答・未定): production stops on these. */
  missing: UnconfirmedEntry[];
  /** 必須 questions with an answer nobody confirmed yet: read back with the customer. */
  read_back: UnconfirmedEntry[];
  conflicts: GenItem[];
  quotes: { question_id: string; prompt: string; text: string | null; label: SpecLabel }[];
  errands: BriefErrand[];
  changes: GenItem[];
  photo_use: GenItem[];
  not_to_make: GenItem[];
  frame: string[];
};

export function buildBrief(def: BriefDef, states: QuestionState[], spec: Spec, items: Pick<Brief, "conflicts" | "changes" | "photo_use" | "not_to_make">): Brief {
  const by = new Map(states.map((s) => [s.question.id, s]));
  const answered = (s: QuestionState | undefined) => !!s && s.visible && !!s.answer && s.answer.value !== null;
  const labelOf = (s: QuestionState | undefined): SpecLabel => (answered(s) && !s!.revived ? STATUS_LABEL[s!.answer!.status] : "未確認");
  const need = (id: string): BriefNeed | null => {
    const s = by.get(id)!;
    if (!s.visible) return null; // a branch says it does not apply to this shop
    const l = labelOf(s);
    return { question_id: id, prompt: s.question.row ?? s.question.prompt, state: !answered(s) ? "まだ無い" : l === "未確認" ? "回答あり・未確認" : l, answer: answered(s) ? (s.question.kind === "text" ? "§1 の言葉" : valueText(s.question, s.answer!.value)) : null };
  };
  const must = spec.unconfirmed.filter((u) => u.must);
  const isMissing = (u: UnconfirmedEntry) => u.reason === "未回答" || u.reason === "未定";
  const e = by.get(def.errands_q);
  const chosen = answered(e) && Array.isArray(e!.answer!.value) ? e!.answer!.value : [];
  return {
    missing: must.filter(isMissing),
    read_back: must.filter((u) => !isMissing(u)),
    quotes: def.quotes
      .map((id) => by.get(id)!)
      .filter((s) => s.visible)
      .map((s) => ({ question_id: s.question.id, prompt: s.question.prompt, text: answered(s) ? valueText(s.question, s.answer!.value) : null, label: labelOf(s) })),
    errands: chosen.map((value, i) => {
      const d = def.errands.find((x) => x.value === value)!;
      return {
        rank: i + 1,
        value,
        label: e!.question.options!.find((o) => o.value === value)!.label,
        done_when: d.done_when,
        needs: d.needs.map(need).filter((n): n is BriefNeed => n !== null),
        answer_label: labelOf(e),
      };
    }),
    ...items,
    frame: def.frame,
  };
}

const cell = (s: string) => s.replace(/\|/g, "／").replace(/\n/g, " ／ ");
const line = (i: GenItem) => `- 【${i.label}】 ${i.text}${i.basis_unconfirmed ? "（根拠の回答に未確認あり）" : ""}${i.note ? ` — ${i.note}` : ""}`;
const list = (items: GenItem[], none: string) => (items.length ? items.map(line) : [`- ${none}`]);

export function renderBrief(b: Brief): string[] {
  const out: string[] = ["## 0. 制作指示（最初に読む）", ""];
  out.push(
    b.missing.length || b.conflicts.length
      ? `**まだ全部はそろっていない。** 足りない必須 ${b.missing.length} 件（§0.2）・先に決める事 ${b.conflicts.length} 件（§0.1）。関係の無い所（用事の順・この店だけの物の読み込み・写真の仕分け）は先に始めてよい。`
      : `**必須の答えはそろっている。** ${b.read_back.length ? `ただし、お客様との読み合わせ前の答えが ${b.read_back.length} 件ある（§0.2）。` : "作り始めてよい。"}`,
    "",
    "### 0.1 先に決める事（食い違い・決めないと手戻りになる事）",
    "",
    ...list(b.conflicts, "選択の答えどうしの食い違いは見つからなかった（言葉で書かれた答えの食い違いは、人が §0.3 と §1 のメモを読んで確かめる）"),
    "",
    "### 0.2 作り始める前に要る物",
    "",
  );
  if (!b.missing.length) out.push("- 足りない必須は無い");
  for (const u of b.missing) out.push(`- [ ] 【未確認】${u.prompt}（${u.reason}）`);
  if (b.read_back.length) out.push(`- 答えはあるが、読み合わせがまだの必須: ${b.read_back.length} 件（§8 の【必須】で「未確認の回答」の物）。お客様と読み合わせる`);
  out.push("", "### 0.3 この店だけの物・お客様の言葉（そのまま。言い換えない）", "");
  for (const q of b.quotes) {
    out.push(`- 【${q.label}】**${q.prompt}**`);
    out.push(...(q.text === null ? ["  - （まだ聞けていない。制作側で埋めない）"] : q.text.split("\n").map((t) => `  - 「${t}」`)));
  }
  out.push("", "### 0.4 客の用事（多い順）と、機能の決め", "");
  if (!b.errands.length) out.push("- 【未確認】まだ聞けていない。業種の決まり文句で埋めず、お客様に聞く。");
  else {
    out.push("「押す回数・画面数」と「この店での形」は、絵を描く前に制作担当が書き込む（ここでは決めていない）。", "");
    out.push("| 順 | 用事 | 何が分かれば終わりか【提案】 | 要る事実と、今の状態 | 押す回数・画面数 | この店での形 |", "|---|---|---|---|---|---|");
    for (const e of b.errands)
      out.push(`| ${e.rank} | 【${e.answer_label}】${cell(e.label)} | ${cell(e.done_when)} | ${e.needs.map((n) => `${cell(n.prompt)} → ${n.answer === null ? `**${n.state}**` : `${cell(n.answer)}（${n.state}）`}`).join("<br>") || "—"} | 　回・　画面 | 　 |`);
  }
  out.push("", "### 0.5 店が変える物", "", ...list(b.changes, "【未確認】まだ聞けていない"));
  out.push("", "どの物も、0 件・普通の件数・多い件数・長い名前・売り切れ・休み・閉店後・読めない時の姿を、絵と一緒に決める。");
  out.push("", "### 0.6 必要な機能", "", "§4 に一覧。形（置き場・見せ方・動き）は決めていない。");
  out.push("", "### 0.7 使ってよい写真・使わない写真", "", ...list(b.photo_use, "【未確認】まだ聞けていない。許可が分かるまで、お店や SNS の写真を使わない"));
  out.push("", "### 0.8 作らない物", "", ...list(b.not_to_make, "（該当なし）"));
  out.push("", "### 0.9 枠と骨組み", "", ...b.frame.map((f) => `- ${f}`), "");
  return out;
}
