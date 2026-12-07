import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { OwnerAction, OwnerGate } from "@/lib/case-ledger/actor";
import { validateCase } from "@/lib/case-ledger/check";
import { addRow, appendHearingRows, casePath, createCase, ensurePool, importCaseWorkbook, loadCase, writeCaseWorkbook } from "@/lib/case-ledger/store";
import { readXlsx, writeXlsx } from "@/lib/case-ledger/xlsx";
import { HearingError, nextQuestions } from "@/lib/hearing/engine";
import { hearingPath, loadHearing, recordAnswer, startHearing, syncLedger, writeRequestMessage, writeSpec } from "@/lib/hearing/store";
import { atomicWritePrivate, withPrivateLock } from "@/lib/private-store/fs";
import { FICTIONAL_AUTO_ANSWERS, FICTIONAL_CASE_ID } from "./fixtures/fictional-auto";

const NOW = "2026-12-03T10:00:00Z";
/** An explicit trusted gate (unit tests only): records what it was asked and lets the write through. */
function trustedGate() {
  const calls: { caseId: string; actions: OwnerAction[] }[] = [];
  const gate: OwnerGate = (caseId, actions) => {
    calls.push({ caseId, actions });
  };
  return { gate, calls };
}
const { gate: trusted } = trustedGate();
const owner = { actor: "owner" as const, ownerGate: trusted };
const claude = { actor: "claude" as const };
const by = (a: "owner" | "claude") => (a === "owner" ? owner : claude);

const tmpDirs: string[] = [];
function tmpRoot(): string {
  const d = mkdtempSync(join(tmpdir(), "hearing-test-"));
  tmpDirs.push(d);
  return join(d, "business");
}
afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
});
const codes = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    const err = e as HearingError;
    return [err.code, ...(err.findings ?? []).map((f) => f.code)];
  }
  return [];
};
const autoCase = (root: string, trade = "auto") => createCase(root, { title: "架空の車の店 ホームページ（架空）", pseudonym: "F-auto-1", trade, opened_on: "2026-12-02", fictional: true, ...owner, now: NOW }).record.case_id;
const mode = (p: string) => statSync(p).mode & 0o777;
const start = (root: string, id: string, who: "owner" | "claude" = "owner") => startHearing(root, { case_id: id, trade: "automotive", on: "2026-12-03", ...by(who), now: NOW });
const fill = (root: string, id: string, list = FICTIONAL_AUTO_ANSWERS) => {
  for (const a of list) recordAnswer(root, id, a.input, { ...by(a.by), mode: "answer", now: NOW });
};

describe("hearing store (private, next to the case ledger)", () => {
  it("needs an existing ledger case of the right trade; refuses pools, git trees and a second start", () => {
    const root = tmpRoot();
    expect(codes(() => start(root, FICTIONAL_CASE_ID))).toContain("CASE_NOT_FOUND");
    const bakery = autoCase(root, "bakery");
    expect(codes(() => start(root, bakery))).toContain("TRADE_MISMATCH");
    const pool = ensurePool(root, "2026-12", { fictional: true, ...owner, now: NOW }).case_id;
    expect(codes(() => start(root, pool))).toContain("POOL_HAS_NO_HEARING");
    const id = autoCase(root);
    start(root, id, "claude");
    expect(codes(() => start(root, id))).toContain("HEARING_EXISTS");
    const inRepo = join(process.cwd(), "tmp-hearing-root-should-not-exist");
    expect(codes(() => start(inRepo, id))).toContain("ROOT_FORBIDDEN_GIT_TREE");
    expect(existsSync(inRepo)).toBe(false);
  });

  it("every owner write passes the gate: none without one, customer decisions ask for confirmation", () => {
    const root = tmpRoot();
    const id = autoCase(root);
    expect(codes(() => startHearing(root, { case_id: id, trade: "automotive", on: "2026-12-03", actor: "owner", now: NOW } as never))).toContain("OWNER_GATE_REQUIRED");
    expect(existsSync(hearingPath(root, id))).toBe(false);
    const { gate, calls } = trustedGate();
    const g = { actor: "owner" as const, ownerGate: gate };
    startHearing(root, { case_id: id, trade: "automotive", on: "2026-12-03", ...g, now: NOW });
    recordAnswer(root, id, { question_id: "common.existing_site", value: "has" }, { ...g, mode: "answer", now: NOW });
    recordAnswer(root, id, { question_id: "common.address_public", value: "full", status: "confirmed", decided_by: "customer", decided_on: "2026-12-03" }, { ...g, mode: "answer", now: NOW });
    recordAnswer(root, id, { question_id: "common.address_public", value: "city", reason: "言い直し（架空）" }, { ...g, mode: "edit", now: NOW });
    expect(calls.map((c) => c.actions.flatMap((a) => a.reasons))).toEqual([[], [], ["customer_approval"], ["customer_approval", "replaces_confirmed"]]);
    expect(calls.every((c) => c.caseId === id)).toBe(true);
    // a refusing gate writes nothing
    const refuse: OwnerGate = () => {
      throw new Error("OWNER_CONFIRMATION_MISMATCH");
    };
    const before = readFileSync(hearingPath(root, id), "utf8");
    expect(() => recordAnswer(root, id, { question_id: "common.staff_faces", value: "no", status: "confirmed", decided_by: "customer", decided_on: "2026-12-03" }, { actor: "owner", ownerGate: refuse, mode: "answer", now: NOW })).toThrow(
      "OWNER_CONFIRMATION_MISMATCH",
    );
    expect(readFileSync(hearingPath(root, id), "utf8")).toBe(before);
    // claude needs no gate but cannot record or replace a decision
    expect(codes(() => recordAnswer(root, id, { question_id: "common.staff_faces", value: "no", status: "confirmed", decided_by: "customer", decided_on: "2026-12-03" }, { ...claude, mode: "answer", now: NOW }))).toContain("CONFIRMED_BY_CLAUDE_ACTOR");
  });

  it("end to end: partial save, resume, edit with history, spec and request message files (0600 / 0700)", () => {
    const root = tmpRoot();
    const id = autoCase(root);
    start(root, id);
    const p = hearingPath(root, id);
    expect(mode(p)).toBe(0o600);
    expect(mode(join(root, "cases", id, "notes"))).toBe(0o700);
    const half = Math.floor(FICTIONAL_AUTO_ANSWERS.length / 2);
    fill(root, id, FICTIONAL_AUTO_ANSWERS.slice(0, half));
    const resumed = loadHearing(root, id);
    expect(resumed.record.answers.length).toBe(half);
    expect(nextQuestions(resumed.bank, resumed.record)[0].id).not.toBe("common.purpose");
    fill(root, id, FICTIONAL_AUTO_ANSWERS.slice(half));
    recordAnswer(root, id, { question_id: "automotive.photo_estimate", value: "both", status: "confirmed", decided_by: "customer", decided_on: "2026-12-03", reason: "フォームでも受けたい（架空）" }, { ...owner, mode: "edit", now: NOW });
    const { record } = loadHearing(root, id);
    expect(record.answers.filter((a) => a.question_id === "automotive.photo_estimate").map((a) => a.value)).toEqual(["line", "both"]);
    expect(record.revision).toBe(FICTIONAL_AUTO_ANSWERS.length + 2);
    const { spec, paths } = writeSpec(root, id, { ...claude, now: NOW });
    for (const f of paths) expect(mode(f)).toBe(0o600);
    expect(JSON.parse(readFileSync(paths[0], "utf8")).schema).toBe("sr_hearing_spec_v1");
    expect(readFileSync(paths[1], "utf8")).toContain("## 10. 制作タスク");
    expect(spec.features.map((f) => f.key)).toContain("photo_upload_form");
    const msg = writeRequestMessage(root, id, { ...claude, now: NOW });
    expect(mode(msg.path)).toBe(0o600);
    expect(msg.message).toContain("{お客様名} 様");
    // the writers take the hearing lock
    writeFileSync(`${p}.lock`, "pid=999999\n");
    expect(() => writeSpec(root, id, { ...claude, now: NOW })).toThrow(/PRIVATE_LOCKED/);
  });

  it("refuses a hand-edited record that breaks the rules", () => {
    const root = tmpRoot();
    const id = autoCase(root);
    start(root, id);
    recordAnswer(root, id, FICTIONAL_AUTO_ANSWERS[0].input, { ...owner, mode: "answer", now: NOW });
    const p = hearingPath(root, id);
    const raw = JSON.parse(readFileSync(p, "utf8"));
    raw.answers[0].recorded_by = "claude";
    writeFileSync(p, JSON.stringify(raw)); // a hand edit outside the CLI
    expect(codes(() => loadHearing(root, id))).toContain("CONFIRMED_BY_CLAUDE");
  });
});

describe("the neutral private-store helpers", () => {
  it("refuse the ledger's case.json (only the ledger store writes it)", () => {
    const root = tmpRoot();
    const id = autoCase(root);
    const cp = casePath(root, id);
    expect(() => atomicWritePrivate(cp, "{}")).toThrow(/CASE_JSON_RESERVED/);
    expect(() => withPrivateLock(cp, () => 1)).toThrow(/CASE_JSON_RESERVED/);
    expect(() => atomicWritePrivate(cp.replace("case.json", "CASE.JSON"), "{}")).toThrow(/CASE_JSON_RESERVED/);
    expect(() => atomicWritePrivate(cp.replace("case.json", "ｃａｓｅ.json"), "{}")).toThrow(/CASE_JSON_RESERVED/);
    // a stale temp file (here a symlink to elsewhere) is replaced, never followed
    const target = join(root, "cases", id, "other.txt");
    const victim = join(root, "victim.txt");
    writeFileSync(victim, "keep");
    symlinkSync(victim, `${target}.tmp-${process.pid}`);
    atomicWritePrivate(target, "new");
    expect(readFileSync(target, "utf8")).toBe("new");
    expect(readFileSync(victim, "utf8")).toBe("keep");
    expect(loadCase(root, id).case_id).toBe(id);
  });
});

describe("sync-ledger (through the ledger's gated appendHearingRows)", () => {
  it("mirrors once, supersedes on edit, leaves confirmed answers and owner rows to the owner, closes hidden answers", () => {
    const root = tmpRoot();
    const id = autoCase(root);
    start(root, id);
    fill(root, id, FICTIONAL_AUTO_ANSWERS.slice(0, 4)); // purpose(owner ✓), target(claude), existing_site(owner ✓), keep_from_site(owner ✓)
    const c = syncLedger(root, id, { ...claude, now: NOW });
    expect(c.added).toEqual(["H-0001"]);
    expect(c.skipped.map((s) => s.reason)).toEqual(["confirmed_needs_owner", "confirmed_needs_owner", "confirmed_needs_owner"]);
    const { gate, calls } = trustedGate();
    const o = syncLedger(root, id, { actor: "owner", ownerGate: gate, now: NOW });
    expect(o.added).toEqual(["H-0002", "H-0003", "H-0004"]);
    expect(calls[0].actions.map((a) => a.reasons)).toEqual([["customer_approval"], ["customer_approval"], ["customer_approval"]]);
    expect(syncLedger(root, id, { ...owner, now: NOW }).added).toEqual([]);
    // Claude edits the customer's words on a row the owner never touched: fine. On an owner row: skipped.
    recordAnswer(root, id, { question_id: "common.existing_site", value: "none", status: "unconfirmed", reason: "言い直し（架空）" }, { ...owner, mode: "edit", now: NOW });
    const c2 = syncLedger(root, id, { ...claude, now: NOW });
    expect(c2.added).toEqual([]);
    expect(c2.skipped).toEqual([
      { question_id: "common.existing_site", reason: "owner_row_needs_owner" },
      { question_id: "common.keep_from_site", reason: "owner_row_needs_owner" },
    ]);
    // the owner syncs: the edited answer supersedes its row; keep_from_site is now hidden → closing row
    const o2 = syncLedger(root, id, { ...owner, now: NOW });
    expect(o2.added).toEqual(["H-0005", "H-0006"]);
    const ledger = loadCase(root, id);
    expect(validateCase(ledger).ok).toBe(true);
    const h = new Map(ledger.hearing.map((r) => [r.id, r]));
    expect(h.get("H-0001")!.recorded_by).toBe("claude");
    expect(h.get("H-0003")!.superseded_by).toBe("H-0005");
    expect(h.get("H-0004")!.superseded_by).toBe("H-0006");
    expect(h.get("H-0006")!.statement).toContain("分岐で対象外");
    expect([...h.values()].every((r) => r.evidence_ref === "notes/hearing.json")).toBe(true);
    expect(loadHearing(root, id).record.ledger_sync.map((s) => s.kind)).toEqual(["mirror", "mirror", "mirror", "mirror", "mirror", "closed"]);
    expect(syncLedger(root, id, { ...owner, now: NOW }).added).toEqual([]);
  });

  it("the ledger API refuses non-derived rows, bad supersedes and Claude superseding an owner row; addRow refuses derived rows", () => {
    const root = tmpRoot();
    const id = autoCase(root);
    const base = { recorded_on: "2026-12-03", topic: "other", statement: "［ヒアリング common.hours］架空のメモ", status: "unconfirmed", source: "claude_draft", decided_by: null, decided_on: null, superseded_by: null };
    expect(codes(() => appendHearingRows(root, id, [{ values: { ...base, evidence_ref: null } }], { ...claude, now: NOW }))).toContain("NOT_DERIVED_ROW");
    const derived = { ...base, source: "owner_note", evidence_ref: "notes/hearing.json" };
    const first = appendHearingRows(root, id, [{ values: derived }], { ...owner, now: NOW });
    expect(first.rowIds).toEqual(["H-0001"]);
    expect(codes(() => appendHearingRows(root, id, [{ values: { ...derived, source: "claude_draft" }, supersedes: "H-0001" }], { ...claude, now: NOW }))).toContain("SUPERSEDE_OWNER_ROW_BY_CLAUDE");
    expect(codes(() => appendHearingRows(root, id, [{ values: derived, supersedes: "H-0099" }], { ...owner, now: NOW }))).toContain("SUPERSEDE_INVALID");
    expect(codes(() => appendHearingRows(root, id, [{ values: derived }], { actor: "owner", now: NOW } as never))).toContain("OWNER_GATE_REQUIRED");
    expect(codes(() => addRow(root, id, "hearing", { ...derived }, { ...owner, now: NOW }))).toContain("DERIVED_ROW_VIA_ADD");
    expect(codes(() => appendHearingRows(root, id, [{ values: { ...derived, superseded_by: "H-0001" } }], { ...owner, now: NOW }))).toContain("SUPERSEDED_BY_ON_INPUT");
    expect(codes(() => appendHearingRows(root, id, [{ values: { ...derived, statement: "前置きの無い文（架空）" } }], { ...owner, now: NOW }))).toContain("DERIVED_STATEMENT_PREFIX");
  });

  it("a mirror row cannot be edited from the workbook (DERIVED_ROW_EDIT)", () => {
    const root = tmpRoot();
    const id = autoCase(root);
    start(root, id);
    fill(root, id, FICTIONAL_AUTO_ANSWERS.slice(1, 2)); // target, claude
    syncLedger(root, id, { ...claude, now: NOW });
    const wb = writeCaseWorkbook(root, id);
    const sheets = readXlsx(readFileSync(wb));
    const sheet = sheets.find((s) => s.name === "ヒアリング")!;
    const col = sheet.rows[0].findIndex((h) => String(h).includes("[statement]"));
    sheet.rows[1][col] = "書き換えた（架空）";
    const edited = join(root, "edited.xlsx");
    writeFileSync(edited, writeXlsx(sheets.map((s) => ({ name: s.name, rows: s.rows, hidden: s.hidden }))));
    expect(codes(() => importCaseWorkbook(root, id, edited, { ...owner, acceptEdits: true, dryRun: true, now: NOW }))).toContain("DERIVED_ROW_EDIT");
    expect(codes(() => importCaseWorkbook(root, id, edited, { ...owner, acceptEdits: true, now: NOW }))).toContain("DERIVED_ROW_EDIT");
  });
});

describe("re-review fixes", () => {
  it("a revived answer is mirrored again: answer → sync → hide → sync → show → sync", () => {
    const root = tmpRoot();
    const id = autoCase(root);
    start(root, id);
    recordAnswer(root, id, { question_id: "common.existing_site", value: "has" }, { ...claude, mode: "answer", now: NOW });
    recordAnswer(root, id, { question_id: "common.keep_from_site", value: ["photos"] }, { ...claude, mode: "answer", now: NOW });
    expect(syncLedger(root, id, { ...claude, now: NOW }).added).toEqual(["H-0001", "H-0002"]);
    const flip = (v: string, why: string) => recordAnswer(root, id, { question_id: "common.existing_site", value: v, reason: why }, { ...claude, mode: "edit", now: NOW });
    flip("none", "hide（架空）");
    expect(syncLedger(root, id, { ...claude, now: NOW }).added).toEqual(["H-0003", "H-0004"]); // existing_site mirror, keep_from_site closed
    flip("has", "show（架空）");
    expect(syncLedger(root, id, { ...claude, now: NOW }).added).toEqual(["H-0005", "H-0006"]); // existing_site mirror, keep_from_site reopened
    flip("none", "hide again（架空）");
    flip("has", "show again（架空）");
    // hidden and shown again between two syncs: the reopened row already says so; only existing_site changes
    expect(syncLedger(root, id, { ...claude, now: NOW }).added).toEqual(["H-0007"]);
    const ledger = loadCase(root, id);
    expect(validateCase(ledger).ok).toBe(true);
    const h = new Map(ledger.hearing.map((r) => [r.id, r]));
    expect(h.get("H-0004")!.superseded_by).toBe("H-0006");
    expect(h.get("H-0006")!.statement).toContain("分岐で戻った回答");
    expect(h.get("H-0006")!.status).toBe("unconfirmed");
    const kinds = loadHearing(root, id).record.ledger_sync.filter((x) => x.seq === 2).map((x) => x.kind);
    expect(kinds).toEqual(["mirror", "closed", "reopened"]);
    expect(syncLedger(root, id, { ...claude, now: NOW }).added).toEqual([]);
  });

  it("hidden and shown again with no sync in between: the confirmed mirror is replaced by one open 未確認 row", () => {
    const root = tmpRoot();
    const id = autoCase(root);
    start(root, id);
    const confirmed = { status: "confirmed" as const, decided_by: "customer" as const, decided_on: "2026-12-03" };
    recordAnswer(root, id, { question_id: "common.existing_site", value: "has", ...confirmed }, { ...owner, mode: "answer", now: NOW });
    recordAnswer(root, id, { question_id: "common.keep_from_site", value: ["photos"], ...confirmed }, { ...owner, mode: "answer", now: NOW });
    expect(syncLedger(root, id, { ...owner, now: NOW }).added).toEqual(["H-0001", "H-0002"]);
    recordAnswer(root, id, { question_id: "common.existing_site", value: "none", reason: "hide（架空）" }, { ...owner, mode: "edit", now: NOW });
    recordAnswer(root, id, { question_id: "common.existing_site", value: "has", reason: "show（架空）", ...confirmed }, { ...owner, mode: "edit", now: NOW });
    const { gate, calls } = trustedGate();
    expect(syncLedger(root, id, { actor: "owner", ownerGate: gate, now: NOW }).added).toEqual(["H-0003", "H-0004"]);
    expect(calls[0].actions.some((a) => a.ref === "hearing:H-0002" && a.reasons.includes("customer_approval"))).toBe(true);
    const ledger = loadCase(root, id);
    expect(validateCase(ledger).ok).toBe(true);
    const open = ledger.hearing.filter((r) => r.statement.startsWith("［ヒアリング common.keep_from_site］") && r.superseded_by === null);
    expect(open.length).toBe(1);
    expect(open[0].status).toBe("unconfirmed");
    expect(open[0].statement).toContain("分岐で戻った回答");
    expect(loadHearing(root, id).record.ledger_sync.filter((x) => x.seq === 2).map((x) => x.kind)).toEqual(["mirror", "reopened"]);
    expect(syncLedger(root, id, { ...owner, now: NOW }).added).toEqual([]);
  });

  it("superseding a confirmed customer row asks for customer approval", () => {
    const root = tmpRoot();
    const id = autoCase(root);
    const row = { recorded_on: "2026-12-03", topic: "other", statement: "［ヒアリング common.hours］架空", status: "confirmed", source: "customer_words", decided_by: "customer", decided_on: "2026-12-03", evidence_ref: "notes/hearing.json", superseded_by: null };
    appendHearingRows(root, id, [{ values: row }], { ...owner, now: NOW });
    const { gate, calls } = trustedGate();
    appendHearingRows(root, id, [{ values: { ...row, status: "unconfirmed", decided_by: null, decided_on: null, statement: "［ヒアリング common.hours］架空（直し）" }, supersedes: "H-0001" }], { actor: "owner", ownerGate: gate, now: NOW });
    expect(calls[0].actions.map((a) => a.reasons)).toEqual([["customer_approval", "supersedes_confirmed"]]);
  });

  it("a workbook cannot add a derived row, not even in a dry run", () => {
    const root = tmpRoot();
    const id = autoCase(root);
    const wb = writeCaseWorkbook(root, id);
    const sheets = readXlsx(readFileSync(wb));
    const sheet = sheets.find((s) => s.name === "ヒアリング")!;
    const keys = sheet.rows[0].map((h) => /\[(\w+)\]/.exec(String(h))![1]);
    const values: Record<string, unknown> = { recorded_on: "2026-12-03", topic: "other", statement: "［ヒアリング common.hours］偽の写し", status: "unconfirmed", source: "owner_note", evidence_ref: "notes/hearing.json" };
    sheet.rows.push(keys.map((k) => (values[k] ?? null) as never));
    const path = join(root, "added.xlsx");
    writeFileSync(path, writeXlsx(sheets.map((s) => ({ name: s.name, rows: s.rows, hidden: s.hidden }))));
    expect(codes(() => importCaseWorkbook(root, id, path, { ...owner, dryRun: true, now: NOW }))).toContain("DERIVED_ROW_VIA_IMPORT");
    expect(codes(() => importCaseWorkbook(root, id, path, { ...owner, now: NOW }))).toContain("DERIVED_ROW_VIA_IMPORT");
  });

  it("older hearing files without ledger_sync kind still load", () => {
    const root = tmpRoot();
    const id = autoCase(root);
    start(root, id);
    recordAnswer(root, id, { question_id: "common.existing_site", value: "has" }, { ...claude, mode: "answer", now: NOW });
    syncLedger(root, id, { ...claude, now: NOW });
    const p = hearingPath(root, id);
    const raw = JSON.parse(readFileSync(p, "utf8"));
    delete raw.ledger_sync[0].kind;
    writeFileSync(p, JSON.stringify(raw));
    expect(loadHearing(root, id).record.ledger_sync[0].kind).toBe("mirror");
  });
});
