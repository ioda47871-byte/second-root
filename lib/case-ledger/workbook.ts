/**
 * Case ↔ workbook (docs/design/case-ledger-spec.md §5). The JSON case file is canonical; the workbook is a GENERATED
 * view the owner reads in Excel and an INPUT channel for new rows:
 *
 *   - rows without a 行ID are new: the import gives them ids and appends them to the JSON;
 *   - rows with a 行ID must still equal the JSON (an edit is refused, EDITED_EXISTING_ROW, unless --accept-edits by the
 *     owner and the workbook is not stale); a row is never deleted through the workbook (ROW_REMOVED_IN_WORKBOOK);
 *   - the hidden _meta sheet remembers the case id, the JSON revision, the highest row id of every table and a
 *     one-time token. Rows appended (by the CLI) after the workbook was made are not "removed"; new rows are still
 *     accepted from a stale workbook as long as its existing rows still equal the JSON (else STALE_WORKBOOK);
 *     the same workbook is never imported twice (WORKBOOK_ALREADY_IMPORTED).
 *
 * So there is exactly one place where a number lives (the JSON) and no row is typed twice.
 */
import { createHash, randomBytes } from "node:crypto";
import { applyActor, RECORDER_FIELDS, stampOwnerEdit, type Actor } from "./actor";
import { columnsOf, coerce, header, keyFromHeader, rowFrom, SHEET_NAMES, type Column } from "./columns";
import { CASE_SCHEMA, TABLES, TABLE_NAMES, TRADES, type CaseRecord, type Row, type TableName } from "./schema";
import type { CaseSummary } from "./aggregate";
import type { Cell, SheetIn, SheetOut } from "./xlsx";

export const WORKBOOK_FORMAT = "sr_case_ledger_xlsx_v2";
const META = "_meta";
const CASE_SHEET = "案件";
const SUMMARY_SHEET = "集計";
const HELP_SHEET = "説明";
const INPUT_ROWS = 300;

export function canonicalJson(r: CaseRecord): string {
  return `${JSON.stringify(r, null, 2)}\n`;
}
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** The case header fields the owner may fill on the 案件 sheet of the blank template (import-new). */
export const HEADER_FIELDS = ["title", "pseudonym", "trade", "opened_on", "tax_treatment", "fictional", "sales_prospect_id", "sales_outreach_id", "private_csv_ref", "private_terms"] as const;
const HEADER_LABELS: Record<string, string> = {
  case_id: "案件ID",
  title: "案件名(非公開)",
  pseudonym: "匿名ラベル",
  trade: "業種",
  stage: "工程の段階",
  opened_on: "開始日",
  tax_treatment: "消費税の扱い",
  fictional: "架空の案件",
  sales_prospect_id: "営業台帳の候補ID",
  sales_outreach_id: "営業台帳の接触ID",
  private_csv_ref: "非公開CSVの行",
  private_terms: "公開に出さない語(; 区切り)",
  revision: "版",
  updated_at: "更新",
};

function headerValues(r: CaseRecord | null): Array<[string, Cell]> {
  return [
    ["case_id", r?.case_id ?? null],
    ["title", r?.title ?? null],
    ["pseudonym", r?.pseudonym ?? null],
    ["trade", r?.trade ?? null],
    ["stage", r?.stage ?? null],
    ["opened_on", r?.opened_on ?? null],
    ["tax_treatment", r?.tax_treatment ?? "unknown"],
    ["fictional", r ? r.fictional : null],
    ["sales_prospect_id", r?.links.sales_prospect_id ?? null],
    ["sales_outreach_id", r?.links.sales_outreach_id ?? null],
    ["private_csv_ref", r?.links.private_csv_ref ?? null],
    ["private_terms", r ? r.private_terms.join("; ") || null : null],
    ["revision", r?.revision ?? null],
    ["updated_at", r?.updated_at ?? null],
  ];
}

function tableSheet(table: TableName, rows: Row[]): SheetIn {
  const cols = columnsOf(table);
  const body: Cell[][] = [cols.map(header)];
  for (const row of rows) body.push(cols.map((c) => row[c.key] ?? null));
  const last = Math.max(body.length + INPUT_ROWS, INPUT_ROWS + 1);
  const validations = cols.flatMap((c, i) => {
    const list = c.type === "enum" ? c.options : c.type === "bool" ? ["TRUE", "FALSE"] : null;
    return list ? [{ col: i, fromRow: 2, toRow: last, list }] : [];
  });
  return {
    name: SHEET_NAMES[table],
    rows: body,
    freezeHeader: true,
    widths: cols.map((c) => (c.type === "text" && c.key !== "id" && c.key !== "sha256" ? 36 : c.type === "datetime" ? 22 : 15)),
    textColumns: cols.flatMap((c, i) => (c.type === "date" || c.type === "datetime" || c.type === "text" ? [i] : [])),
    validations,
  };
}

const HELP: string[][] = [
  ["Second Root 案件台帳 (sr_case_ledger_v1)"],
  ["正本はこのブックではなく、非公開の置き場の case.json です。このブックは case.json から作り直される「見る用」と「新しい行を足す用」です。"],
  ["新しい行: 各シートの一番下の空いた行に入力し、行IDは空のままにします。取り込み (from-xlsx) で行IDが付き、case.json に追記されます。"],
  ["行IDのある行は書き換えないでください。直したいときは新しい行を足すか (ヒアリングは置き換え先で旧行を指す)、CLI に頼みます。行は削除しません。"],
  ["決めるのは人: ヒアリングの「確定 (confirmed)」と仕様変更の「承認」は、お客様かオーナーが決めたものだけ。AI の下書きは producer_proposal / unconfirmed にとどめます。金額はオーナーだけが入力します。"],
  ["作業時間は 2 つの軸で 1 行: 種類 = 誰の時間 (owner_bound オーナーの拘束 / ai_processing AI の処理 / customer_wait お客様待ち) × 目的 = 何のため (sales 営業 / case_production この案件の制作 / first_time_rnd 初回の研究開発 / reusable_asset 次の案件でも使う資産 / waiting 待ち)。"],
  ["AI の時間は現金 0 円でも利用枠を使います。AIの利用枠と実行回数を入れてください。"],
  ["実測/見積: 時計や領収書があるものは measured、仮定は estimated。集計は両方を分けて出します。"],
  ["記録した人・入力した人の列は空のままにします。取り込みを実行した人 (owner / claude) が入ります。別の人の名前を書いた行は取り込まれません。"],
  ["取り込みの前に Excel でこのブックを閉じてください (開いたままだと、作り直されたブックを Excel が上書きすることがあります)。同じブックに続けて行を足して取り込み直しても、取り込み済みの行は二重に入りません。"],
  ["集計シートは自動で作られます。手で直しても取り込まれません。"],
];

const rowNum = (id: unknown) => Number(String(id).slice(2)) || 0;
export const maxRowNum = (rows: Row[]) => rows.reduce((m, x) => Math.max(m, rowNum(x.id)), 0);

export function caseToSheets(r: CaseRecord | null, summary: CaseSummary | null, token = randomBytes(16).toString("hex")): SheetIn[] {
  const sheets: SheetIn[] = [{ name: HELP_SHEET, rows: HELP, widths: [140] }];
  sheets.push({
    name: CASE_SHEET,
    rows: [["項目 [key]", "値"], ...headerValues(r).map(([k, v]) => [`${HEADER_LABELS[k]} [${k}]`, v])],
    freezeHeader: true,
    widths: [30, 50],
    textColumns: [1],
    validations: [
      { col: 1, fromRow: 5, toRow: 5, list: [...TRADES] },
      { col: 1, fromRow: 8, toRow: 8, list: ["unknown", "taxable", "exempt"] },
      { col: 1, fromRow: 9, toRow: 9, list: ["TRUE", "FALSE"] },
    ],
  });
  for (const t of TABLE_NAMES) sheets.push(tableSheet(t, r ? (r[t] as Row[]) : []));
  if (summary) sheets.push({ name: SUMMARY_SHEET, rows: summaryRows(summary), widths: [40, 20, 20, 20, 20, 20] });
  const json = r ? canonicalJson(r) : "";
  sheets.push({
    name: META,
    hidden: true,
    rows: [
      ["format", WORKBOOK_FORMAT],
      ["schema", CASE_SCHEMA],
      ["case_id", r?.case_id ?? ""],
      ["revision", r?.revision ?? 0],
      ["json_sha256", r ? sha256(json) : ""],
      ["token", token],
      ...TABLE_NAMES.map((t) => [`max:${t}`, r ? maxRowNum(r[t] as Row[]) : 0]),
    ],
  });
  return sheets;
}

function summaryRows(s: CaseSummary): Cell[][] {
  const rows: Cell[][] = [["集計 (自動生成・手で直さない)", s.case_id, s.stage]];
  rows.push([]);
  rows.push(["作業時間(分) 種類 \\ 目的", "sales", "case_production", "first_time_rnd", "reusable_asset", "waiting"]);
  for (const k of Object.keys(s.minutes) as Array<keyof CaseSummary["minutes"]>) {
    const m = s.minutes[k];
    rows.push([k, m.sales, m.case_production, m.first_time_rnd, m.reusable_asset, m.waiting]);
  }
  rows.push([]);
  rows.push(["時間の根拠", s.time_basis.basis, `実測 ${s.time_basis.measured_minutes} 分`, `見積 ${s.time_basis.estimated_minutes} 分`]);
  rows.push(["オーナーの時間の根拠", s.owner_time_basis.basis, `実測 ${s.owner_time_basis.measured_minutes} 分`, `見積 ${s.owner_time_basis.estimated_minutes} 分`]);
  rows.push(["オーナーの時間(案件分: 営業+制作)", s.owner_hours.case_only]);
  rows.push(["オーナーの時間(研究開発・資産を含む)", s.owner_hours.all_in]);
  rows.push(["AI の処理時間 / 実行回数", s.ai.hours, s.ai.runs]);
  for (const [pool, v] of Object.entries(s.ai.by_pool)) rows.push([`  AI 利用枠 ${pool} (分 / 回)`, v.minutes, v.runs]);
  rows.push(["お客様待ち(時間)", s.customer_wait_hours]);
  rows.push(["費用(円) 合計 / 実測 / 見積", s.cost_jpy.total, s.cost_jpy.measured, s.cost_jpy.estimated]);
  rows.push(["契約額(税込・円)", s.revenue_jpy.contracted]);
  rows.push(["請求額 / 入金額(円)", s.revenue_jpy.invoiced, s.revenue_jpy.received]);
  rows.push(["消費税の扱い / 売上に含まれる消費税(納税額ではない)", s.tax.treatment, s.tax.output_tax_in_revenue_jpy]);
  rows.push(["利益(円、固定費の前)", s.profit_jpy]);
  rows.push(["時間あたり(円) 案件分 / 研究開発込み", s.hourly_jpy.case_only, s.hourly_jpy.all_in]);
  rows.push(["使った修正回数", s.revisions_used]);
  rows.push(["ヒアリング 確定 / 制作側の提案 / 未確定", s.hearing.confirmed, s.hearing.producer_proposal, s.hearing.unconfirmed]);
  rows.push(["素材 依頼中 / 受領 / 確認済み / 権利未確認", s.materials.requested, s.materials.received, s.materials.verified, s.materials.rights_incomplete]);
  for (const w of s.warnings) rows.push(["注意", w]);
  return rows;
}

// ---------- import ----------

export type ImportProblem = { code: string; sheet: string; row: number; detail?: string };
/** What to do when an import is refused: nothing was taken, so the owner's rows are still only in that workbook. */
export const IMPORT_NEXT_STEP = "nothing was imported; close Excel, run to-xlsx, open the new case.xlsx and paste the rows listed above into it, then import again";
/** When the refused rows look like in-place edits of rows this workbook already imported: edit, do not paste. */
export const IMPORT_NEXT_STEP_EDIT =
  "nothing was imported; the rows marked NOT_IMPORTED_POSSIBLE_EDIT look like changes to rows already imported — close Excel, run to-xlsx, make the change on that row (it now has its row id) in the new case.xlsx and import it with --accept-edits (owner); do not paste it as a new row";
export const IMPORT_NEXT_STEP_BOTH =
  "nothing was imported; close Excel and run to-xlsx, then in the new case.xlsx: (1) for each row marked NOT_IMPORTED_POSSIBLE_EDIT, make the change on the row it names (it now has its row id) and import with --accept-edits (owner); (2) paste the rows marked NOT_IMPORTED as new rows and import again";
/** A new row is paired with an unmatched imported row only if they differ in at most this many fields. */
export const POSSIBLE_EDIT_MAX_DIFF = 2;
export class WorkbookImportError extends Error {
  constructor(public problems: ImportProblem[]) {
    const edit = problems.some((p) => p.code === "NOT_IMPORTED_POSSIBLE_EDIT");
    const paste = problems.some((p) => p.code === "NOT_IMPORTED");
    const step = edit && paste ? IMPORT_NEXT_STEP_BOTH : edit ? IMPORT_NEXT_STEP_EDIT : IMPORT_NEXT_STEP;
    super(`WORKBOOK_IMPORT_REFUSED ${problems.map((p) => `${p.code}@${p.sheet}:${p.row}${p.detail ? `(${p.detail})` : ""}`).join(" ")} — ${step}`);
  }
}

function metaOf(sheets: SheetOut[]): Record<string, Cell> {
  const meta = sheets.find((s) => s.name === META);
  if (!meta) throw new WorkbookImportError([{ code: "WORKBOOK_META_MISSING", sheet: META, row: 0 }]);
  const out: Record<string, Cell> = {};
  for (const row of meta.rows) if (typeof row[0] === "string") out[row[0]] = row[1] ?? null;
  if (out.format !== WORKBOOK_FORMAT) throw new WorkbookImportError([{ code: "WORKBOOK_FORMAT", sheet: META, row: 1 }]);
  if (typeof out.token !== "string" || !/^[0-9a-f]{32}$/.test(out.token)) throw new WorkbookImportError([{ code: "WORKBOOK_TOKEN", sheet: META, row: 0 }]);
  return out;
}

/** Rows of one table sheet as key → raw cell, with their sheet row number. Fully blank rows are skipped. */
function sheetRows(sheet: SheetOut, cols: Column[], problems: ImportProblem[]): Array<{ n: number; raw: Record<string, unknown> }> {
  const head = sheet.rows[0] ?? [];
  const keys = head.map(keyFromHeader);
  const known = new Set(cols.map((c) => c.key));
  keys.forEach((k, i) => {
    if (head[i] !== null && head[i] !== "" && (k === null || !known.has(k))) problems.push({ code: "UNKNOWN_COLUMN", sheet: sheet.name, row: 1, detail: String(head[i]) });
  });
  const out: Array<{ n: number; raw: Record<string, unknown> }> = [];
  for (let i = 1; i < sheet.rows.length; i++) {
    const row = sheet.rows[i] ?? [];
    if (row.every((v) => v === null || (typeof v === "string" && v.trim() === ""))) continue;
    const raw: Record<string, unknown> = {};
    keys.forEach((k, j) => {
      if (k) raw[k] = row[j] ?? null;
    });
    out.push({ n: i + 1, raw });
  }
  return out;
}

const RECORDERS_SET = new Set<string>(RECORDER_FIELDS);
const same = (a: Row, b: Row, ignore: (k: string) => boolean = () => false) => Object.keys(b).every((k) => ignore(k) || (a[k] ?? null) === (b[k] ?? null));

export function nextRowId(table: TableName, rows: Row[]): string {
  const prefix = TABLES[table].prefix;
  const max = rows.reduce((m, r) => Math.max(m, Number(String(r.id).slice(2)) || 0), 0);
  return `${prefix}-${String(max + 1).padStart(4, "0")}`;
}

/** Fields (other than the id and the recorder columns) whose values differ. */
function diffCount(a: Row, b: Row): number {
  let n = 0;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (k !== "id" && !RECORDERS_SET.has(k) && (a[k] ?? null) !== (b[k] ?? null)) n += 1;
  return n;
}

function pairPossibleEdits(unmatched: Row[], cands: ImportProblem[], rows: Map<ImportProblem, Row>) {
  const pairs: Array<{ u: number; c: number; d: number }> = [];
  unmatched.forEach((u, ui) =>
    cands.forEach((c, ci) => {
      const d = diffCount(u, rows.get(c)!);
      if (d <= POSSIBLE_EDIT_MAX_DIFF) pairs.push({ u: ui, c: ci, d });
    }),
  );
  pairs.sort((x, y) => x.d - y.d || x.c - y.c || x.u - y.u);
  const usedU = new Set<number>();
  const usedC = new Set<number>();
  for (const p of pairs) {
    if (usedU.has(p.u) || usedC.has(p.c)) continue;
    usedU.add(p.u);
    usedC.add(p.c);
    Object.assign(cands[p.c], { code: "NOT_IMPORTED_POSSIBLE_EDIT", detail: `possible edit of ${String(unmatched[p.u].id)}` });
  }
}

export type EditedRow = { id: string; recorder_was: "owner" | "claude" | null };
export type MergeResult = {
  record: CaseRecord;
  added: Partial<Record<TableName, string[]>>;
  edited: Partial<Record<TableName, EditedRow[]>>;
  /** Blank-id rows already taken by an earlier import of this same workbook (skipped, not added again). */
  skipped: number;
  warnings: ImportProblem[];
  stale: boolean;
  token: string;
};

/**
 * Merge a workbook into the canonical case. Returns the new record (revision not bumped: the store does that) or throws
 * WorkbookImportError listing every problem (and the next step). Validation of the result is the caller's (store.ts).
 *
 * Re-importing the same workbook (same token) is incremental: each blank-id row is matched BY CONTENT against the rows
 * this token already added (each matched at most once, so inserting or sorting rows is fine) and skipped; the rest are
 * appended. An already-imported row with no match left (changed or deleted in that file) is a conflict
 * (REIMPORTED_ROWS_MISSING). Every refusal also lists, as NOT_IMPORTED, each sheet row that would have been added.
 */
export function mergeWorkbook(record: CaseRecord, sheets: SheetOut[], opts: { actor: Actor; acceptEdits?: boolean }): MergeResult {
  const meta = metaOf(sheets);
  if (opts.acceptEdits && opts.actor !== "owner") throw new WorkbookImportError([{ code: "ACCEPT_EDITS_BY_CLAUDE_ACTOR", sheet: META, row: 0 }]);
  const problems: ImportProblem[] = [];
  const warnings: ImportProblem[] = [];
  if (meta.case_id !== record.case_id) throw new WorkbookImportError([{ code: "WORKBOOK_CASE_MISMATCH", sheet: META, row: 3, detail: String(meta.case_id) }]);
  const token = String(meta.token);
  const earlier = record.imports.filter((i) => i.token === token);
  const earlierAdded = new Set(earlier.flatMap((i) => i.added));
  const earlierEdited = new Set(earlier.flatMap((i) => i.edited.map((e) => e.id)));
  const stale = Number(meta.revision) !== record.revision;
  const next = structuredClone(record) as CaseRecord;
  const added: MergeResult["added"] = {};
  const edited: MergeResult["edited"] = {};
  let skipped = 0;
  const candidates: ImportProblem[] = [];
  const candidateRows = new Map<ImportProblem, Row>();
  for (const t of TABLE_NAMES) {
    const sheet = sheets.find((s) => s.name === SHEET_NAMES[t]);
    const maxCell = meta[`max:${t}`];
    if (!sheet || typeof maxCell !== "number") {
      problems.push({ code: sheet ? "WORKBOOK_META_MAX_MISSING" : "SHEET_MISSING", sheet: SHEET_NAMES[t], row: 0 });
      continue;
    }
    const cols = columnsOf(t);
    const canon = next[t] as Row[];
    // the rows this same workbook already added, in the order they were added
    const already = canon.filter((c) => earlierAdded.has(String(c.id)));
    const matched = new Set<number>();
    const seen = new Set<string>();
    for (const { n, raw } of sheetRows(sheet, cols, problems)) {
      const row = rowFrom(t, raw);
      const id = row.id === null ? null : String(row.id);
      if (id === null) {
        const actorProblems = applyActor(t, row, opts.actor, false);
        const m = already.findIndex((prev, i) => !matched.has(i) && same(row, prev, (key) => key === "id" || RECORDERS_SET.has(key)));
        if (m >= 0) {
          matched.add(m);
          skipped += 1;
          continue;
        }
        const cand: ImportProblem = { code: "NOT_IMPORTED", sheet: sheet.name, row: n };
        candidates.push(cand);
        candidateRows.set(cand, row);
        for (const code of actorProblems) problems.push({ code, sheet: sheet.name, row: n });
        // a new row equal to a row added since this workbook was made (by the CLI or earlier in this import)
        const dup = canon.find((c) => rowNum(c.id) > maxCell && same(row, c, (key) => key === "id"));
        if (dup) warnings.push({ code: "POSSIBLE_DUPLICATE_ROW", sheet: sheet.name, row: n, detail: String(dup.id) });
        row.id = nextRowId(t, canon);
        canon.push(row);
        (added[t] ??= []).push(String(row.id));
        continue;
      }
      if (seen.has(id)) problems.push({ code: "ROW_ID_REPEATED", sheet: sheet.name, row: n, detail: id });
      seen.add(id);
      const idx = canon.findIndex((c) => c.id === id);
      // a row the workbook could not have held when it was made (or one that does not exist at all)
      if (idx < 0 || rowNum(id) > maxCell) {
        problems.push({ code: "UNKNOWN_ROW_ID", sheet: sheet.name, row: n, detail: id });
        continue;
      }
      // a row this workbook's earlier import edited carries the owner as recorder now: compare without recorders
      const ignore = earlierEdited.has(id) ? (key: string) => RECORDERS_SET.has(key) : undefined;
      if (!same(row, canon[idx], ignore)) {
        if (opts.acceptEdits && !stale) {
          const was = (["recorded_by", "entered_by"].map((f) => canon[idx][f]).find((v) => v === "owner" || v === "claude") ?? null) as EditedRow["recorder_was"];
          canon[idx] = stampOwnerEdit(row);
          (edited[t] ??= []).push({ id, recorder_was: was });
        } else {
          problems.push({ code: stale ? "STALE_WORKBOOK" : "EDITED_EXISTING_ROW", sheet: sheet.name, row: n, detail: id });
        }
      }
    }
    const unmatchedRows = already.filter((_, i) => !matched.has(i));
    if (unmatchedRows.length) {
      problems.push({ code: "REIMPORTED_ROWS_MISSING", sheet: sheet.name, row: 0, detail: unmatchedRows.map((r) => String(r.id)).join(",") });
      // an imported row with no match and a new row in the same sheet that differs from it in only a few fields: most
      // likely edited in place. Each side is paired at most once, closest pairs first; other new rows stay NOT_IMPORTED.
      pairPossibleEdits(unmatchedRows, candidates.filter((c) => c.sheet === sheet.name), candidateRows);
    }
    // only rows that existed when the workbook was made can have been removed from it
    for (const c of record[t] as Row[]) if (rowNum(c.id) <= maxCell && !seen.has(String(c.id))) problems.push({ code: "ROW_REMOVED_IN_WORKBOOK", sheet: sheet.name, row: 0, detail: String(c.id) });
  }
  if (problems.length) throw new WorkbookImportError([...problems, ...candidates]);
  return { record: next, added, edited, skipped, warnings, stale, token };
}

/** The 案件 sheet of a filled-in template → header values (for import-new). */
export function headerFromSheets(sheets: SheetOut[]): Record<string, string | boolean | null> {
  const sheet = sheets.find((s) => s.name === CASE_SHEET);
  if (!sheet) throw new WorkbookImportError([{ code: "SHEET_MISSING", sheet: CASE_SHEET, row: 0 }]);
  const out: Record<string, string | boolean | null> = {};
  for (const row of sheet.rows.slice(1)) {
    const k = keyFromHeader(row[0]);
    if (!k || !(HEADER_FIELDS as readonly string[]).includes(k)) continue;
    const v = row[1];
    if (k === "fictional") out[k] = coerce({ key: k, label: "", type: "bool", nullable: true, options: null }, v) as boolean | null;
    else if (k === "opened_on") out[k] = coerce({ key: k, label: "", type: "date", nullable: true, options: null }, v) as string | null;
    else out[k] = v === null || v === undefined || String(v).trim() === "" ? null : String(v).trim();
  }
  return out;
}

/** The workbook's _meta (exported for import-new, which requires an empty case id: a blank template). */
export function workbookMeta(sheets: SheetOut[]) {
  return metaOf(sheets);
}
