/**
 * The generated workbook of the sales research record (the case ledger's model, case-ledger-spec.md §5): JSON is
 * canonical; the workbook is a view and an input channel for NEW rows only. A row without an id is new; a row with an
 * id must equal the JSON; rows are never removed from the workbook. Re-importing the same workbook adds each new row
 * once (rows added from a workbook token are matched by content). Computed sheets (評価, 集計) are not imported.
 *
 * Convenience: in a new row, `candidate_id` may be the candidate's pseudonym (also one added in the same import);
 * it is replaced by the candidate's id.
 */
import { randomBytes } from "node:crypto";
import type { Actor } from "../case-ledger/actor";
import { header, keyFromHeader } from "../case-ledger/columns";
import type { Cell, SheetIn, SheetOut } from "../case-ledger/xlsx";
import { applyArm, applyResearchActor } from "./actor";
import { R_SHEET_NAMES, rColumnsOf, rRowFrom } from "./columns";
import { RESEARCH_SCHEMA, R_TABLES, R_TABLE_NAMES, type ResearchRecord, type RRow, type RTable } from "./schema";
import type { summarizeResearch } from "./summary";

export const R_WORKBOOK_FORMAT = "sr_sales_research_xlsx_v1";
const HELP_SHEET = "説明";
const SUMMARY_SHEET = "集計(自動)";
const META = "_meta";
const INPUT_ROWS = 200;

const HELP: string[][] = [
  ["Second Root 営業研究の記録 (sr_sales_research_v1) — 非公開"],
  ["正本はこのブックではなく、非公開の置き場の sales-research.json です。このブックは JSON から作り直される「見る用」と「新しい行を足す用」です。"],
  ["新しい行: 各シートの一番下の空いた行に入力し、行IDは空のままにします。取り込み (from-xlsx) で行IDが付きます。新しい候補の根拠・時間などは、候補IDの代わりに公開用の仮名を書いても構いません。"],
  ["行IDのある行は書き換えない・消さないでください。直すときは新しい行で置き換えるか、オーナーの判断の行を足します。"],
  ["事実と仮説を分けます: 根拠シートには公開頁で確かめた事実 (出所 public_source、URL と確認日) と、紹介者の話・オーナーの直接確認 (採点しない) だけ。仮説は仮説シートへ。"],
  ["収入・売上・利益・支払い能力・IT の得意不得意・意欲・忙しさは、推測でも書けません (取り込みで拒否されます)。断られた理由は、店側が言った言葉だけを reason_kind=shop_words で記録します。"],
  ["接触の結果・DNC 照合・案件の紐づけ・判断 (群の変更・除外) はオーナーだけが入力します。最初の送信の前に、管理画面の営業不要 (DNC)・除外リスト・既存の候補を手で照合した行 (DNC照合) が要ります。"],
  ["比較の群 (comparison_arm) は自動で決まります (候補IDと研究の salt から)。変えるときはオーナーの判断の行 (arm_override) で理由を残します。"],
  ["営業の時間は誰の時間 (owner_bound / ai_processing) と作業 (research・fact_check・comparison_material・message = 準備、demo = デモ制作、follow_up・meeting_prep・meeting = 接触) で 1 行。案件に紐づけた後の時間は案件台帳に入れます。"],
  ["このブックは何も送信しません。記録だけです。取り込みの前に Excel でこのブックを閉じてください。"],
];

const rowNum = (id: unknown) => Number(String(id).slice(2)) || 0;
const maxRowNum = (rows: RRow[]) => rows.reduce((m, x) => Math.max(m, rowNum(x.id)), 0);

function tableSheet(table: RTable, rows: RRow[]): SheetIn {
  const cols = rColumnsOf(table);
  const body: Cell[][] = [cols.map(header)];
  for (const row of rows) body.push(cols.map((c) => row[c.key] ?? null));
  const last = body.length + INPUT_ROWS;
  return {
    name: R_SHEET_NAMES[table],
    rows: body,
    freezeHeader: true,
    widths: cols.map((c) => (c.type === "text" && c.key !== "id" && c.key !== "candidate_id" ? 36 : 16)),
    textColumns: cols.flatMap((c, i) => (c.type === "date" || c.type === "datetime" || c.type === "text" ? [i] : [])),
    validations: R_TABLES[table].computed
      ? []
      : cols.flatMap((c, i) => {
          const list = c.type === "enum" ? c.options : c.type === "bool" ? ["TRUE", "FALSE"] : null;
          return list ? [{ col: i, fromRow: 2, toRow: last, list }] : [];
        }),
  };
}

function summaryRows(s: ReturnType<typeof summarizeResearch>): Cell[][] {
  const rows: Cell[][] = [["集計 (自動生成・手で直さない)", s.fictional ? "架空" : "実データ"], []];
  rows.push(["群", "候補", "接触", "返信", "商談", "成約", "返信率", "商談率", "オーナー分/接触", "オーナー分/成約", "費用(円)", "判断に足りる件数"]);
  const line = (k: string, g: (typeof s)["total"]) => [k, g.candidates, g.contacted, g.replied, g.meetings, g.won, g.reply_rate, g.meeting_rate, g.owner_minutes_per_contact, g.owner_minutes_per_win, g.cost_jpy, g.enough_for_decision];
  rows.push(line("全体", s.total));
  for (const [k, g] of Object.entries(s.by_arm)) rows.push(line(`群: ${k}`, g));
  for (const [k, g] of Object.entries(s.by_trade)) rows.push(line(`業種: ${k}`, g));
  for (const [k, g] of Object.entries(s.by_origin)) rows.push(line(`経路: ${k}`, g));
  for (const [k, g] of Object.entries(s.by_signal)) {
    rows.push(line(`信号あり: ${k}`, g.with));
    rows.push(line(`信号なし: ${k}`, g.without));
  }
  return rows;
}

export function researchToSheets(r: ResearchRecord, summary: ReturnType<typeof summarizeResearch> | null, token = randomBytes(16).toString("hex")): SheetIn[] {
  const sheets: SheetIn[] = [{ name: HELP_SHEET, rows: HELP, widths: [140] }];
  for (const t of R_TABLE_NAMES) sheets.push(tableSheet(t, r[t] as RRow[]));
  if (summary) sheets.push({ name: SUMMARY_SHEET, rows: summaryRows(summary), widths: [36, 10, 10, 10, 10, 10, 10, 10, 14, 14, 12, 14] });
  sheets.push({
    name: META,
    hidden: true,
    rows: [
      ["format", R_WORKBOOK_FORMAT],
      ["schema", RESEARCH_SCHEMA],
      ["salt", r.study.salt],
      ["revision", r.revision],
      ["token", token],
      ...R_TABLE_NAMES.map((t) => [`max:${t}`, maxRowNum(r[t] as RRow[])]),
    ],
  });
  return sheets;
}

export type RImportProblem = { code: string; sheet: string; row: number; detail?: string };
export class ResearchImportError extends Error {
  constructor(public problems: RImportProblem[]) {
    super(`WORKBOOK_REFUSED: ${problems.map((p) => `${p.code}@${p.sheet}:${p.row}${p.detail ? ` (${p.detail})` : ""}`).join("; ")} — nothing was imported`);
  }
}

export type RMergeResult = { record: ResearchRecord; token: string; added: Partial<Record<RTable, string[]>>; skipped: number };

const same = (a: RRow, b: RRow, skipId = false) => {
  for (const k of Object.keys(a)) if (!(skipId && k === "id") && a[k] !== b[k]) return false;
  return true;
};

const nextId = (prefix: string, rows: RRow[]) => `${prefix}-${String(maxRowNum(rows) + 1).padStart(4, "0")}`;

export function mergeResearchWorkbook(record: ResearchRecord, sheets: SheetOut[], opts: { actor: Actor }): RMergeResult {
  const problems: RImportProblem[] = [];
  const meta = new Map((sheets.find((s) => s.name === META)?.rows ?? []).map((r) => [String(r[0]), r[1]]));
  if (meta.get("format") !== R_WORKBOOK_FORMAT || meta.get("schema") !== RESEARCH_SCHEMA) throw new ResearchImportError([{ code: "NOT_A_RESEARCH_WORKBOOK", sheet: META, row: 0 }]);
  if (meta.get("salt") !== record.study.salt) throw new ResearchImportError([{ code: "WORKBOOK_STUDY_MISMATCH", sheet: META, row: 0 }]);
  const token = String(meta.get("token") ?? "");
  if (!/^[0-9a-f]{32}$/.test(token)) throw new ResearchImportError([{ code: "WORKBOOK_TOKEN_INVALID", sheet: META, row: 0 }]);
  const previouslyAdded = new Set(record.imports.filter((i) => i.token === token).flatMap((i) => i.added));

  const next: ResearchRecord = structuredClone(record);
  const added: Partial<Record<RTable, string[]>> = {};
  let skipped = 0;
  const pseudonymToId = new Map(next.candidates.map((c) => [c.pseudonym, c.id]));

  for (const t of R_TABLE_NAMES) {
    if (R_TABLES[t].computed) continue;
    const sheetName = R_SHEET_NAMES[t];
    const sheet = sheets.find((s) => s.name === sheetName);
    if (!sheet) {
      problems.push({ code: "SHEET_MISSING", sheet: sheetName, row: 0 });
      continue;
    }
    const cols = rColumnsOf(t);
    const known = new Set(cols.map((c) => c.key));
    const keys = (sheet.rows[0] ?? []).map(keyFromHeader);
    keys.forEach((k, i) => {
      if (k !== null && !known.has(k)) problems.push({ code: "UNKNOWN_COLUMN", sheet: sheetName, row: 1, detail: `column ${i + 1}` });
    });
    const existing = new Map((next[t] as RRow[]).map((r) => [String(r.id), r]));
    const maxAtExport = Number(meta.get(`max:${t}`) ?? 0);
    const seen = new Set<string>();
    const pending: Array<{ row: RRow; line: number }> = [];
    sheet.rows.slice(1).forEach((cells, i) => {
      const line = i + 2;
      if (cells.every((c) => c === null || c === "")) return;
      const raw: Record<string, unknown> = {};
      keys.forEach((k, j) => {
        if (k) raw[k] = cells[j] ?? null;
      });
      const row = rRowFrom(t, raw);
      if (row.id !== null) {
        const id = String(row.id);
        seen.add(id);
        const cur = existing.get(id);
        if (!cur || rowNum(id) > maxAtExport) problems.push({ code: "UNKNOWN_ROW_ID", sheet: sheetName, row: line, detail: id });
        else if (!same(rRowFrom(t, cur), row)) problems.push({ code: "EDITED_EXISTING_ROW", sheet: sheetName, row: line, detail: id });
        return;
      }
      pending.push({ row, line });
    });
    for (const [id] of existing) {
      if (rowNum(id) <= maxAtExport && !seen.has(id)) problems.push({ code: "ROW_REMOVED_IN_WORKBOOK", sheet: sheetName, row: 0, detail: id });
    }
    // rows this workbook already added: matched by content, each at most once
    const pool = (next[t] as RRow[]).filter((r) => previouslyAdded.has(String(r.id)));
    for (const p of pending) {
      if (p.row.candidate_id !== undefined && p.row.candidate_id !== null && pseudonymToId.has(String(p.row.candidate_id))) {
        p.row.candidate_id = pseudonymToId.get(String(p.row.candidate_id)) ?? p.row.candidate_id;
      }
      const probe: RRow = { ...p.row };
      const hit = pool.findIndex((r) => {
        const cmp: RRow = { ...r };
        for (const f of ["recorded_by", "entered_by", "comparison_arm", ...(t === "hypotheses" ? ["status"] : [])]) if (f in cmp && probe[f] === null) cmp[f] = null;
        return same(cmp, { ...probe, id: r.id } as RRow);
      });
      if (hit >= 0) {
        pool.splice(hit, 1);
        skipped++;
        continue;
      }
      const errs = applyResearchActor(t, p.row, opts.actor, false);
      p.row.id = nextId(R_TABLES[t].prefix, next[t] as RRow[]);
      if (t === "candidates") {
        errs.push(...applyArm(p.row, record.study.salt, false));
        pseudonymToId.set(String(p.row.pseudonym), String(p.row.id));
      }
      for (const code of errs) problems.push({ code, sheet: sheetName, row: p.line });
      (next[t] as RRow[]).push(p.row);
      (added[t] ??= []).push(String(p.row.id));
    }
  }
  if (problems.length) throw new ResearchImportError(problems);
  return { record: next, token, added, skipped };
}
