/**
 * Columns of the sales research tables, derived from the zod schemas with the case ledger's describeColumn / coerce
 * (lib/case-ledger/columns.ts), so the CLI, the workbook and the CSV can never disagree with the schema.
 */
import type { z } from "zod";
import { coerce, describeColumn, LABELS as LEDGER_LABELS, type Column } from "../case-ledger/columns";
import { R_TABLES, type RRow, type RTable } from "./schema";

export const R_LABELS: Record<string, string> = {
  ...LEDGER_LABELS,
  candidate_id: "候補ID",
  registered_on: "登録日",
  label: "作業名(非公開)",
  pseudonym: "公開用の仮名",
  trade: "業種",
  sub_trade: "細かい業種",
  origin: "経路",
  found_how: "見つけ方",
  area: "地域(非公開)",
  proposal_reason: "提案の理由(観察できる事実で)",
  planned_method: "予定の営業方法",
  comparison_arm: "比較の群(自動)",
  kind: "種類",
  value: "値",
  provenance: "出所",
  source_type: "出典の種類",
  url: "出典URL",
  observed_on: "確認日",
  text: "仮説",
  resolves: "解決する仮説",
  evaluated_on: "評価日",
  evaluator: "評価器",
  verdict: "判定",
  score: "点",
  established: "A 本業の継続",
  small_team: "B 少人数",
  web_gap: "C Webの課題",
  trust_need: "D 紹介・信頼",
  hold_reasons: "保留の理由",
  exclusions: "除外の理由",
  to_verify: "確かめる事実",
  production_accepted: "今の本番の入口が受けるか",
  production_reasons: "受けない理由",
  input_sha256: "入力のSHA-256",
  checked_on: "照合日",
  dnc_list: "営業不要(DNC)を照合",
  exclusion_list: "除外リストを照合",
  existing_prospects: "既存の候補を照合",
  keys_checked: "照合した鍵",
  result: "結果",
  activity: "作業",
  event: "出来事",
  reply_kind: "返信の種類",
  reason: "理由",
  reason_kind: "理由の出どころ",
  case_id: "案件ID",
  linked_on: "紐づけた日",
};

export const R_SHEET_NAMES: Record<RTable, string> = {
  candidates: "候補",
  evidence: "根拠",
  hypotheses: "仮説",
  evaluations: "評価(自動)",
  dnc_checks: "DNC照合",
  effort: "営業の時間",
  costs: "営業の費用",
  contacts: "接触の結果",
  case_links: "案件の紐づけ",
  decisions: "判断",
};

const cache = new Map<RTable, Column[]>();
export function rColumnsOf(table: RTable): Column[] {
  let cols = cache.get(table);
  if (!cols) {
    const shape = (R_TABLES[table].schema as unknown as z.ZodObject).shape as Record<string, z.ZodType>;
    cols = Object.entries(shape).map(([k, v]) => describeColumn(k, v, R_LABELS));
    cache.set(table, cols);
  }
  return cols;
}

/** key → raw values to a full row (missing → null), coerced by the column types. */
export function rRowFrom(table: RTable, values: Record<string, unknown>): RRow {
  const out: RRow = {};
  for (const c of rColumnsOf(table)) out[c.key] = coerce(c, values[c.key]);
  return out;
}
