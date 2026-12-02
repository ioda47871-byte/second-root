import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { resolveActor, type OwnerGate } from "@/lib/case-ledger/actor";
import { summarizeCase } from "@/lib/case-ledger/aggregate";
import { validateCase } from "@/lib/case-ledger/check";
import { SHEET_NAMES } from "@/lib/case-ledger/columns";
import { CaseRecord, TABLE_NAMES } from "@/lib/case-ledger/schema";
import {
  addRow,
  assertRootAllowed,
  casePath,
  createCase,
  csvCell,
  ensurePool,
  exportCsv,
  importCaseWorkbook,
  importNewCase,
  initRoot,
  loadCase,
  rootModeWarning,
  appendHearingRows,
  setPrivateTerms,
  setStage,
  workbookPath,
  writeCaseWorkbook,
  writeTemplate,
} from "@/lib/case-ledger/store";
import { caseToSheets, mergeWorkbook, WorkbookImportError } from "@/lib/case-ledger/workbook";
import { readXlsx, writeXlsx, type Cell, type SheetOut } from "@/lib/case-ledger/xlsx";

const NOW = "2026-12-10T00:00:00Z";
/** Tests are trusted code: an explicit gate that accepts every owner write (the CLI's gate needs a terminal). */
const trusted: OwnerGate = () => {};
const fixture = () => JSON.parse(readFileSync(join(__dirname, "fixtures", "CASEF-202612-001.json"), "utf8"));
const parsed = () => CaseRecord.parse(fixture());

const tmpDirs: string[] = [];
function tmpRoot(): string {
  const d = mkdtempSync(join(tmpdir(), "case-ledger-test-"));
  tmpDirs.push(d);
  return join(d, "business");
}
afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
});

const sheetsOf = (r: CaseRecord) => readXlsx(writeXlsx(caseToSheets(r, summarizeCase(r))));
const table = (sheets: SheetOut[], name: string) => sheets.find((s) => s.name === name)!;
/** Append a row typed by "the owner" (values by machine key) to a table sheet. */
function typeRow(sheets: SheetOut[], name: string, values: Record<string, unknown>) {
  const t = table(sheets, name);
  const keys = t.rows[0].map((h) => /\[(\w+)\]/.exec(String(h))![1]);
  t.rows.push(keys.map((k) => (values[k] ?? null) as Cell));
}
const save = (sheets: SheetOut[], path: string) => writeFileSync(path, writeXlsx(sheets.map((s) => ({ name: s.name, rows: s.rows, hidden: s.hidden }))));
const problemCodes = (fn: () => unknown): string[] => {
  try {
    fn();
  } catch (e) {
    if (e instanceof WorkbookImportError) return e.problems.map((p) => p.code);
    if (e instanceof Error) return [e.message];
  }
  return [];
};
const fictional = (root: string, title: string, pseudonym: string) => createCase(root, { title, pseudonym, trade: "bakery", opened_on: "2026-12-02", fictional: true, actor: "owner", ownerGate: trusted, now: NOW });

describe("actor", () => {
  it("is required, never defaulted, and --by must agree with SR_LEDGER_ACTOR", () => {
    expect(() => resolveActor(undefined, undefined)).toThrow("ACTOR_REQUIRED");
    expect(() => resolveActor(undefined, "")).toThrow("ACTOR_REQUIRED");
    expect(resolveActor(undefined, "claude")).toBe("claude");
    expect(resolveActor("owner", undefined)).toBe("owner");
    expect(() => resolveActor("owner", "claude")).toThrow("ACTOR_CONFLICT");
    expect(() => resolveActor("admin", undefined)).toThrow("ACTOR_INVALID");
  });
  it("CLI rows: recorder fields come from the actor and cannot be typed", () => {
    const root = tmpRoot();
    fictional(root, "架空の店 A", "F-a");
    const note = { recorded_on: "2026-12-03", area: "sales", observation: "返信が早かった", publishable: "false" };
    expect(() => addRow(root, "CASEF-202612-001", "improvement_notes", { ...note, recorded_by: "owner" }, { actor: "claude" })).toThrow(/RECORDER_FIELD_IS_SET_BY_ACTOR/);
    const r = addRow(root, "CASEF-202612-001", "improvement_notes", note, { actor: "claude" });
    expect(r.record.improvement_notes[0].recorded_by).toBe("claude");
    expect(addRow(root, "CASEF-202612-001", "improvement_notes", note, { actor: "owner", ownerGate: trusted }).record.improvement_notes[1].recorded_by).toBe("owner");
  });
  it("actor=claude: no confirmed item, no approval, no amount, no payment, no verification", () => {
    const root = tmpRoot();
    fictional(root, "架空の店 B", "F-b");
    const id = "CASEF-202612-001";
    const by = { actor: "claude" as const };
    expect(() => addRow(root, id, "hearing", { recorded_on: "2026-12-03", topic: "pages", statement: "3 ページ", status: "confirmed", source: "customer_words", decided_by: "customer", decided_on: "2026-12-03", evidence_ref: null }, by)).toThrow(/CONFIRMED_BY_CLAUDE_ACTOR/);
    expect(() => addRow(root, id, "documents", { kind: "quote", status: "drafted", amount_jpy_tax_included: "50000" }, by)).toThrow(/AMOUNT_BY_CLAUDE_ACTOR/);
    expect(() => addRow(root, id, "payments", { invoice_id: "D-0001", received_on: "2026-12-03", amount_jpy: "1", method: "bank_transfer" }, by)).toThrow(/PAYMENT_BY_CLAUDE_ACTOR/);
    expect(() => addRow(root, id, "spec_changes", { requested_on: "2026-12-03", requested_by: "customer", summary: "色", scope: "unknown", status: "approved", approved_by: "customer", approved_on: "2026-12-03" }, by)).toThrow(/APPROVAL_BY_CLAUDE_ACTOR/);
    expect(() => addRow(root, id, "spec_changes", { requested_on: "2026-12-03", requested_by: "customer", summary: "色", scope: "in_scope", status: "proposed" }, by)).toThrow(/CONTRACT_JUDGEMENT_WITHOUT_EVIDENCE/);
    expect(() =>
      addRow(root, id, "materials", { kind: "photo", description: "外観", status: "verified", received_on: "2026-12-03", verified_on: "2026-12-03", verified_by: "owner", rights_holder: "customer", usage_consent: "written", people_in_material: "no", person_consent: "not_needed" }, by),
    ).toThrow(/VERIFIED_BY_CLAUDE_ACTOR/);
    expect(loadCase(root, id).revision).toBe(1);
  });
  it("Claude's evidence refs must exist under the case folder", () => {
    const root = tmpRoot();
    fictional(root, "架空の店 C", "F-c");
    const id = "CASEF-202612-001";
    const exp = { date: "2026-12-03", amount_jpy: "440", category: "transfer_fee", paid_by: "second_root", reimbursable: "false", basis: "measured", receipt_ref: "files/fee.pdf" };
    expect(() => addRow(root, id, "expenses", exp, { actor: "claude" })).toThrow(/EVIDENCE_FILE_MISSING/);
    writeFileSync(join(root, "cases", id, "files", "fee.pdf"), "fictional");
    expect(addRow(root, id, "expenses", exp, { actor: "claude" }).rowId).toBe("E-0001");
  });
});

describe("workbook import (JSON canonical, workbook = view + new rows)", () => {
  it("an untouched workbook changes nothing", () => {
    const r = parsed();
    const m = mergeWorkbook(r, sheetsOf(r), { actor: "owner" });
    expect(m.added).toEqual({});
    expect(m.record).toEqual(r);
  });
  it("a new row without an id is appended with the next id; recorder = the actor", () => {
    const r = parsed();
    const sheets = sheetsOf(r);
    typeRow(sheets, "作業時間", { date: 46359, minutes: 25, kind: "owner_bound", purpose: "case_production", stage: "D5", actor: "owner", basis: "estimated" });
    typeRow(sheets, "経費", { date: "2026/12/11", amount_jpy: "1,100", category: "travel", paid_by: "second_root", reimbursable: "FALSE", basis: "estimated" });
    const m = mergeWorkbook(r, sheets, { actor: "owner" });
    expect(m.added).toEqual({ time_entries: ["T-0010"], expenses: ["E-0003"] });
    expect(m.record.time_entries.at(-1)).toMatchObject({ id: "T-0010", date: "2026-12-03", minutes: 25 });
    expect(m.record.expenses.at(-1)).toMatchObject({ amount_jpy: 1100, entered_by: "owner", reimbursable: false });
    expect(validateCase(m.record).ok).toBe(true);
    expect(mergeWorkbook(r, sheets, { actor: "claude" }).record.expenses.at(-1)!.entered_by).toBe("claude");
  });
  it("probe: a blank entered_by with an amount, imported by actor=claude, is refused", () => {
    const r = parsed();
    const sheets = sheetsOf(r);
    typeRow(sheets, "書類", { kind: "quote", status: "drafted", amount_jpy_tax_included: 50000 });
    expect(problemCodes(() => mergeWorkbook(r, sheets, { actor: "claude" }))).toContain("AMOUNT_BY_CLAUDE_ACTOR");
    typeRow(sheets, "ヒアリング", { recorded_on: "2026-12-11", topic: "pages", statement: "4 ページ", status: "confirmed", source: "customer_words", decided_by: "customer", decided_on: "2026-12-11" });
    expect(problemCodes(() => mergeWorkbook(r, sheets, { actor: "claude" }))).toEqual(expect.arrayContaining(["AMOUNT_BY_CLAUDE_ACTOR", "CONFIRMED_BY_CLAUDE_ACTOR"]));
  });
  it("a recorder typed as someone else than the actor is refused", () => {
    const r = parsed();
    const sheets = sheetsOf(r);
    typeRow(sheets, "改善メモ", { recorded_on: "2026-12-11", area: "sales", observation: "x", publishable: "FALSE", recorded_by: "owner" });
    expect(problemCodes(() => mergeWorkbook(r, sheets, { actor: "claude" }))).toContain("RECORDER_OVERRIDE");
  });
  it("an edit to an existing row is refused; applied only with acceptEdits by the owner", () => {
    const r = parsed();
    const sheets = sheetsOf(r);
    const t = table(sheets, "作業時間");
    t.rows[1][t.rows[0].findIndex((h) => String(h).endsWith("[minutes]"))] = 29;
    expect(problemCodes(() => mergeWorkbook(r, sheets, { actor: "owner" }))).toContain("EDITED_EXISTING_ROW");
    expect(mergeWorkbook(r, sheets, { actor: "owner", acceptEdits: true }).edited).toEqual({ time_entries: [{ id: "T-0001", recorder_was: null }] });
    expect(problemCodes(() => mergeWorkbook(r, sheets, { actor: "claude", acceptEdits: true }))).toContain("ACCEPT_EDITS_BY_CLAUDE_ACTOR");
  });
  it("a deleted row, an unknown id, a stale edit and another case's workbook are refused", () => {
    const r = parsed();
    const sheets = sheetsOf(r);
    table(sheets, "入金").rows.splice(1, 1);
    expect(problemCodes(() => mergeWorkbook(r, sheets, { actor: "owner" }))).toContain("ROW_REMOVED_IN_WORKBOOK");
    // a new row in another sheet is listed as not imported, with the paste step (not an edit)
    typeRow(sheets, "改善メモ", { recorded_on: "2026-12-11", area: "sales", observation: "x", publishable: "FALSE" });
    expect(() => mergeWorkbook(r, sheets, { actor: "owner" })).toThrow(/NOT_IMPORTED@改善メモ:4.*paste the rows listed above/);
    const s2 = sheetsOf(r);
    table(s2, "作業時間").rows[1][0] = "T-0999";
    expect(problemCodes(() => mergeWorkbook(r, s2, { actor: "owner" }))).toEqual(expect.arrayContaining(["UNKNOWN_ROW_ID", "ROW_REMOVED_IN_WORKBOOK"]));
    const s3 = sheetsOf(r);
    const t = table(s3, "作業時間");
    t.rows[1][t.rows[0].findIndex((h) => String(h).endsWith("[minutes]"))] = 29;
    expect(problemCodes(() => mergeWorkbook({ ...r, revision: r.revision + 1 }, s3, { actor: "owner", acceptEdits: true }))).toContain("STALE_WORKBOOK");
    expect(problemCodes(() => mergeWorkbook({ ...r, case_id: "CASEF-202612-002" }, sheetsOf(r), { actor: "owner" }))).toContain("WORKBOOK_CASE_MISMATCH");
  });
});

describe("store (temporary private root)", () => {
  it("refuses $HOME, a git tree and ~/sr-runs; to-xlsx --out is checked too", () => {
    expect(() => assertRootAllowed(join(__dirname, "x"))).toThrow("ROOT_FORBIDDEN_GIT_TREE");
    expect(() => assertRootAllowed(homedir())).toThrow("ROOT_FORBIDDEN_HOME");
    const home = mkdtempSync(join(tmpdir(), "case-ledger-home-"));
    tmpDirs.push(home);
    mkdirSync(join(home, "sr-runs"));
    expect(() => assertRootAllowed(join(home, "sr-runs", "biz"), home)).toThrow("ROOT_FORBIDDEN_SR_RUNS");
    const root = tmpRoot();
    fictional(root, "架空の店 D", "F-d");
    expect(() => writeCaseWorkbook(root, "CASEF-202612-001", join(__dirname, "leak.xlsx"))).toThrow("ROOT_FORBIDDEN_GIT_TREE");
    expect(existsSync(join(__dirname, "leak.xlsx"))).toBe(false);
  });
  it("does not chmod a root the owner made", () => {
    const root = tmpRoot();
    mkdirSync(root, { mode: 0o750 });
    chmodSync(root, 0o750);
    initRoot(root);
    expect(statSync(root).mode & 0o777).toBe(0o750);
    expect(statSync(join(root, "cases")).mode & 0o777).toBe(0o700);
    expect(rootModeWarning(root)).toMatch(/ROOT_MODE_OPEN/);
    chmodSync(root, 0o700);
    expect(rootModeWarning(root)).toBeNull();
  });
  it("create → add → stage → aggregate, private modes, sequential ids", () => {
    const root = tmpRoot();
    const a = fictional(root, "架空の店 E", "F-e");
    const b = createCase(root, { title: "架空の店 F", pseudonym: "F-f", trade: "cafe", opened_on: "2026-12-20", fictional: true, actor: "owner", ownerGate: trusted, now: NOW });
    expect([a.record.case_id, b.record.case_id]).toEqual(["CASEF-202612-001", "CASEF-202612-002"]);
    expect(statSync(root).mode & 0o777).toBe(0o700);
    expect(statSync(casePath(root, "CASEF-202612-001")).mode & 0o777).toBe(0o600);
    const t = addRow(root, "CASEF-202612-001", "time_entries", { date: "2026-12-02", minutes: "30", kind: "ai_processing", purpose: "first_time_rnd", stage: "OTHER", actor: "claude", basis: "estimated", ai_pool: "claude_subscription", ai_runs: "2" }, { actor: "claude", now: NOW });
    expect(t.rowId).toBe("T-0001");
    expect(t.record.revision).toBe(2);
    expect(() => setStage(root, "CASEF-202612-001", "contracted", "2026-12-03", "claude", null)).toThrow("STAGE_BY_CLAUDE_ACTOR");
    setStage(root, "CASEF-202612-001", "meeting", "2026-12-03", "owner", null, { now: NOW, ownerGate: trusted });
    expect(loadCase(root, "CASEF-202612-001").stage_history.at(-1)).toMatchObject({ stage: "meeting", by: "owner" });
    expect(summarizeCase(loadCase(root, "CASEF-202612-001")).ai.runs).toBe(2);
  });
  it("the month's sales pool is created once and takes sales time", () => {
    const root = tmpRoot();
    const p = ensurePool(root, "2026-12", { fictional: true, actor: "owner", ownerGate: trusted, now: NOW });
    expect(p.case_id).toBe("CASEF-POOL-202612");
    expect(ensurePool(root, "2026-12", { fictional: true, actor: "owner", ownerGate: trusted, now: NOW }).revision).toBe(1);
    addRow(root, p.case_id, "time_entries", { date: "2026-12-02", minutes: "20", kind: "owner_bound", purpose: "sales", stage: "S1", actor: "owner", basis: "estimated" }, { actor: "owner", ownerGate: trusted, now: NOW });
    expect(() => addRow(root, p.case_id, "time_entries", { date: "2026-12-02", minutes: "20", kind: "owner_bound", purpose: "case_production", stage: "D1", actor: "owner", basis: "estimated" }, { actor: "owner", ownerGate: trusted })).toThrow(/POOL_PURPOSE_NOT_SALES/);
    expect(fictional(root, "架空の店 G", "F-g").record.case_id).toBe("CASEF-202612-001");
  });
  it("an invalid row writes nothing; a write based on an old revision is refused", () => {
    const root = tmpRoot();
    const c = fictional(root, "架空の店 H", "F-h");
    expect(() => addRow(root, "CASEF-202612-001", "time_entries", { date: "2026-12-02", minutes: "30", kind: "ai_processing", purpose: "sales", stage: "S1", actor: "claude", basis: "estimated", ai_pool: "claude_subscription" }, { actor: "owner", ownerGate: trusted })).toThrow(/AI_RUNS_MISSING/);
    expect(() => addRow(root, "CASEF-202612-001", "time_entries", { bogus: "1" }, { actor: "owner", ownerGate: trusted })).toThrow(/FIELD_UNKNOWN/);
    expect(loadCase(root, "CASEF-202612-001").revision).toBe(1);
    expect(c.record.revision).toBe(1);
    expect(() => appendHearingRows(root, "CASEF-202612-001", [], { actor: "claude", expectRevision: 0, now: NOW })).toThrow("REVISION_CONFLICT");
  });
  it("a held lock is CASE_LOCKED and names the lock file", () => {
    const root = tmpRoot();
    fictional(root, "架空の店 I", "F-i");
    const lock = `${casePath(root, "CASEF-202612-001")}.lock`;
    writeFileSync(lock, "pid=999999 at=2026-12-10T00:00:00Z\n");
    expect(() => setStage(root, "CASEF-202612-001", "meeting", "2026-12-03", "owner", null, { ownerGate: trusted })).toThrow(/CASE_LOCKED.*\.lock.*pid=999999/);
    unlinkSync(lock);
    expect(setStage(root, "CASEF-202612-001", "meeting", "2026-12-03", "owner", null, { ownerGate: trusted }).record.stage).toBe("meeting");
  });
  it("to-xlsx → CLI add → owner adds a row in the (now stale) workbook → import keeps both", () => {
    const root = tmpRoot();
    fictional(root, "架空の店 J", "F-j");
    const id = "CASEF-202612-001";
    const path = writeCaseWorkbook(root, id);
    const sheets = readXlsx(readFileSync(path));
    addRow(root, id, "time_entries", { date: "2026-12-03", minutes: "15", kind: "owner_bound", purpose: "sales", stage: "S2", actor: "owner", basis: "estimated" }, { actor: "claude", now: NOW });
    typeRow(sheets, "作業時間", { date: "2026-12-04", minutes: 40, kind: "owner_bound", purpose: "case_production", stage: "D1", actor: "owner", basis: "estimated" });
    typeRow(sheets, "素材", { kind: "photo", description: "外観", status: "requested", requested_on: "2026-12-03", rights_holder: "customer", usage_consent: "none", people_in_material: "unknown", person_consent: "none" });
    const edited = join(root, "edited.xlsx");
    save(sheets, edited);
    const dry = importCaseWorkbook(root, id, edited, { actor: "owner", ownerGate: trusted, dryRun: true });
    expect(dry.added).toEqual({ time_entries: ["T-0002"], materials: ["M-0001"] });
    expect(loadCase(root, id).materials).toHaveLength(0);
    const res = importCaseWorkbook(root, id, edited, { actor: "owner", ownerGate: trusted, now: NOW });
    expect(res.stale).toBe(true);
    expect(res.workbookError).toBeNull();
    const after = loadCase(root, id);
    expect(after.time_entries.map((t) => [t.id, t.minutes])).toEqual([
      ["T-0001", 15],
      ["T-0002", 40],
    ]);
    expect(after.imports).toHaveLength(1);
    const regenerated = readXlsx(readFileSync(workbookPath(root, id)));
    expect(regenerated.find((s) => s.name === "_meta")!.rows.find((r) => r[0] === "revision")![1]).toBe(after.revision);
    // the same workbook a second time takes nothing twice
    const again = importCaseWorkbook(root, id, edited, { actor: "owner", ownerGate: trusted });
    expect(again).toMatchObject({ unchanged: true, skipped: 2 });
    expect(loadCase(root, id).revision).toBe(after.revision);
  });
  it("import → add a row in the SAME workbook → import again: the new row is added exactly once", () => {
    const root = tmpRoot();
    fictional(root, "架空の店 M", "F-m");
    const id = "CASEF-202612-001";
    const sheets = readXlsx(readFileSync(writeCaseWorkbook(root, id)));
    const note = (observation: string) => ({ recorded_on: "2026-12-04", area: "sales", observation, publishable: "FALSE" });
    typeRow(sheets, "改善メモ", note("一つ目"));
    const file = join(root, "open-in-excel.xlsx");
    save(sheets, file);
    expect(importCaseWorkbook(root, id, file, { actor: "owner", ownerGate: trusted, now: NOW }).added).toEqual({ improvement_notes: ["N-0001"] });
    typeRow(sheets, "改善メモ", note("二つ目"));
    save(sheets, file);
    const second = importCaseWorkbook(root, id, file, { actor: "owner", ownerGate: trusted, now: NOW });
    expect(second).toMatchObject({ added: { improvement_notes: ["N-0002"] }, skipped: 1 });
    expect(loadCase(root, id).improvement_notes.map((n) => n.observation)).toEqual(["一つ目", "二つ目"]);
    expect(loadCase(root, id).imports.map((i) => i.added)).toEqual([["N-0001"], ["N-0002"]]);
    // changing an already-imported row in that same file is a conflict that names the row and the next step
    table(sheets, "改善メモ").rows[1][table(sheets, "改善メモ").rows[0].findIndex((h) => String(h).endsWith("[observation]"))] = "書き換え";
    save(sheets, file);
    let message = "";
    try {
      importCaseWorkbook(root, id, file, { actor: "owner", ownerGate: trusted });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/REIMPORTED_ROWS_MISSING@改善メモ:0\(N-0001\).*NOT_IMPORTED_POSSIBLE_EDIT@改善メモ:2\(possible edit of N-0001\).*close Excel, run to-xlsx.*--accept-edits/);
  });
  it("probe: an imported amount changed in place (50 → 51) is labelled a possible edit, with --accept-edits as the next step", () => {
    const root = tmpRoot();
    fictional(root, "架空の店 S", "F-s");
    const id = "CASEF-202612-001";
    const sheets = readXlsx(readFileSync(writeCaseWorkbook(root, id)));
    typeRow(sheets, "経費", { date: "2026-12-04", amount_jpy: 50, category: "other", paid_by: "second_root", reimbursable: "FALSE", basis: "estimated" });
    const file = join(root, "open.xlsx");
    save(sheets, file);
    expect(importCaseWorkbook(root, id, file, { actor: "owner", ownerGate: trusted, now: NOW }).added).toEqual({ expenses: ["E-0001"] });
    const e = table(sheets, "経費");
    e.rows[1][e.rows[0].findIndex((h) => String(h).endsWith("[amount_jpy]"))] = 51;
    save(sheets, file);
    let message = "";
    try {
      importCaseWorkbook(root, id, file, { actor: "owner", ownerGate: trusted });
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain("REIMPORTED_ROWS_MISSING@経費:0(E-0001)");
    expect(message).toContain("NOT_IMPORTED_POSSIBLE_EDIT@経費:2(possible edit of E-0001)");
    expect(message).toMatch(/--accept-edits/);
    expect(message).not.toMatch(/paste the rows listed above/);
    expect(loadCase(root, id).expenses.map((x) => x.amount_jpy)).toEqual([50]);
  });
  describe("possible edits are paired one-to-one; other new rows stay NOT_IMPORTED", () => {
    const expense = (amount: number, extra: Record<string, unknown> = {}) => ({ date: "2026-12-04", amount_jpy: amount, category: "other", paid_by: "second_root", reimbursable: "FALSE", basis: "estimated", ...extra });
    /** A case whose workbook already imported one expense of 50 yen; returns the still-open workbook and its file. */
    function imported50(title: string, pseudonym: string) {
      const root = tmpRoot();
      fictional(root, title, pseudonym);
      const id = "CASEF-202612-001";
      const sheets = readXlsx(readFileSync(writeCaseWorkbook(root, id)));
      typeRow(sheets, "経費", expense(50));
      const file = join(root, "open.xlsx");
      save(sheets, file);
      importCaseWorkbook(root, id, file, { actor: "owner", ownerGate: trusted, now: NOW });
      const refusal = () => {
        save(sheets, file);
        try {
          importCaseWorkbook(root, id, file, { actor: "owner", ownerGate: trusted });
        } catch (e) {
          return (e as Error).message;
        }
        return "";
      };
      return { root, id, sheets, refusal };
    }
    const amountCol = (sheets: SheetOut[]) => table(sheets, "経費").rows[0].findIndex((h) => String(h).endsWith("[amount_jpy]"));

    it("(a) 50 → 51 plus a new 999 row: only 51 is a possible edit, 999 is NOT_IMPORTED, both steps printed", () => {
      const { sheets, refusal } = imported50("架空の店 T", "F-t");
      table(sheets, "経費").rows[1][amountCol(sheets)] = 51;
      typeRow(sheets, "経費", expense(999, { date: "2026-12-05" }));
      const m = refusal();
      expect(m).toContain("NOT_IMPORTED_POSSIBLE_EDIT@経費:2(possible edit of E-0001)");
      expect(m).toContain("NOT_IMPORTED@経費:3");
      expect(m).not.toContain("NOT_IMPORTED_POSSIBLE_EDIT@経費:3");
      expect(m).toMatch(/\(1\).*--accept-edits.*\(2\) paste the rows marked NOT_IMPORTED/);
    });
    it("(b) an edit in one sheet and a new row in another: both steps printed", () => {
      const { sheets, refusal } = imported50("架空の店 U", "F-u");
      table(sheets, "経費").rows[1][amountCol(sheets)] = 51;
      typeRow(sheets, "改善メモ", { recorded_on: "2026-12-05", area: "sales", observation: "別のシートの新しい行", publishable: "FALSE" });
      const m = refusal();
      expect(m).toContain("NOT_IMPORTED_POSSIBLE_EDIT@経費:2(possible edit of E-0001)");
      expect(m).toContain("NOT_IMPORTED@改善メモ:2");
      expect(m).toMatch(/\(1\).*--accept-edits.*\(2\) paste the rows marked NOT_IMPORTED/);
    });
    it("(c) the 50 row deleted and an unrelated row added (999, travel, another date): NOT_IMPORTED, not a possible edit", () => {
      const { sheets, refusal } = imported50("架空の店 V", "F-v");
      table(sheets, "経費").rows.splice(1, 1);
      typeRow(sheets, "経費", expense(999, { category: "travel", date: "2026-12-06" }));
      const m = refusal();
      expect(m).toContain("REIMPORTED_ROWS_MISSING@経費:0(E-0001)");
      expect(m).toContain("NOT_IMPORTED@経費:2");
      expect(m).not.toContain("POSSIBLE_EDIT");
      expect(m).toMatch(/paste the rows listed above/);
    });
  });
  it("re-import matches by content: a row inserted above the imported ones, and a sort, are fine", () => {
    const root = tmpRoot();
    fictional(root, "架空の店 P", "F-p");
    const id = "CASEF-202612-001";
    const sheets = readXlsx(readFileSync(writeCaseWorkbook(root, id)));
    const note = (observation: string) => ({ recorded_on: "2026-12-04", area: "sales", observation, publishable: "FALSE" });
    typeRow(sheets, "改善メモ", note("あ"));
    typeRow(sheets, "改善メモ", note("い"));
    const file = join(root, "open.xlsx");
    save(sheets, file);
    importCaseWorkbook(root, id, file, { actor: "owner", ownerGate: trusted, now: NOW });
    // insert a new row ABOVE the two imported ones
    const n = table(sheets, "改善メモ");
    typeRow(sheets, "改善メモ", note("う"));
    n.rows.splice(1, 0, n.rows.pop()!);
    save(sheets, file);
    expect(importCaseWorkbook(root, id, file, { actor: "owner", ownerGate: trusted, now: NOW })).toMatchObject({ added: { improvement_notes: ["N-0003"] }, skipped: 2 });
    // sort the rows (reverse): nothing new, nothing refused
    n.rows.splice(1, n.rows.length - 1, ...n.rows.slice(1).reverse());
    save(sheets, file);
    expect(importCaseWorkbook(root, id, file, { actor: "owner", ownerGate: trusted, now: NOW })).toMatchObject({ unchanged: true, skipped: 3 });
    expect(loadCase(root, id).improvement_notes.map((x) => x.observation)).toEqual(["あ", "い", "う"]);
  });
  it("private terms: a real case needs one at creation; only the owner edits them; the probe is caught once set", () => {
    const root = tmpRoot();
    const real = { title: "架空の実案件扱い", pseudonym: "P2612-a", trade: "bakery", opened_on: "2026-12-02", actor: "owner" as const, ownerGate: trusted, now: NOW };
    expect(() => createCase(root, real)).toThrow(/PRIVATE_TERMS_EMPTY/);
    const c = fictional(root, "架空の店 Q", "F-q");
    // fictional: shown by validate only, not after every write
    expect(c.warnings.map((w) => w.code)).not.toContain("PRIVATE_TERMS_EMPTY");
    expect(validateCase(loadCase(root, c.record.case_id)).warnings.map((w) => w.code)).toContain("PRIVATE_TERMS_EMPTY");
    const id = c.record.case_id;
    const learning = { recorded_on: "2026-12-04", area: "materials", observation: "待ち", public_summary: "こむぎ堂では待ちが出た", publishable: "true" };
    expect(addRow(root, id, "improvement_notes", learning, { actor: "owner", ownerGate: trusted, now: NOW }).rowId).toBe("N-0001");
    expect(() => setPrivateTerms(root, id, { add: ["こむぎ堂"] }, "claude")).toThrow("TERMS_BY_CLAUDE_ACTOR");
    // the term cannot be added while a publishable learning already contains it: the owner fixes the learning first
    expect(() => setPrivateTerms(root, id, { add: ["こむぎ堂"] }, "owner", { ownerGate: trusted })).toThrow(/LEARNING_NOT_ANONYMOUS/);
    const other = fictional(root, "架空の店 R", "F-r");
    expect(setPrivateTerms(root, other.record.case_id, { add: ["こむぎ堂"] }, "owner", { now: NOW, ownerGate: trusted }).record.private_terms).toEqual(["こむぎ堂"]);
    expect(() => addRow(root, other.record.case_id, "improvement_notes", learning, { actor: "owner", ownerGate: trusted })).toThrow(/LEARNING_NOT_ANONYMOUS/);
    expect(() => setPrivateTerms(root, other.record.case_id, { remove: ["無い語"] }, "owner", { ownerGate: trusted })).toThrow("TERM_NOT_FOUND");
    expect(createCase(root, { ...real, private_terms: ["こむぎ堂"] }).record.case_id).toBe("CASE-202612-001");
  });
  it("a new row equal to one added since the workbook was made is flagged POSSIBLE_DUPLICATE_ROW", () => {
    const root = tmpRoot();
    fictional(root, "架空の店 N", "F-n");
    const id = "CASEF-202612-001";
    const sheets = readXlsx(readFileSync(writeCaseWorkbook(root, id)));
    const t = { date: "2026-12-03", minutes: "15", kind: "owner_bound", purpose: "sales", stage: "S2", actor: "owner", basis: "estimated" };
    addRow(root, id, "time_entries", t, { actor: "owner", ownerGate: trusted, now: NOW });
    typeRow(sheets, "作業時間", { ...t, minutes: 15 });
    const file = join(root, "dup.xlsx");
    save(sheets, file);
    const r = importCaseWorkbook(root, id, file, { actor: "owner", ownerGate: trusted, now: NOW });
    expect(r.warnings.map((w) => [w.code, w.message])).toContainEqual(["POSSIBLE_DUPLICATE_ROW", "T-0001"]);
  });
  it("an owner's accepted edit keeps the original recorder in the import record", () => {
    const root = tmpRoot();
    fictional(root, "架空の店 O", "F-o");
    const id = "CASEF-202612-001";
    addRow(root, id, "improvement_notes", { recorded_on: "2026-12-03", area: "sales", observation: "元の文", publishable: "false" }, { actor: "claude", now: NOW });
    const sheets = readXlsx(readFileSync(writeCaseWorkbook(root, id)));
    const n = table(sheets, "改善メモ");
    n.rows[1][n.rows[0].findIndex((h) => String(h).endsWith("[observation]"))] = "直した文";
    const file = join(root, "edit.xlsx");
    save(sheets, file);
    importCaseWorkbook(root, id, file, { actor: "owner", ownerGate: trusted, acceptEdits: true, now: NOW });
    const rec = loadCase(root, id);
    expect(rec.improvement_notes[0]).toMatchObject({ observation: "直した文", recorded_by: "owner" });
    expect(rec.imports[0].edited).toEqual([{ id: "N-0001", recorder_was: "claude" }]);
  });
  it("a no-change import writes nothing; a failed workbook regeneration is reported, the JSON is saved", () => {
    const root = tmpRoot();
    fictional(root, "架空の店 K", "F-k");
    const id = "CASEF-202612-001";
    const path = writeCaseWorkbook(root, id);
    const res = importCaseWorkbook(root, id, path, { actor: "owner", ownerGate: trusted });
    expect(res.unchanged).toBe(true);
    expect(loadCase(root, id).revision).toBe(1);
    const sheets = readXlsx(readFileSync(path));
    typeRow(sheets, "改善メモ", { recorded_on: "2026-12-04", area: "sales", observation: "x", publishable: "FALSE" });
    const edited = join(root, "edited.xlsx");
    save(sheets, edited);
    unlinkSync(path);
    mkdirSync(path); // case.xlsx is now a directory: regeneration fails after the save
    const r2 = importCaseWorkbook(root, id, edited, { actor: "owner", ownerGate: trusted, now: NOW });
    expect(r2.workbookError).not.toBeNull();
    expect(loadCase(root, id).improvement_notes).toHaveLength(1);
  });
  it("blank template has no data; a filled template becomes a new case, once", () => {
    const root = tmpRoot();
    const tpl = writeTemplate(root);
    const sheets = readXlsx(readFileSync(tpl));
    expect(sheets.map((s) => s.name)).toEqual(["説明", "案件", ...TABLE_NAMES.map((t) => SHEET_NAMES[t]), "_meta"]);
    for (const t of TABLE_NAMES) expect(table(sheets, SHEET_NAMES[t]).rows).toHaveLength(1);
    expect(table(sheets, "_meta").rows.find((r) => r[0] === "case_id")![1] ?? null).toBeNull();
    const head = table(sheets, "案件");
    const set = (k: string, v: string) => (head.rows.find((r) => String(r[0]).endsWith(`[${k}]`))![1] = v);
    set("title", "架空の店 L");
    set("pseudonym", "F-l");
    set("trade", "restaurant");
    set("opened_on", "2026/12/4");
    set("fictional", "TRUE");
    set("private_terms", "架空の店 L; 山田");
    typeRow(sheets, "改善メモ", { recorded_on: "2026-12-04", area: "sales", observation: "初回の連絡で返信が早かった", publishable: "FALSE" });
    const filled = join(root, "filled.xlsx");
    save(sheets, filled);
    const r = importNewCase(root, filled, { actor: "owner", ownerGate: trusted, now: NOW });
    expect(r.record.case_id).toBe("CASEF-202612-001");
    expect(r.record.private_terms).toEqual(["架空の店 L", "山田"]);
    expect(r.record.links.source_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(r.record.improvement_notes[0]).toMatchObject({ id: "N-0001", recorded_by: "owner" });
    expect(() => importNewCase(root, filled, { actor: "owner", ownerGate: trusted, now: NOW })).toThrow(/IMPORT_NEW_REPEATED/);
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
