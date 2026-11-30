import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { summarizeAll, summarizeCase } from "@/lib/case-ledger/aggregate";
import { validateCase } from "@/lib/case-ledger/check";
import { columnsOf, coerce, SHEET_NAMES } from "@/lib/case-ledger/columns";
import { leaksIn, publicLearnings } from "@/lib/case-ledger/learnings";
import { CaseRecord, TABLE_NAMES } from "@/lib/case-ledger/schema";
import {
  addRow,
  assertRootAllowed,
  createCase,
  csvCell,
  exportCsv,
  importCaseWorkbook,
  importNewCase,
  isPrivateMode,
  loadCase,
  saveCase,
  setStage,
  workbookPath,
  writeCaseWorkbook,
  writeTemplate,
} from "@/lib/case-ledger/store";
import { caseToSheets, mergeWorkbook, WorkbookImportError } from "@/lib/case-ledger/workbook";
import { readXlsx, unzip, writeXlsx, zip, type SheetOut } from "@/lib/case-ledger/xlsx";

const FIXTURE_DIR = join(__dirname, "fixtures");
const fixture = () => JSON.parse(readFileSync(join(FIXTURE_DIR, "CASEF-202612-001.json"), "utf8"));
const parsed = () => CaseRecord.parse(fixture());
const codes = (input: unknown) => validateCase(input).errors.map((e) => e.code);

const tmpRoots: string[] = [];
function tmpRoot(): string {
  const d = mkdtempSync(join(tmpdir(), "case-ledger-test-"));
  tmpRoots.push(d);
  return join(d, "business");
}
afterAll(() => {
  for (const d of tmpRoots) rmSync(d, { recursive: true, force: true });
});

describe("fictional fixture", () => {
  it("is valid with no warnings", () => {
    const res = validateCase(fixture());
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
  });
  it("every case file committed in the repo is fictional (CASEF-, fictional: true)", () => {
    for (const f of readdirSync(FIXTURE_DIR).filter((n) => n.endsWith(".json"))) {
      const j = JSON.parse(readFileSync(join(FIXTURE_DIR, f), "utf8"));
      expect(j.fictional).toBe(true);
      expect(j.case_id).toMatch(/^CASEF-/);
    }
  });
});

describe("rules: people decide, AI never does", () => {
  it("an AI draft can never be confirmed", () => {
    const j = fixture();
    Object.assign(j.hearing[1], { status: "confirmed", decided_by: "owner", decided_on: "2026-12-05" });
    expect(codes(j)).toContain("AI_DRAFT_CONFIRMED");
  });
  it("confirmed needs a decider; open items have none", () => {
    const j = fixture();
    j.hearing[0].decided_by = null;
    j.hearing[2].decided_by = "customer";
    expect(codes(j)).toEqual(expect.arrayContaining(["CONFIRMED_WITHOUT_DECIDER", "DECIDER_ON_OPEN_ITEM"]));
  });
  it("the decider can never be claude (schema)", () => {
    const j = fixture();
    j.hearing[0].decided_by = "claude";
    expect(codes(j)).toContain("SCHEMA");
  });
  it("AI never drafts price, contract terms or customer wishes", () => {
    const j = fixture();
    Object.assign(j.hearing[1], { topic: "contract_terms" });
    expect(codes(j)).toContain("AI_PROPOSES_RESERVED_TOPIC");
  });
  it("Claude transcribing a decision needs the evidence", () => {
    const j = fixture();
    j.hearing[3].evidence_ref = null;
    expect(codes(j)).toContain("AI_RECORDED_WITHOUT_EVIDENCE");
  });
  it("document amounts are entered by the owner only", () => {
    const j = fixture();
    j.documents[0].entered_by = "claude";
    expect(codes(j)).toContain("AMOUNT_NOT_OWNER_ENTERED");
  });
  it("a spec change is approved by a person with a date", () => {
    const j = fixture();
    j.spec_changes[0].approved_on = null;
    j.spec_changes[1].approved_by = "owner";
    expect(codes(j)).toEqual(expect.arrayContaining(["APPROVED_WITHOUT_APPROVER", "APPROVER_ON_OPEN_CHANGE"]));
  });
  it("a material is verified only with settled rights and consent", () => {
    const j = fixture();
    Object.assign(j.materials[1], { status: "verified", verified_on: "2026-12-09", verified_by: "owner" });
    expect(codes(j)).toContain("MATERIAL_RIGHTS_INCOMPLETE");
    const k = fixture();
    Object.assign(k.materials[0], { people_in_material: "yes", person_consent: "none" });
    expect(codes(k)).toContain("MATERIAL_RIGHTS_INCOMPLETE");
  });
});

describe("rules: time is who × what", () => {
  it("customer_wait ⇔ waiting, actor matches kind", () => {
    const j = fixture();
    j.time_entries[7].purpose = "case_production";
    j.time_entries[0].actor = "claude";
    expect(codes(j)).toEqual(expect.arrayContaining(["WAIT_PURPOSE_MISMATCH", "ACTOR_KIND_MISMATCH"]));
  });
  it("AI time records its capacity pool; non-AI time has none", () => {
    const j = fixture();
    j.time_entries[3].ai_pool = null;
    j.time_entries[0].ai_runs = 2;
    expect(codes(j)).toEqual(expect.arrayContaining(["AI_POOL_MISSING", "AI_FIELDS_ON_NON_AI"]));
  });
  it("measured minutes cannot exceed the clock", () => {
    const j = fixture();
    j.time_entries[0].minutes = 90;
    expect(codes(j)).toContain("MINUTES_EXCEED_CLOCK");
  });
  it("the fictional flag follows the id", () => {
    const j = fixture();
    j.fictional = false;
    expect(codes(j)).toContain("FICTIONAL_MISMATCH");
  });
  it("row ids are unique", () => {
    const j = fixture();
    j.time_entries[1].id = "T-0001";
    expect(codes(j)).toContain("ROW_ID_DUPLICATE");
  });
});

describe("aggregate", () => {
  const s = summarizeCase(parsed());
  it("reports both axes without double counting", () => {
    expect(s.minutes.owner_bound).toEqual({ sales: 40, case_production: 165, first_time_rnd: 90, reusable_asset: 60, waiting: 0 });
    expect(s.minutes.ai_processing.case_production).toBe(47);
    expect(s.minutes.customer_wait.waiting).toBe(2880);
    expect(s.owner_hours.case_only).toBe(3.42);
    expect(s.owner_hours.all_in).toBe(5.92);
    expect(s.ai).toMatchObject({ hours: 0.78, runs: 4, cash_cost_jpy: 0 });
    expect(s.ai.by_pool).toEqual({ chatgpt_subscription: { minutes: 7, runs: 1 }, claude_subscription: { minutes: 40, runs: 3 } });
  });
  it("keeps measured and estimated apart (wait time excluded)", () => {
    expect(s.time_basis).toEqual({ measured_minutes: 242, estimated_minutes: 160, basis: "mixed" });
    expect(s.warnings).toContain("HOURS_INCLUDE_ESTIMATES");
  });
  it("cost, revenue, profit and hourly rate", () => {
    expect(s.cost_jpy).toMatchObject({ total: 440, measured: 440, estimated: 0, customer_paid: 1650 });
    expect(s.revenue_jpy).toEqual({ contracted: 50000, invoiced: 25000, received: 25000, known: true });
    expect(s.tax.consumption_tax_estimate_jpy).toBe(2272);
    expect(s.profit_jpy).toBe(22288);
    expect(s.hourly_jpy).toEqual({ case_only: 6523, all_in: 3767 });
    expect(s.revisions_used).toBe(1);
    expect(s.hearing).toEqual({ confirmed: 2, producer_proposal: 1, unconfirmed: 1 });
    expect(s.materials).toMatchObject({ verified: 1, received: 1, requested: 1, rights_incomplete: 2 });
  });
  it("no payment → no profit, no rate", () => {
    const r = parsed();
    r.payments = [];
    const t = summarizeCase(r);
    expect(t.profit_jpy).toBeNull();
    expect(t.hourly_jpy).toEqual({ case_only: null, all_in: null });
    expect(t.warnings.some((w) => w.startsWith("REVENUE_NOT_RECEIVED"))).toBe(true);
  });
  it("unknown tax treatment is flagged", () => {
    const r = parsed();
    r.tax_treatment = "unknown";
    const t = summarizeCase(r);
    expect(t.profit_jpy).toBe(24560);
    expect(t.warnings.some((w) => w.startsWith("TAX_TREATMENT_UNKNOWN"))).toBe(true);
  });
  it("totals recompute the rate", () => {
    const all = summarizeAll([parsed()]);
    expect(all).toMatchObject({ cases: 1, cases_with_revenue: 1, profit_jpy_cases_with_revenue: 22288, hourly_jpy_case_only: 6517 });
  });
});

describe("learnings", () => {
  it("exports only the anonymised summary, month only", () => {
    expect(publicLearnings(parsed())).toEqual([{ pseudonym: "F-bakery-1", trade: "bakery", area: "materials", recorded_on: "2026-12", summary: expect.stringContaining("素材の受け取り") }]);
  });
  it("catches names, contacts and amounts", () => {
    const r = parsed();
    expect(leaksIn("こむぎ堂さんの件", r).map((l) => l.code)).toContain("CASE_TITLE");
    expect(leaksIn("連絡は 052-123-4567 へ", r).map((l) => l.code)).toContain("PHONE");
    expect(leaksIn("見積は 50,000 円", r).map((l) => l.code)).toContain("YEN_AMOUNT");
    expect(leaksIn("https://example.jp を参照", r).map((l) => l.code)).toContain("URL");
    const j = fixture();
    j.improvement_notes[0].public_summary = "こむぎ堂の写真が遅れた";
    expect(codes(j)).toContain("LEARNING_NOT_ANONYMOUS");
  });
});

describe("coercion (cells and CLI values)", () => {
  const col = (t: "time_entries" | "expenses", k: string) => columnsOf(t).find((c) => c.key === k)!;
  it("reads what Excel and people type", () => {
    expect(coerce(col("time_entries", "date"), 46358)).toBe("2026-12-02");
    expect(coerce(col("time_entries", "date"), "2026/12/3")).toBe("2026-12-03");
    expect(coerce(col("time_entries", "started_at"), "2026-12-03 9:05")).toBe("2026-12-03T09:05+09:00");
    expect(coerce(col("expenses", "amount_jpy"), "1,650円")).toBe(1650);
    expect(coerce(col("expenses", "reimbursable"), "いいえ")).toBe(false);
    expect(coerce(col("time_entries", "minutes"), "  ")).toBeNull();
  });
  it("columns follow the schema (enum options included)", () => {
    expect(col("time_entries", "kind")).toMatchObject({ type: "enum", options: ["owner_bound", "ai_processing", "customer_wait"] });
    expect(columnsOf("payments").find((c) => c.key === "confirmed_by")).toMatchObject({ type: "enum", options: ["owner"] });
  });
});

describe("xlsx", () => {
  it("round-trips text, numbers, booleans, Japanese and escapes", () => {
    const buf = writeXlsx([
      { name: "表", rows: [["a [x]", "b"], ["こむぎ & <堂>", 12.5], [true, null, " lead "]], freezeHeader: true, validations: [{ col: 0, fromRow: 2, toRow: 10, list: ["x", "y"] }] },
      { name: "_meta", rows: [["k", "v"]], hidden: true },
    ]);
    const back = readXlsx(buf);
    expect(back.map((s) => [s.name, s.hidden])).toEqual([
      ["表", false],
      ["_meta", true],
    ]);
    expect(back[0].rows).toEqual([["a [x]", "b"], ["こむぎ & <堂>", 12.5], [true, null, " lead "]]);
  });
  it("is deterministic and a valid zip", () => {
    const a = writeXlsx([{ name: "s", rows: [["x"]] }]);
    const b = writeXlsx([{ name: "s", rows: [["x"]] }]);
    expect(a.equals(b)).toBe(true);
    expect([...unzip(a).keys()]).toContain("xl/workbook.xml");
  });
  it("reads shared strings and drops furigana (as Excel saves Japanese)", () => {
    // hand-built workbook in the shape Excel writes: sharedStrings with <rPh>, numeric cell, no r attributes on cells
    const files = new Map(unzip(writeXlsx([{ name: "s", rows: [["x"]] }])));
    files.set("xl/sharedStrings.xml", Buffer.from('<sst><si><r><t>こむぎ</t></r><r><t>堂</t></r><rPh sb="0" eb="1"><t>コムギ</t></rPh></si></sst>'));
    files.set("xl/worksheets/sheet1.xml", Buffer.from('<worksheet><sheetData><row r="2"><c t="s"><v>0</v></c><c><v>46359</v></c></row></sheetData></worksheet>'));
    const buf = zip([...files].map(([name, data]) => ({ name, data })));
    expect(readXlsx(buf)[0].rows).toEqual([[], ["こむぎ堂", 46359]]);
  });
  it("refuses what is not a workbook", () => {
    expect(() => readXlsx(Buffer.from("not a zip at all, definitely not"))).toThrow("XLSX_NOT_ZIP");
  });
});

describe("workbook import (JSON canonical, workbook = view + new rows)", () => {
  const sheetsOf = (r: CaseRecord) => readXlsx(writeXlsx(caseToSheets(r, summarizeCase(r))));
  const table = (sheets: SheetOut[], name: string) => sheets.find((s) => s.name === name)!;

  it("an untouched workbook changes nothing", () => {
    const r = parsed();
    const m = mergeWorkbook(r, sheetsOf(r));
    expect(m.added).toEqual({});
    expect(m.record).toEqual(r);
  });
  it("a new row without an id is appended with the next id and owner defaults", () => {
    const r = parsed();
    const sheets = sheetsOf(r);
    const t = table(sheets, "作業時間");
    const keys = t.rows[0].map((h) => /\[(\w+)\]/.exec(String(h))![1]);
    const values: Record<string, unknown> = { date: 46359, minutes: 25, kind: "owner_bound", purpose: "case_production", stage: "D5", actor: "owner", basis: "estimated" };
    t.rows.push(keys.map((k) => (values[k] ?? null) as never));
    const m = mergeWorkbook(r, sheets);
    expect(m.added).toEqual({ time_entries: ["T-0010"] });
    expect(m.record.time_entries.at(-1)).toMatchObject({ id: "T-0010", date: "2026-12-03", minutes: 25 });
    expect(validateCase({ ...m.record }).ok).toBe(true);
    const d = table(sheetsOf(r), "経費");
    const dk = d.rows[0].map((h) => /\[(\w+)\]/.exec(String(h))![1]);
    const ev: Record<string, unknown> = { date: "2026/12/11", amount_jpy: "1,100", category: "travel", paid_by: "second_root", reimbursable: "FALSE", basis: "measured" };
    d.rows.push(dk.map((k) => (ev[k] ?? null) as never));
    const all = sheetsOf(r).map((s) => (s.name === "経費" ? d : s));
    expect(mergeWorkbook(r, all).record.expenses.at(-1)).toMatchObject({ amount_jpy: 1100, entered_by: "owner", reimbursable: false });
  });
  it("an edit to an existing row is refused (or applied with acceptEdits)", () => {
    const r = parsed();
    const sheets = sheetsOf(r);
    const t = table(sheets, "作業時間");
    const minutesCol = t.rows[0].findIndex((h) => String(h).endsWith("[minutes]"));
    t.rows[1][minutesCol] = 29;
    expect(() => mergeWorkbook(r, sheets)).toThrow(/EDITED_EXISTING_ROW/);
    expect(mergeWorkbook(r, sheets, { acceptEdits: true }).edited).toEqual({ time_entries: ["T-0001"] });
  });
  it("a deleted row, an unknown id and a stale workbook are refused", () => {
    const r = parsed();
    const sheets = sheetsOf(r);
    table(sheets, "入金").rows.splice(1, 1);
    expect(() => mergeWorkbook(r, sheets)).toThrow(/ROW_REMOVED_IN_WORKBOOK/);
    const s2 = sheetsOf(r);
    const t = table(s2, "作業時間");
    t.rows[1][0] = "T-0999";
    try {
      mergeWorkbook(r, s2);
      throw new Error("not refused");
    } catch (e) {
      expect(e).toBeInstanceOf(WorkbookImportError);
      expect((e as WorkbookImportError).problems.map((p) => p.code)).toEqual(expect.arrayContaining(["UNKNOWN_ROW_ID", "ROW_REMOVED_IN_WORKBOOK"]));
    }
    const s3 = sheetsOf(r);
    table(s3, "作業時間").rows[1][table(s3, "作業時間").rows[0].findIndex((h) => String(h).endsWith("[minutes]"))] = 29;
    const newer = { ...r, revision: r.revision + 1 };
    expect(() => mergeWorkbook(newer, s3, { acceptEdits: true })).toThrow(/STALE_WORKBOOK/);
  });
  it("a workbook of another case is refused", () => {
    const r = parsed();
    expect(() => mergeWorkbook({ ...r, case_id: "CASEF-202612-002" }, sheetsOf(r))).toThrow(/WORKBOOK_CASE_MISMATCH/);
  });
});

describe("store (temporary private root)", () => {
  const NOW = "2026-12-10T00:00:00Z";
  it("refuses a root inside a git tree or under ~/sr-runs", () => {
    expect(() => assertRootAllowed(join(__dirname, "x"))).toThrow("ROOT_FORBIDDEN_GIT_TREE");
    const home = mkdtempSync(join(tmpdir(), "case-ledger-home-"));
    tmpRoots.push(home);
    mkdirSync(join(home, "sr-runs"));
    expect(() => assertRootAllowed(join(home, "sr-runs", "biz"), home)).toThrow("ROOT_FORBIDDEN_SR_RUNS");
  });
  it("create → add → stage → aggregate, private modes, sequential ids", () => {
    const root = tmpRoot();
    const a = createCase(root, { title: "架空の店 A", pseudonym: "F-a", trade: "cafe", opened_on: "2026-12-02", fictional: true, now: NOW });
    const b = createCase(root, { title: "架空の店 B", pseudonym: "F-b", trade: "cafe", opened_on: "2026-12-20", fictional: true, now: NOW });
    expect([a.record.case_id, b.record.case_id]).toEqual(["CASEF-202612-001", "CASEF-202612-002"]);
    expect(isPrivateMode(root)).toBe(true);
    expect(statSync(join(root, "cases", "CASEF-202612-001", "case.json")).mode & 0o777).toBe(0o600);
    const t = addRow(root, "CASEF-202612-001", "time_entries", { date: "2026-12-02", minutes: "30", kind: "ai_processing", purpose: "first_time_rnd", stage: "OTHER", actor: "claude", basis: "estimated", ai_pool: "claude_subscription", ai_runs: "2" }, { now: NOW });
    expect(t.rowId).toBe("T-0001");
    expect(t.record.revision).toBe(2);
    setStage(root, "CASEF-202612-001", "meeting", "2026-12-03", "owner", null, { now: NOW });
    expect(loadCase(root, "CASEF-202612-001").stage).toBe("meeting");
    expect(summarizeCase(loadCase(root, "CASEF-202612-001")).ai.runs).toBe(2);
  });
  it("an invalid row writes nothing", () => {
    const root = tmpRoot();
    createCase(root, { title: "架空の店 C", pseudonym: "F-c", trade: "salon", opened_on: "2026-12-02", fictional: true, now: NOW });
    expect(() => addRow(root, "CASEF-202612-001", "time_entries", { date: "2026-12-02", minutes: "30", kind: "ai_processing", purpose: "sales", stage: "S1", actor: "claude", basis: "estimated" })).toThrow(/AI_POOL_MISSING/);
    expect(() => addRow(root, "CASEF-202612-001", "time_entries", { bogus: "1" })).toThrow(/FIELD_UNKNOWN/);
    expect(loadCase(root, "CASEF-202612-001").revision).toBe(1);
  });
  it("a write based on an old revision is refused", () => {
    const root = tmpRoot();
    const c = createCase(root, { title: "架空の店 D", pseudonym: "F-d", trade: "builder", opened_on: "2026-12-02", fictional: true, now: NOW });
    saveCase(root, c.record, { expectRevision: 1, now: NOW });
    expect(() => saveCase(root, c.record, { expectRevision: 1, now: NOW })).toThrow("REVISION_CONFLICT");
  });
  it("to-xlsx → owner adds a row in the workbook → from-xlsx; the workbook is regenerated", () => {
    const root = tmpRoot();
    createCase(root, { title: "架空の店 E", pseudonym: "F-e", trade: "bakery", opened_on: "2026-12-02", fictional: true, now: NOW });
    const path = writeCaseWorkbook(root, "CASEF-202612-001");
    const sheets = readXlsx(readFileSync(path));
    const m = sheets.find((s) => s.name === "素材")!;
    const keys = m.rows[0].map((h) => /\[(\w+)\]/.exec(String(h))![1]);
    const v: Record<string, unknown> = { kind: "photo", description: "外観", status: "requested", requested_on: "2026-12-03", rights_holder: "customer", usage_consent: "none", people_in_material: "unknown", person_consent: "none" };
    m.rows.push(keys.map((k) => (v[k] ?? null) as never));
    const edited = join(root, "edited.xlsx");
    writeFileSync(edited, writeXlsx(sheets.map((s) => ({ name: s.name, rows: s.rows, hidden: s.hidden }))));
    const dry = importCaseWorkbook(root, "CASEF-202612-001", edited, { dryRun: true });
    expect(dry.added).toEqual({ materials: ["M-0001"] });
    expect(loadCase(root, "CASEF-202612-001").materials).toHaveLength(0);
    importCaseWorkbook(root, "CASEF-202612-001", edited, { now: NOW });
    expect(loadCase(root, "CASEF-202612-001").materials).toHaveLength(1);
    const regenerated = readXlsx(readFileSync(workbookPath(root, "CASEF-202612-001")));
    expect(regenerated.find((s) => s.name === "_meta")!.rows.find((r) => r[0] === "revision")![1]).toBe(2);
    // importing the same edited workbook again is refused: it is stale and its new row would be typed twice
    expect(() => importCaseWorkbook(root, "CASEF-202612-001", edited)).toThrow();
  });
  it("blank template has no data; a filled template becomes a new case", () => {
    const root = tmpRoot();
    const tpl = writeTemplate(root);
    const sheets = readXlsx(readFileSync(tpl));
    expect(sheets.map((s) => s.name)).toEqual(["説明", "案件", ...TABLE_NAMES.map((t) => SHEET_NAMES[t]), "_meta"]);
    for (const t of TABLE_NAMES) expect(sheets.find((s) => s.name === SHEET_NAMES[t])!.rows).toHaveLength(1);
    expect(sheets.find((s) => s.name === "_meta")!.rows.find((r) => r[0] === "case_id")![1] ?? null).toBeNull();
    const head = sheets.find((s) => s.name === "案件")!;
    const set = (k: string, v: string) => (head.rows.find((r) => String(r[0]).endsWith(`[${k}]`))![1] = v);
    set("title", "架空の店 F");
    set("pseudonym", "F-f");
    set("trade", "restaurant");
    set("opened_on", "2026/12/4");
    set("fictional", "TRUE");
    const notes = sheets.find((s) => s.name === "改善メモ")!;
    const keys = notes.rows[0].map((h) => /\[(\w+)\]/.exec(String(h))![1]);
    const v: Record<string, unknown> = { recorded_on: "2026-12-04", area: "sales", observation: "初回の連絡で返信が早かった", publishable: "FALSE" };
    notes.rows.push(keys.map((k) => (v[k] ?? null) as never));
    const filled = join(root, "filled.xlsx");
    writeFileSync(filled, writeXlsx(sheets.map((s) => ({ name: s.name, rows: s.rows, hidden: s.hidden }))));
    const r = importNewCase(root, filled, { now: NOW });
    expect(r.record.case_id).toBe("CASEF-202612-001");
    expect(r.record.improvement_notes[0]).toMatchObject({ id: "N-0001", recorded_by: "owner" });
  });
  it("CSV export: BOM, quoting, formula injection guarded", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell("=HYPERLINK()")).toBe("'=HYPERLINK()");
    expect(csvCell(-5)).toBe("-5");
    const root = tmpRoot();
    const files = exportCsv(root, [parsed()]);
    const time = readFileSync(files.find((f) => f.endsWith("time_entries.csv"))!, "utf8");
    expect(time.startsWith("﻿case_id,id,date,minutes")).toBe(true);
    expect(time.split("\r\n").filter(Boolean)).toHaveLength(10);
  });
});
