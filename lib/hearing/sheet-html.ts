/**
 * The question sheet a shop owner can write on: one HTML file, A4, no JS, no external file (docs/design/hearing-system.md
 * §5.1). Pure. Same questions as the bank; the order is 必須 of the meeting → 必須 before production → 後でよい. The last
 * page is for the producer only (question ids to record with, what to be careful about) and is not given to the shop.
 */
import { describeCondition } from "./documents";
import { HearingError } from "./engine";
import { type Bank, type Question } from "./schema";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A guess to keep the meeting short, not a measurement: writing 75 s, ticking 25 s, one row of a table 10 s. */
const SECONDS = { text: 75, choice: 25, row: 10 };

export type SheetPart = { key: "meeting" | "before" | "later"; title: string; lead: string; questions: Question[] };

export function sheetParts(bank: Bank): SheetPart[] {
  const qs = bank.questions.filter((q) => !q.retired);
  // the trade's own questions open the meeting (errands and the shop's own words come before the site's settings)
  const own = (q: Question) => (q.id.startsWith("common.") ? 1 : 0);
  const areaRank = (q: Question) => ["purpose", "structure", "publishing", "update", "facts", "materials"].indexOf(q.area);
  // who updates decides whether the later update questions apply, and the hours come first of the facts
  const first = (q: Question) => (q.id === "common.updater" || q.id === "common.hours" ? -1 : own(q));
  const sorted = [...qs].sort((a, b) => areaRank(a) - areaRank(b) || first(a) - first(b));
  return [
    { key: "meeting", title: "きょう、うかがうこと", lead: "お話ししながら一緒に書きます。決まっていないことは「まだ」に印を付けてください。", questions: sorted.filter((q) => q.phase === "first_meeting" && q.must) },
    { key: "before", title: "作りはじめる前に、いただきたいもの", lead: "今ある表や紙の写真でもだいじょうぶです。分からないところは空けておいてください。", questions: sorted.filter((q) => q.phase === "later_collection" && q.must) },
    { key: "later", title: "あとで、よいもの", lead: "思い出したときに書いてください。空いたままでも、作りはじめられます。", questions: sorted.filter((q) => !q.must) },
  ];
}

/** The estimated minutes of the meeting part, with every conditional question asked (the longest case). */
export function estimateMeetingMinutes(bank: Bank): number {
  const s = sheetParts(bank)[0].questions.reduce((n, q) => n + (q.group ? SECONDS.row : q.kind === "text" ? SECONDS.text : SECONDS.choice), 0);
  return Math.ceil(s / 60);
}

type Block = { questions: Question[] };
function blocksOf(qs: Question[]): Block[] {
  const out: Block[] = [];
  for (const q of qs) {
    const last = out[out.length - 1];
    if (q.group && last?.questions[0].group === q.group) last.questions.push(q);
    else out.push({ questions: [q] });
  }
  return out;
}

const CSS = `
@page{size:A4;margin:10mm 12mm 10mm}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#fff;color:#111;font:10.5pt/1.45 "Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","Noto Sans JP","Noto Sans CJK JP","IPAGothic",sans-serif;line-break:strict;overflow-wrap:anywhere}
main{max-width:184mm;margin:0 auto}
h1{font-size:18pt;line-height:1.3;margin:0 0 2mm}
h2{font-size:14pt;line-height:1.35;margin:0;padding-top:2mm;border-top:1.2mm solid #111;break-after:avoid}
.lead{margin:1mm 0 3mm;break-after:avoid}
.who{display:flex;flex-wrap:wrap;gap:2mm 6mm;margin:0 0 3mm}
.who span{flex:1 1 40mm;border-bottom:.3mm solid #111;min-height:9mm;display:flex;align-items:flex-end}
.q{break-inside:avoid;padding:1.7mm 0 2mm;border-top:.2mm solid #777}
.lead + .q{border-top:0}
.p{display:flex;gap:2mm;font-weight:700;margin:0 0 .9mm}
.p b{flex:0 0 7.5mm;text-align:right}
.w{font-weight:400;font-size:9.5pt;display:block}
.o{list-style:none;margin:0;padding:0 0 0 9.5mm;display:flex;flex-wrap:wrap;gap:.8mm 5.5mm}
.o li{display:flex;gap:1.6mm;align-items:flex-start;max-width:100%}
.b{flex:0 0 auto;width:4.4mm;height:4.4mm;border:.35mm solid #111;margin-top:.7mm;display:inline-block}
.n .b{width:7.5mm;height:7.5mm;margin-top:-.6mm}
.n li{flex:1 1 74mm}
.n{gap:2.4mm 6mm}
.l{margin-left:9.5mm}
.l i{display:block;height:8mm;border-bottom:.25mm solid #666}
.p>span:nth-child(2){flex:1}
.m{flex:0 0 auto;display:flex;gap:1.2mm;align-items:center;font-size:9pt;font-weight:400;align-self:flex-start;padding-top:.4mm}
.m .b{width:3.6mm;height:3.6mm;margin:0}
.m .b + span{margin-right:1.2mm}
table{border-collapse:collapse;width:100%}
.t{margin:0 0 0 9.5mm;width:calc(100% - 9.5mm)}
th,td{border:.25mm solid #555;padding:1mm 1.6mm;text-align:center;font-size:10pt;line-height:1.35;font-weight:400}
th[scope=row]{text-align:left}
th[scope=col]{white-space:nowrap}
.t .b{margin:0;vertical-align:middle}
.t .s{border-left:.7mm solid #111}
.part + .part{margin-top:6mm}
.free i{display:block;height:9mm;border-bottom:.25mm solid #666}
.staff{break-before:page}
.staff p,.staff li{font-size:9.5pt;margin:0 0 1mm}
.staff ul{padding-left:5mm;margin:0 0 3mm}
.staff .k{columns:2;column-gap:7mm;list-style:none;padding:0;margin:0}
.staff .k li{font-size:8pt;line-height:1.35;break-inside:avoid;padding:.5mm 0;border-bottom:.15mm solid #999;margin:0}
.k code{font-size:8pt}
@media screen{body{padding:16px}.staff{margin-top:40px}}
@media screen and (max-width:560px){h1{font-size:15pt}.l,.o,.t{margin-left:0;padding-left:0}.t{width:100%}th,td{padding:4px 2px;font-size:12px}th[scope=col]{white-space:normal}.p b{flex-basis:auto}}
`;

const offered = (q: Question) => q.options!.filter((o) => !o.retired);
const BOX = `<span class="b"></span>`;
const MARKS = `<span class="m">${BOX}<span>決まり</span>${BOX}<span>まだ</span></span>`;

export function renderSheetHtml(bank: Bank): string {
  const parts = sheetParts(bank);
  // the shop's sheet is built from the 必須 marks; a trade without them (automotive) has only the Markdown sheet
  if (!parts[0].questions.length)
    throw new HearingError("SHEET_HTML_UNSUPPORTED", [{ code: "SHEET_HTML_UNSUPPORTED", path: bank.trade, message: `「${bank.label}」は、お店に書いてもらう紙（--format html）に未対応。必須の質問が決まっていないため。--format を付けずに出す質問シートを使う` }]);
  const num = new Map<string, number>();
  let n = 0;
  for (const p of parts) for (const b of blocksOf(p.questions)) {
    n++;
    for (const q of b.questions) num.set(q.id, n);
  }
  const when = (q: Question) => (q.when ? (q.when_text ?? `${describeCondition(q.when, bank, num)}のとき`) : "");
  const block = (b: Block): string => {
    const q = b.questions[0];
    const no = num.get(q.id);
    if (q.group) {
      const head = [...offered(q).map((o) => `<th scope="col">${esc(o.label)}</th>`), `<th scope="col" class="s">決まり</th>`, `<th scope="col">まだ</th>`].join("");
      const rows = b.questions.map((r) => `<tr><th scope="row">${esc(r.row!)}</th>${offered(r).map(() => `<td>${BOX}</td>`).join("")}<td class="s">${BOX}</td><td>${BOX}</td></tr>`).join("");
      return `<section class="q"><p class="p"><b>${no}</b><span>次のものは、どのくらい変わりますか（それぞれ1つ）</span></p><table class="t"><tr><td></td>${head}</tr>${rows}</table></section>`;
    }
    const text = q.plain ?? q.prompt;
    const many = q.kind === "multi" && !q.ranked && !text.includes("いくつでも") ? "（いくつでも）" : "";
    const w = when(q);
    const body =
      q.kind === "text"
        ? `<div class="l">${"<i></i>".repeat(q.lines ?? 2)}</div>`
        : `<ul class="o${q.ranked ? " n" : ""}">${offered(q).map((o) => `<li>${BOX}<span>${esc(o.label)}</span></li>`).join("")}</ul>`;
    return `<section class="q"><p class="p"><b>${no}</b><span>${w ? `<span class="w">【${esc(w)}】</span>` : ""}${esc(text)}${many}</span>${MARKS}</p>${body}</section>`;
  };
  const minutes = estimateMeetingMinutes(bank);
  const key = parts
    .flatMap((p) => p.questions)
    .map((q) => `<li>${num.get(q.id)}. <code>${esc(q.id)}</code>${q.row ? `（${esc(q.row)}）` : ""}${q.help ? ` — ${esc(q.help)}` : ""}</li>`);
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>ホームページのための質問シート（${esc(bank.label)}）</title>
<style>${CSS}</style>
</head>
<body>
<main>
<h1>ホームページのための質問シート</h1>
<p class="lead">${esc(bank.label)}の方へ。きょううかがうのは1〜${num.get(parts[0].questions[parts[0].questions.length - 1].id)}番で、${minutes <= 20 ? "15〜20分くらい" : `${minutes}分くらい`}の見込みです。答えにくいことは、とばしてかまいません。</p>
<div class="who"><span>お店の名前</span><span>お話しした方</span><span>日付　　　　年　　月　　日</span></div>
${parts.map((p) => `<div class="part"><h2>${p.title}</h2><p class="lead">${p.lead}</p>${blocksOf(p.questions).map(block).join("\n")}</div>`).join("\n")}
<section class="q free"><p class="p"><span>ほかに、話しておきたいこと</span></p>${"<i></i>".repeat(3)}</section>
<section class="staff">
<h2>記録する人の控え（お店には渡さない）</h2>
<ul>
<li>料金・日程・契約の話は、このシートで決めない。聞かれたら控えて、オーナーが別に答える。「できます」「ずっとお金はかかりません」と言わない。</li>
<li>「決まり」はお客様が決めた物だけ。迷っていたら「まだ」。空いている所を、あとで想像で埋めない。</li>
<li>記録は案件IDで。紙にお店の名前があるので、写真に撮って公開の場所に置かない。</li>
<li>入力: <code>npx tsx scripts/hearing/cli.ts answer --case 案件ID --q 記録の名前 --value 答え --by owner</code>（決まった物は <code>--status confirmed --decided-by customer --decided-on 日付</code>、まだの物は <code>--value 未定</code>）</li>
</ul>
<p>番号と、記録の名前（<code>--q</code> に入れる）</p>
<ul class="k">${key.join("")}</ul>
</section>
</main>
</body>
</html>
`;
}
