/**
 * The hearing admin PROTOTYPE as static HTML (docs/design/hearing-admin-ui.md §6). Pure: view objects in, strings out.
 *
 *   - Fictional records only (assertFictional). The pages carry a banner saying so.
 *   - No script, no network: every page has a CSP meta of default-src 'none' (inline styles only) and form-action
 *     'none'. The phase toggle and the tabs are plain HTML/CSS (radio inputs and anchors).
 *   - Every write control is DISABLED. The owner confirmation (retype the case id) is drawn as it would look, with a
 *     disabled input, to review the flow — it confirms nothing and saves nothing.
 *   - Every value is escaped (answers are the customer's words).
 */
import { PHASE_LABEL, type Bank, type HearingRecord, type Phase } from "../schema";
import { generateSpec } from "../spec";
import {
  assertFictional,
  caseListRow,
  sessionView,
  sheetView,
  specPreview,
  unconfirmedView,
  type CaseListRow,
  type ScreenLabel,
  type SessionQuestion,
  type SessionView,
  type SheetView,
  type SpecPreview,
  type UnconfirmedGroup,
} from "./view";

export const esc = (s: unknown): string =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export const PROTOTYPE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none'";
const BADGE_CLASS: Record<ScreenLabel, string> = { 確定: "b-confirmed", 提案: "b-proposal", 未確認: "b-open", 未回答: "b-none" };
const badge = (l: ScreenLabel) => `<span class="badge ${BADGE_CLASS[l]}">${esc(l)}</span>`;
const short = (p: Phase) => (p === "first_meeting" ? "初回" : "後日");
export const casePageName = (id: string) => `case-${id}.html`;
export const sheetPageName = (p: Phase) => `sheet-${p}.html`;

const CSS = `
:root{--ink:#1f1d1a;--muted:#6b655e;--bg:#f5f3ef;--card:#fff;--line:#e4ded5;--accent:#2f5d50;--danger:#a33a2a;--warn:#8a5a00;--prop:#2c4a7a}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,"Hiragino Sans","Yu Gothic UI","Noto Sans JP",sans-serif;line-height:1.6;font-size:15px}
a{color:var(--accent)}
.proto{background:#fff4d6;border-bottom:1px solid #e8d49a;color:#5a4300;font-size:13px;padding:8px 16px}
.proto .short{display:none}
header.top{position:sticky;top:0;z-index:5;background:var(--card);border-bottom:1px solid var(--line);padding:10px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
header.top .brand{font-weight:600}
header.top nav{display:flex;gap:4px;flex-wrap:wrap;margin-left:auto}
header.top nav a{padding:8px 10px;border-radius:8px;text-decoration:none;color:var(--muted);font-size:14px}
header.top nav a:hover{background:var(--bg)}
main{max-width:1080px;margin:0 auto;padding:16px}
h1{font-size:1.3rem;margin:8px 0 4px}
h2{font-size:1.1rem;margin:28px 0 8px;padding-top:8px}
h3{font-size:1rem;margin:16px 0 6px;color:var(--muted)}
.muted{color:var(--muted)}
.small{font-size:13px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin:10px 0}
.badge{display:inline-block;font-size:12px;font-weight:600;line-height:1;padding:5px 8px;border-radius:999px;white-space:nowrap;vertical-align:middle}
.b-confirmed{background:var(--accent);color:#fff}
.b-proposal{background:#fff;color:var(--prop);border:1px solid var(--prop)}
.b-open{background:#fff;color:var(--warn);border:1px solid var(--warn)}
.b-none{background:#fff;color:var(--muted);border:1px dashed var(--muted)}
.chip{display:inline-block;font-size:12px;padding:3px 8px;border-radius:6px;background:var(--bg);color:var(--muted);margin:2px 4px 2px 0}
.chip.on{background:#e3eee9;color:var(--accent);font-weight:600}
.counts{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}
.counts span{display:inline-flex;gap:6px;align-items:center;font-size:13px}
table.list{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
table.list th,table.list td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);vertical-align:top;font-size:14px}
table.list th{background:#faf8f4;font-weight:600;color:var(--muted);font-size:13px}
.q{display:grid;grid-template-columns:auto 1fr;gap:4px 12px}
.q .num{font-weight:700;color:var(--muted);min-width:2.6em}
.q .title{font-weight:600}
.q .meta{grid-column:2;font-size:13px;color:var(--muted)}
.q .answer{grid-column:2;margin-top:4px}
.q .answer .text{font-size:15px}
.cond{display:inline-block;font-size:12px;color:var(--prop);background:#eef2f8;border-radius:6px;padding:2px 8px;margin:2px 0}
details{margin-top:6px}
details summary{cursor:pointer;font-size:13px;color:var(--accent)}
ol.hist{margin:6px 0 0;padding-left:20px;font-size:13px}
ol.hist li{margin:4px 0}
.actions{grid-column:2;display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
button,input,textarea,select{font:inherit}
button[disabled]{min-height:40px;padding:6px 14px;border-radius:8px;border:1px solid var(--line);background:#f0ede7;color:#9a948c;cursor:not-allowed}
.why{font-size:12px;color:var(--muted)}
.gate{border:1px solid var(--danger);border-radius:10px;padding:10px 12px;margin-top:8px;background:#fdf6f4}
.gate strong{color:var(--danger)}
.gate input{width:100%;max-width:260px;min-height:40px;padding:6px 10px;border:1px solid var(--line);border-radius:8px;background:#f7f5f1}
.edit textarea{width:100%;min-height:60px;border:1px solid var(--line);border-radius:8px;padding:6px 10px;background:#f7f5f1}
.req{color:var(--danger);font-size:12px;font-weight:600}
.phase-toggle{display:inline-flex;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--card);margin:8px 0}
.phase-toggle input{position:absolute;opacity:0;pointer-events:none}
.phase-toggle label{padding:10px 16px;cursor:pointer;font-size:14px;min-height:44px;display:flex;align-items:center}
#ph-first:checked ~ .phase-toggle label[for=ph-first],#ph-later:checked ~ .phase-toggle label[for=ph-later]{background:var(--accent);color:#fff}
.phase-later{display:none}
.phase-later:has(:target){display:block}
#ph-later:checked ~ .phase-first{display:none}
#ph-later:checked ~ .phase-later{display:block}
.radio-src{position:absolute;opacity:0;pointer-events:none}
.tree{list-style:none;padding:0;margin:0}
.tree li{padding:4px 0}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.inactive{opacity:.75}
.boundary{border-left:4px solid var(--danger);background:var(--card);padding:10px 14px;margin:10px 0;font-size:14px}
@media (max-width:720px){
  body{font-size:16px}
  .proto{padding:4px 12px}
  .proto .long{display:none}
  .proto .short{display:inline}
  main{padding:12px}
  header.top nav{margin-left:0;width:100%;overflow-x:auto;flex-wrap:nowrap}
  header.top nav a{white-space:nowrap}
  .grid2{grid-template-columns:1fr}
  table.list.cases thead{display:none}
  table.list.cases tr{display:block;border-bottom:1px solid var(--line);padding:8px 0}
  table.list.cases td{display:block;border:0;padding:4px 12px}
  .q{grid-template-columns:1fr}
  .q .meta,.q .answer,.actions{grid-column:1}
}
@media print{
  .proto,header.top,.actions,.noprint{display:none !important}
  body{background:#fff;font-size:11pt}
  main{max-width:none;padding:0}
  .card{border:1px solid #999;break-inside:avoid;border-radius:4px}
  .sheet .box{border-bottom:1px solid #999;height:1.6em}
}
.sheet .opt{display:inline-block;margin:2px 14px 2px 0}
.sheet .opt::before{content:"";display:inline-block;width:12px;height:12px;border:1.5px solid var(--ink);margin-right:6px;vertical-align:-1px}
.sheet .box{border-bottom:1px solid var(--line);height:1.8em;margin:4px 0}
`;

function page(title: string, nav: [string, string][], body: string): string {
  return [
    "<!doctype html>",
    '<html lang="ja"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta http-equiv="Content-Security-Policy" content="${PROTOTYPE_CSP}">`,
    '<meta name="robots" content="noindex, nofollow">',
    '<meta name="referrer" content="no-referrer">',
    `<title>${esc(title)}</title>`,
    `<style>${CSS}</style></head><body>`,
    '<div class="proto" role="note"><span class="long">試作: 架空のデータだけで作った静的な画面です。読み取り専用で、書き込みの操作はすべて無効です（何も保存されません）。</span><span class="short">試作: 架空のデータ・読み取り専用</span></div>',
    `<header class="top"><span class="brand">ヒアリング管理（試作）</span><nav aria-label="画面">${nav.map(([href, label]) => `<a href="${esc(href)}">${esc(label)}</a>`).join("")}</nav></header>`,
    `<main>${body}</main>`,
    "</body></html>",
    "",
  ].join("\n");
}

const disabledButton = (label: string, why: string) => `<button type="button" disabled>${esc(label)}</button><span class="why">${esc(why)}</span>`;

// ---------- case list ----------

export function renderCaseList(rows: CaseListRow[], phases: Phase[] = ["first_meeting", "later_collection"]): string {
  const body = [
    "<h1>案件一覧</h1>",
    '<p class="muted small">案件台帳の案件ごとのヒアリングの進み具合。数は §1 のヒアリングの結果（見えている質問だけ）。</p>',
    '<table class="list cases"><thead><tr><th>案件</th><th>進み具合</th><th>確定・提案・未確認</th><th>次に聞くこと</th><th>更新</th></tr></thead><tbody>',
    ...rows.map((r) => {
      const prog = r.phases.map((p) => `${esc(PHASE_LABEL[p.phase])} ${p.answered}/${p.visible}`).join("<br>");
      const next = r.next ? `<span class="chip">${esc(short(r.next.phase))} Q${r.next.number}</span> ${esc(r.next.prompt)}` : '<span class="muted">（なし）</span>';
      const flags = [r.inactive ? `分岐で対象外 ${r.inactive}` : "", r.revived ? `分岐で戻った ${r.revived}` : "", r.edits ? `修正 ${r.edits}` : ""].filter(Boolean).join("・");
      return `<tr><td><a href="${esc(casePageName(r.case_id))}"><strong>${esc(r.case_id)}</strong></a>${r.fictional ? ' <span class="chip">架空</span>' : ""}<br><span class="muted small">${esc(r.trade_label)}・開始 ${esc(r.started_on)}</span></td><td>${prog}${flags ? `<br><span class="muted small">${esc(flags)}</span>` : ""}</td><td><div class="counts"><span>${badge("確定")}${r.hearing.確定}</span><span>${badge("提案")}${r.hearing.提案}</span><span>${badge("未確認")}${r.hearing.未確認 - r.unanswered}</span><span>${badge("未回答")}${r.unanswered}</span></div><span class="small">お客様に確認が要る: <strong>${r.to_confirm}</strong> 件</span></td><td>${next}</td><td class="small">${esc(r.updated_at.slice(0, 16).replace("T", " "))}<br><span class="muted">版 ${r.revision}・回答 ${r.answers}</span></td></tr>`;
    }),
    "</tbody></table>",
    "<h2>質問シート（印刷用・お客様のデータなし）</h2>",
    `<p>${phases.map((p) => `<a href="${esc(sheetPageName(p))}">${esc(PHASE_LABEL[p])}の質問シート</a>`).join("　")}</p>`,
    '<div class="card small noprint"><strong>新しい案件のヒアリングを始める</strong><br>' + disabledButton("ヒアリングを始める", "試作では無効。案件は案件台帳（CLI）で先に作る。") + "</div>",
  ].join("\n");
  return page("案件一覧 — ヒアリング管理（試作）", [["index.html", "案件一覧"], ...phases.map((p): [string, string] => [sheetPageName(p), `${PHASE_LABEL[p]}シート`])], body);
}

// ---------- hearing session ----------

function renderQuestion(caseId: string, q: SessionQuestion): string {
  const opts = q.options.length ? `<div>${q.options.map((o) => `<span class="chip${o.chosen ? " on" : ""}">${o.chosen ? "✓ " : ""}${esc(o.label)}</span>`).join("")}</div>` : "";
  const meta = [q.kind === "multi" ? "いくつでも" : q.kind === "single" ? "1 つ" : "自由に", q.permissions.reserved ? "お客様の言葉で記録（AI は提案しない）" : "", q.id].filter(Boolean).map(esc).join("・");
  const answer = q.answer === null ? '<span class="muted">まだ聞いていない</span>' : `<span class="text">${esc(q.answer)}</span>`;
  const who = [q.source, q.decided ? `決めた人 ${q.decided}` : "", q.revisions > 1 ? `${q.revisions - 1} 回修正` : ""].filter(Boolean).map(esc).join("・");
  const hist = q.history.length
    ? `<details><summary>履歴（${q.history.length} 件）</summary><ol class="hist">${q.history
        .map((h) => `<li>seq ${h.seq}・${esc(h.recorded_at.slice(0, 16).replace("T", " "))}・${esc(h.recorded_by)}・${badge(h.label)} ${esc(h.value)}${h.decided ? `（${esc(h.decided)}）` : ""}${h.replaces ? `<br><span class="small">seq ${h.replaces} を直した。理由: ${esc(h.reason)}</span>` : ""}</li>`)
        .join("")}</ol></details>`
    : "";
  const p = q.permissions;
  const actions: string[] = [];
  if (q.answer === null) {
    actions.push(disabledButton("回答を記録", p.answer_by_claude ? "Claude もお客様の言葉を未確認として記録できる（試作では無効）" : "試作では無効"));
  } else {
    actions.push(disabledButton("直す", p.edit_by_claude ? "理由が必須。Claude も直せる（未確認として）" : "確定の回答はオーナーだけが直す（案件IDの打ち直し）"));
  }
  const edit =
    q.answer === null
      ? ""
      : `<details class="noprint"><summary>直す（試作の表示だけ）</summary><div class="edit"><label class="small">直す理由 <span class="req">必須</span><textarea disabled placeholder="例: フォームでも受けたいと言われた"></textarea></label>${
          p.owner_retype_on_edit ? gateBox(caseId, q.id, "確定の回答を直す（customer_approval）") : '<p class="small muted">この直しはオーナーの打ち直しが要らない（普通の回答）。オーナーが書くときも、本物の確認は CLI の端末で行う。</p>'
        }</div></details>`;
  const confirm =
    q.answer !== null && q.label !== "確定" && !p.reserved
      ? `<details class="noprint"><summary>お客様の決定として確定にする（試作の表示だけ）</summary>${gateBox(caseId, q.id, "お客様が決めた確定（customer_approval）")}</details>`
      : q.answer !== null && q.label !== "確定" && p.reserved
        ? `<details class="noprint"><summary>お客様の決定として確定にする（試作の表示だけ）</summary><p class="small muted">お客様の希望の質問。お客様の言葉のまま確定にする（AI は提案しない）。</p>${gateBox(caseId, q.id, "お客様が決めた確定（customer_approval）")}</details>`
        : "";
  return `<article class="card q${q.revived ? " revived" : ""}" id="${esc(q.id)}"><div class="num">Q${q.number}</div><div><span class="title">${esc(q.prompt)}</span> ${badge(q.label)}${q.revived ? ' <span class="chip">分岐で戻った回答・再確認が要る</span>' : ""}</div>${
    q.condition ? `<div class="meta"><span class="cond">${esc(q.condition)}のとき</span></div>` : ""
  }<div class="meta">${meta}${q.help ? `<br>※ ${esc(q.help)}` : ""}</div><div class="answer">${opts}<div>${answer}</div>${who ? `<div class="small muted">${who}</div>` : ""}${q.note ? `<div class="small">メモ: ${esc(q.note)}</div>` : ""}${hist}</div><div class="actions">${actions.join("")}</div><div class="answer">${edit}${confirm}</div></article>`;
}

/** The owner confirmation as it would look (doc §4): the case id retyped. Drawn disabled: it confirms nothing. */
export function gateBox(caseId: string, ref: string, what: string): string {
  return `<div class="gate" role="group" aria-label="オーナーの確認"><strong>オーナーの確認</strong>（試作の表示。実際の確認はオーナーの端末で行う）<br><span class="small">対象: hearing:${esc(ref)} — ${esc(what)}</span><br><label class="small">確認のため案件ID（${esc(caseId)}）を打ち直す<br><input type="text" disabled placeholder="CASE-YYYYMM-NNN" aria-label="案件IDの打ち直し"></label><br>${disabledButton("確認して保存", "試作では無効。Claude のセッションはオーナーになれない")}</div>`;
}

function renderSession(v: SessionView): string {
  return v.areas
    .map((g) => `<h3>${esc(g.label)}</h3>${g.questions.map((q) => renderQuestion(v.case_id, q)).join("\n")}`)
    .join("\n");
}

function countsLine(c: Record<ScreenLabel, number>): string {
  return `<div class="counts">${(["確定", "提案", "未確認", "未回答"] as ScreenLabel[]).map((l) => `<span>${badge(l)}${c[l]}</span>`).join("")}</div>`;
}

function renderUnconfirmed(groups: UnconfirmedGroup[]): string {
  if (!groups.length) return '<p class="muted">（未確認の事項はない）</p>';
  return groups
    .map(
      (g) =>
        `<h3>${esc(g.reason)}（${g.items.length} 件）</h3><p class="small muted">閉じ方: ${esc(g.who_closes)}</p><table class="list"><tbody>${g.items
          .map((i) => `<tr><td style="width:5.5em">${badge("未確認")}</td><td><span class="chip">${esc(short(i.phase))} Q${i.number}</span> <a href="#${esc(i.id)}">${esc(i.prompt)}${i.phase === "later_collection" ? "（後日の回収）" : ""}</a><br><span class="small muted">${esc(i.area_label)}${i.ask ? `・依頼文の言い方: ${esc(i.ask)}` : ""}</span></td></tr>`)
          .join("")}</tbody></table>`,
    )
    .join("\n");
}

function renderSpecPreview(s: SpecPreview): string {
  const item = (i: SpecPreview["lists"][number]["items"][number]) => `<li>${badge(i.label)} ${esc(i.text)}${i.caveat ? ' <span class="small muted">（根拠の回答に未確認あり）</span>' : ""}${i.note ? `<span class="small muted"> — ${esc(i.note)}</span>` : ""}</li>`;
  const g = s.counts.generated;
  return [
    `<div class="boundary"><strong>AI が決めないもの</strong>: ${esc(s.boundaries.ai_never_decides.join("、"))}。生成した項目はすべて【提案】。この仕様は承認でも約束でもない。<br>${esc(s.boundaries.identity_lock)}</div>`,
    `<p><strong>お客様に確認が要る項目: ${s.counts.to_confirm} 件</strong>　<span class="small muted">ヒアリングの結果 確定 ${s.counts.hearing.確定}・提案 ${s.counts.hearing.提案}・未確認 ${s.counts.hearing.未確認}／生成した提案 サイトマップ ${g.sitemap}・頁の節 ${g.page_sections}・機能 ${g.features}・CMS ${g.cms}・写真 ${g.photos}・資料 ${g.materials}・タスク ${g.tasks}</span></p>`,
    "<h3>1. ヒアリングの結果</h3>",
    ...s.results.map(
      (r) =>
        `<table class="list"><thead><tr><th style="width:5.5em">印</th><th>${esc(r.phase_label)}の質問</th><th>回答</th><th>決めた人・日</th></tr></thead><tbody>${r.rows
          .map((x) => `<tr><td>${badge(x.label)}</td><td><span class="muted small">Q${x.number}・${esc(x.area_label)}</span><br>${esc(x.prompt)}</td><td>${esc(x.answer)}${x.revisions > 1 ? `<span class="small muted">（${x.revisions - 1} 回修正）</span>` : ""}${x.revived ? '<br><span class="small">分岐で戻った回答。再確認が要る</span>' : ""}</td><td class="small">${esc(x.decided ?? "")}</td></tr>`)
          .join("")}</tbody></table>`,
    ),
    '<div class="grid2"><div>',
    "<h3>2. サイトマップの案</h3>",
    `<ul class="tree">${s.sitemap.map((n) => `<li style="padding-left:${n.depth * 18}px">${badge(n.label)} ${esc(n.title)} <span class="small muted">— ${esc(n.role)}</span></li>`).join("")}</ul>`,
    "</div><div>",
    "<h3>11. trade profile への対応（次の段・未実装）</h3>",
    `<ul class="tree">${s.profile.map((c) => `<li>${badge(c.label)} <code>${esc(c.key)}</code>: ${esc(c.value)}</li>`).join("")}</ul>`,
    "</div></div>",
    "<h3>3. 必要な頁</h3>",
    ...s.pages.map((p) => `<details class="card"><summary>${badge(p.label)} <strong>${esc(p.title)}</strong> <span class="small muted">— ${esc(p.role)}（節 ${p.sections.length}）</span></summary><ul>${p.sections.map(item).join("")}</ul></details>`),
    ...s.lists.map((l) => `<h3>${esc(l.title)}</h3><ul>${l.items.length ? l.items.map(item).join("") : '<li class="muted">（該当なし）</li>'}</ul>`),
  ].join("\n");
}

export function renderCasePage(bank: Bank, record: HearingRecord, now: string): string {
  assertFictional(record);
  const spec = generateSpec(bank, record, { now, by: "prototype" });
  const first = sessionView(bank, record, "first_meeting");
  const later = sessionView(bank, record, "later_collection");
  const row = caseListRow(bank, record, spec);
  const inactive = first.inactive.length
    ? `<h3>分岐で対象外・退役した質問の回答（記録に残す・仕様には使わない）</h3>${first.inactive.map((i) => `<div class="card inactive small"><span class="chip">${esc(short(i.phase))}</span> <span class="chip">${i.retired ? "退役した質問" : "分岐で対象外"}</span> ${esc(i.prompt)} → ${esc(i.answer)}</div>`).join("")}`
    : "";
  const body = [
    `<h1>${esc(record.case_id)} <span class="chip">架空</span></h1>`,
    `<p class="muted small">${esc(bank.label)}・開始 ${esc(record.started_on)}（${esc(record.started_by === "owner" ? "オーナー" : "Claude")}）・版 ${record.revision}・回答 ${record.answers.length}（修正 ${row.edits}）・お客様に確認が要る ${row.to_confirm} 件</p>`,
    '<details class="card small"><summary><strong>保存のしかた</strong></summary>1 問ずつ保存（途中で止めても続きから）。直すときは理由が必須で、前の回答は履歴に残る。確定にする・確定を直すのはオーナーだけで、案件IDの打ち直しが要る。'
      + `<br>${disabledButton("続きから聞く（次の質問へ）", "試作では無効")}</details>`,
    '<h2 id="session">ヒアリング</h2>',
    '<input type="radio" name="phase" id="ph-first" class="radio-src" checked><input type="radio" name="phase" id="ph-later" class="radio-src">',
    '<div class="phase-toggle" role="group" aria-label="初回と後日の回収"><label for="ph-first">初回の商談</label><label for="ph-later">後日の回収</label></div>',
    `<section class="phase-first" aria-label="初回">${countsLine(first.counts)}${renderSession(first)}</section>`,
    `<section class="phase-later" aria-label="後日の回収">${countsLine(later.counts)}${renderSession(later)}</section>`,
    inactive,
    '<h2 id="unconfirmed">未確認の一覧</h2>',
    renderUnconfirmed(unconfirmedView(bank, spec)),
    '<h2 id="spec">仕様のプレビュー</h2>',
    renderSpecPreview(specPreview(bank, spec)),
  ].join("\n");
  return page(`${record.case_id} — ヒアリング管理（試作）`, [["index.html", "案件一覧"], ["#session", "ヒアリング"], ["#unconfirmed", "未確認"], ["#spec", "仕様"], [sheetPageName("first_meeting"), "シート"]], body);
}

// ---------- printable sheet ----------

export function renderSheet(v: SheetView): string {
  const body = [
    `<div class="sheet"><h1>${esc(v.phase_label)}ヒアリングの質問シート — ${esc(v.trade_label)}</h1>`,
    '<p class="small">案件ID: ________________　日付: ____年__月__日　聞いた人: ________　同席: ________</p>',
    `<ul class="small">${
      v.phase === "first_meeting"
        ? "<li>初回は軽く: 目的・情報構造・掲載方針・更新範囲だけを聞く。数値・一覧・写真は後日の回収に回す。</li>"
        : "<li>後日の回収: 店の事実と素材。お店の資料のとおりに受け取り、制作側で補わない。</li>"
    }<li>価格の金額・制作の料金・契約の条件はこのシートで扱わない（オーナーが別に）。</li><li>その場で決まらないものは「未定」、お客様が決めたものは「決定」に印。</li><li>（Qn が…のとき）と書いた質問は、その条件のときだけ聞く。</li></ul>`,
    '<p class="noprint small muted">印刷すると、案内の帯と画面の操作は出ない。お客様のデータは入らない（業種で同じ紙）。</p>',
    ...v.areas.map(
      (g) =>
        `<h2>${esc(g.label)}</h2>${g.questions
          .map(
            (q) =>
              `<div class="card"><strong>Q${q.number}. ${esc(q.prompt)}</strong>${q.condition ? ` <span class="cond">（${esc(q.condition)}のとき）</span>` : ""}<div class="small muted">${esc(q.kind === "multi" ? "いくつでも" : q.kind === "single" ? "1 つ" : "自由に")}${q.reserved ? "・お客様の言葉で記録（制作側が提案しない）" : ""}${q.help ? `・${esc(q.help)}` : ""}</div><div>${
                q.options.length ? q.options.map((o) => `<span class="opt">${esc(o)}</span>`).join("") : '<div class="box"></div>'
              }</div><div class="small"><span class="opt">未定</span><span class="opt">決定（お客様が決めた）</span></div><div class="small">メモ:</div><div class="box"></div></div>`,
          )
          .join("")}`,
    ),
    "<h2>メモ（ほかに聞いたこと・お客様の言葉）</h2>",
    '<div class="box"></div><div class="box"></div><div class="box"></div></div>',
  ].join("\n");
  return page(`${v.phase_label}の質問シート — ${v.trade_label}`, [["index.html", "案件一覧"]], body);
}

// ---------- the whole prototype ----------

/** All pages of the prototype: file name → HTML. Fictional records only. */
export function renderPrototype(cases: { bank: Bank; record: HearingRecord }[], now: string): Map<string, string> {
  for (const c of cases) assertFictional(c.record);
  const out = new Map<string, string>();
  out.set("index.html", renderCaseList(cases.map((c) => caseListRow(c.bank, c.record))));
  for (const c of cases) out.set(casePageName(c.record.case_id), renderCasePage(c.bank, c.record, now));
  const banks = [...new Map(cases.map((c) => [c.bank.trade, c.bank])).values()];
  for (const phase of ["first_meeting", "later_collection"] as const) {
    if (banks[0]) out.set(sheetPageName(phase), renderSheet(sheetView(banks[0], phase)));
  }
  return out;
}
