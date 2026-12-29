/**
 * One private page with every case: whose turn it is, what is next, what is late, and the money that is still out.
 *   npx tsx scripts/case-ledger/overview.ts [--root DIR] [--out FILE]
 * Read-only on the ledger. The page holds the shops' names, so it is written inside the private store (mode 600),
 * never inside a git repository.
 */
import { chmodSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { summarizeCase } from "../../lib/case-ledger/aggregate";
import { validateCase } from "../../lib/case-ledger/check";
import { assertRootAllowed, listCaseIds, loadCase, resolveRoot } from "../../lib/case-ledger/store";
import { ASK_AGAIN_DAYS, isEnded, todosOf, type Todo } from "../../lib/case-ledger/todo";

const STAGE: Record<string, string> = { lead: "候補", meeting: "面談", proposal: "見積もり", contracted: "契約", production: "制作", delivered: "引き渡し", invoiced: "請求", paid: "入金済み", closed: "終わり", lost: "見送り", cancelled: "中止" };
const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const yen = (n: number) => `${n.toLocaleString("en-US")}円`;
const md = (d: string) => `${+d.slice(5, 7)}月${+d.slice(8)}日`;
export const tokyoToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

type Item = { id: string; title: string; stage: string; todos: Todo[]; contracted: number | null; received: number; fictional: boolean };

export function overviewHtml(root: string, today: string): { html: string; cases: number; broken: string[] } {
  const items: Item[] = [];
  const broken: string[] = [];
  let ended = 0;
  for (const id of listCaseIds(root)) {
    if (id.includes("-POOL-")) continue;
    try {
      const r = loadCase(root, id);
      if (isEnded(r)) {
        ended++;
        continue;
      }
      const s = summarizeCase(r);
      items.push({ id, title: r.title, stage: r.stage, fictional: r.fictional, todos: todosOf(r, today, validateCase(r, { today }).errors), contracted: s.revenue_jpy.contracted, received: s.revenue_jpy.received });
    } catch {
      broken.push(id);
    }
  }
  const line = (t: Todo) => `<div class="${t.late ? "late" : ""}">${esc(t.text)}<small>${[t.due && `期日 ${md(t.due)}${t.late ? "（過ぎています）" : ""}`, t.days !== null && (t.days === 0 ? "きょうから" : `${t.days}日たつ`), t.late && !t.due && "もう一度聞く"].filter(Boolean).join("　")}</small></div>`;
  // each case is listed once, under the turn of its most pressing item
  const group = (f: (t: Todo) => boolean) => items.filter((i) => i.todos[0] && f(i.todos[0])).sort((a, b) => (b.todos[0].days ?? -1) - (a.todos[0].days ?? -1));
  const card = (i: Item) =>
    `<li><h3>${esc(i.title)}${i.fictional ? "（架空）" : ""}</h3><p class="s">${esc(STAGE[i.stage] ?? i.stage)}　${i.contracted === null ? "契約前" : `契約 ${yen(i.contracted)}・入金 ${yen(i.received)}`}</p>${i.todos[0] ? line(i.todos[0]) : "<div>次の事が、台帳から読み取れません。</div>"}${i.todos.length > 1 ? `<details><summary>ほか ${i.todos.length - 1}件</summary>${i.todos.slice(1).map((t) => `<p class="w">${{ owner: "自分", customer: "お客様", production: "制作" }[t.turn]}</p>${line(t)}`).join("")}</details>` : ""}</li>`;
  const sec = (t: string, xs: Item[], none: string) => `<section><h2>${t}<span>${xs.length}</span></h2>${xs.length ? `<ul>${xs.map(card).join("")}</ul>` : `<p>${none}</p>`}</section>`;
  const rest = items.reduce((s, i) => s + Math.max(0, (i.contracted ?? 0) - i.received), 0);
  const unknown = items.filter((i) => i.todos.length === 0);
  const html = `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>案件の一覧</title><style>*{box-sizing:border-box}body{margin:0 auto;max-width:1180px;padding:20px 16px 70px;font:16px/1.65 system-ui,"Hiragino Sans","Yu Gothic UI",Meiryo,sans-serif;color:#222}h1{font-size:24px;margin:0}h2{font-size:19px;border-top:3px solid #222;padding-top:10px;margin:30px 0 10px}h2 span{margin-left:.6em}ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:12px}li{border:1px solid #999;padding:12px 14px;overflow-wrap:anywhere}h3{font-size:17px;margin:0}.s,.w{margin:0 0 4px;font-size:14px;color:#444}.w{margin-top:8px}small{display:block;font-size:14px;color:#444}.late,.late small{color:#b3170f;font-weight:700}summary{cursor:pointer;min-height:44px;padding:9px 0}.b{border:2px solid #b3170f;padding:10px 14px}</style><h1>案件の一覧</h1><p>${md(today)}の時点。自分用です。お店の名前が入っているので、人に見せたり送ったりしません。</p><p>動いている案件 ${items.length}件　まだ入っていないお金 ${yen(rest)}　終わった案件 ${ended}件</p>${broken.length ? `<p class="b">読めない案件があります：${broken.map(esc).join("、")}。この一覧には入っていません。</p>` : ""}${sec("急ぐ", group((t) => t.late), "ありません。")}${sec("自分がする", group((t) => !t.late && t.turn === "owner"), "ありません。")}${sec("お客様を待っている", group((t) => !t.late && t.turn === "customer"), "ありません。")}${sec("制作を進める", group((t) => !t.late && t.turn === "production"), "ありません。")}${unknown.length ? sec("次の事が分からない", unknown, "") : ""}<p>お返事を${ASK_AGAIN_DAYS}日待った物と、期日を過ぎた物は「急ぐ」に入ります。</p></html>`;
  return { html, cases: items.length, broken };
}

export function writeOverview(root: string, today: string, out = join(root, "案件の一覧.html")) {
  assertRootAllowed(dirname(out));
  const r = overviewHtml(root, today);
  const tmp = `${out}.tmp-${process.pid}`;
  writeFileSync(tmp, r.html, { mode: 0o600, flag: "wx" });
  chmodSync(tmp, 0o600);
  renameSync(tmp, out);
  return { ...r, out };
}

if (process.argv[1]?.endsWith("overview.ts")) {
  const flag = (n: string) => {
    const i = process.argv.indexOf(`--${n}`);
    return i < 0 ? undefined : process.argv[i + 1];
  };
  try {
    const r = writeOverview(resolveRoot(flag("root")), tokyoToday(), flag("out"));
    process.stdout.write(`ok ${r.cases} cases → ${r.out}\n`);
    if (r.broken.length) {
      process.stderr.write(`cannot read: ${r.broken.join(", ")}\n`);
      process.exitCode = 1;
    }
  } catch (e) {
    process.stderr.write(`refused: ${(e as Error).message}\n`);
    process.exitCode = 1;
  }
}
