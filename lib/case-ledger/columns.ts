/**
 * One column description per entry field, derived from the zod schemas (so the CLI, the workbook and the CSV can never
 * disagree with the schema), plus the Japanese labels and the cell → value coercion shared by `add key=value` and the
 * workbook import.
 */
import { z } from "zod";
import { TABLES, type Row, type TableName } from "./schema";

export type ColType = "text" | "int" | "bool" | "date" | "datetime" | "enum";
export type Column = { key: string; label: string; type: ColType; nullable: boolean; options: string[] | null };

/** Japanese labels; the machine key is always shown too, as `ラベル [key]`, so the header round-trips. */
export const LABELS: Record<string, string> = {
  id: "行ID",
  recorded_on: "記録日",
  topic: "項目",
  statement: "内容",
  status: "状態",
  source: "出どころ",
  decided_by: "決めた人",
  decided_on: "決めた日",
  evidence_ref: "根拠の場所",
  recorded_by: "記録した人",
  superseded_by: "置き換え先",
  kind: "種類",
  description: "説明",
  requested_on: "依頼日",
  received_on: "受領日",
  verified_on: "確認日",
  verified_by: "確認した人",
  rights_holder: "権利者",
  usage_consent: "使用の同意",
  people_in_material: "人物の写り込み",
  person_consent: "本人の同意",
  consent_ref: "同意の記録",
  file_ref: "ファイルの場所",
  sha256: "SHA-256",
  note: "メモ",
  requested_by: "依頼した人",
  summary: "要旨",
  scope: "契約範囲",
  counts_as_revision: "修正回数に数える",
  approved_by: "承認した人",
  approved_on: "承認日",
  estimate_minutes: "見込み(分)",
  date: "日付",
  minutes: "分",
  purpose: "目的",
  stage: "工程",
  actor: "実行者",
  basis: "実測/見積",
  started_at: "開始",
  ended_at: "終了",
  ai_pool: "AIの利用枠",
  ai_runs: "AI実行回数",
  amount_jpy: "金額(円)",
  category: "区分",
  paid_by: "支払った人",
  reimbursable: "立替",
  receipt_ref: "領収書の場所",
  entered_by: "入力した人",
  label: "名目",
  amount_jpy_tax_included: "金額(税込・円)",
  issued_on: "発行日",
  due_on: "期日",
  related_doc_id: "関連書類",
  doc_ref: "書類の場所",
  invoice_id: "請求書ID",
  method: "方法",
  confirmed_by: "確認した人",
  area: "分野",
  observation: "気づき",
  proposal: "改善案",
  private_detail: "非公開の詳細",
  public_summary: "公開用の要約(匿名)",
  publishable: "公開してよい",
};

export const SHEET_NAMES: Record<TableName, string> = {
  hearing: "ヒアリング",
  materials: "素材",
  spec_changes: "仕様変更",
  time_entries: "作業時間",
  expenses: "経費",
  documents: "書類",
  payments: "入金",
  improvement_notes: "改善メモ",
};

const DATE_KEYS = /^(date|.*_on)$/;
const DATETIME_KEYS = /^(started_at|ended_at)$/;

type AnyZ = z.ZodType & { def?: unknown };
/** One zod field → its column (also used by the sales research record, lib/sales-research/columns.ts). */
export function describeColumn(key: string, t: z.ZodType, labels: Record<string, string> = LABELS): Column {
  let nullable = false;
  let cur: AnyZ = t as AnyZ;
  if (cur instanceof z.ZodNullable) {
    nullable = true;
    cur = cur.unwrap() as AnyZ;
  }
  let type: ColType = "text";
  let options: string[] | null = null;
  if (cur instanceof z.ZodEnum) {
    type = "enum";
    options = cur.options.map(String);
  } else if (cur instanceof z.ZodLiteral) {
    type = "enum";
    options = [...cur.values].map(String);
  } else if (cur instanceof z.ZodBoolean) type = "bool";
  else if (cur instanceof z.ZodNumber) type = "int";
  else if (DATETIME_KEYS.test(key)) type = "datetime";
  else if (DATE_KEYS.test(key)) type = "date";
  return { key, label: labels[key] ?? key, type, nullable, options };
}

const cache = new Map<TableName, Column[]>();
export function columnsOf(table: TableName): Column[] {
  let cols = cache.get(table);
  if (!cols) {
    const shape = (TABLES[table].schema as unknown as z.ZodObject).shape as Record<string, AnyZ>;
    cols = Object.entries(shape).map(([k, v]) => describeColumn(k, v));
    cache.set(table, cols);
  }
  return cols;
}

export const header = (c: Column) => `${c.label} [${c.key}]`;
export function keyFromHeader(h: unknown): string | null {
  if (typeof h !== "string") return null;
  const m = /\[([a-z0-9_]+)\]\s*$/.exec(h.trim());
  return m ? m[1] : null;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** Excel serial (1900 system) → date / time parts. */
function fromSerial(serial: number): { date: string; hh: number; mm: number } {
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(ms);
  return { date: d.toISOString().slice(0, 10), hh: d.getUTCHours(), mm: d.getUTCMinutes() };
}

/**
 * One cell (or one CLI value) → the field's value. Blank → null. A value that cannot be read is returned unchanged
 * so the schema reports it (the message names the column), never silently dropped.
 */
export function coerce(col: Column, raw: unknown): string | number | boolean | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string" && raw.trim() === "") return null;
  // full-width digits, ￥, ／ and ： (as typed with a Japanese IME) → half-width, for every non-text column
  if (typeof raw === "string" && col.type !== "text" && col.type !== "enum") raw = raw.normalize("NFKC");
  switch (col.type) {
    case "int": {
      if (typeof raw === "number") return raw;
      const s = String(raw).replace(/[,\s円¥]/g, "");
      return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : String(raw);
    }
    case "bool": {
      if (typeof raw === "boolean") return raw;
      if (raw === 1 || raw === 0) return raw === 1;
      const s = String(raw).trim().toLowerCase();
      if (["true", "yes", "y", "1", "はい", "○", "◯"].includes(s)) return true;
      if (["false", "no", "n", "0", "いいえ", "×"].includes(s)) return false;
      return String(raw);
    }
    case "date": {
      if (typeof raw === "number") return fromSerial(raw).date;
      const s = String(raw).trim();
      const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
      return m ? `${m[1]}-${pad(+m[2])}-${pad(+m[3])}` : s;
    }
    case "datetime": {
      if (typeof raw === "number") {
        const p = fromSerial(raw);
        return `${p.date}T${pad(p.hh)}:${pad(p.mm)}+09:00`;
      }
      const s = String(raw).trim();
      // "2026-12-03 10:30" typed in Japan → +09:00
      const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})$/.exec(s);
      return m ? `${m[1]}-${pad(+m[2])}-${pad(+m[3])}T${pad(+m[4])}:${m[5]}+09:00` : s;
    }
    default:
      return typeof raw === "string" ? raw.trim() : String(raw);
  }
}

/** A partial row from key → raw values: every column present (missing → null). */
export function rowFrom(table: TableName, values: Record<string, unknown>): Row {
  const out: Row = {};
  for (const c of columnsOf(table)) out[c.key] = coerce(c, values[c.key]);
  return out;
}
