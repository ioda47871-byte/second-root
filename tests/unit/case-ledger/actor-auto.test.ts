/**
 * Limited automatic actor identification (docs/design/case-ledger-spec.md §4.5). The environment and the terminal
 * are INJECTED (env objects, ConfirmIO flags and answers); no real env mutation, no real TTY. Fictional data only.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { isClaudeSession, makeOwnerGate, OwnerConfirmationError, ownerOnlyActions, resolveActor, type ConfirmIO, type OwnerAction, type OwnerGate } from "@/lib/case-ledger/actor";
import { summarizeCase } from "@/lib/case-ledger/aggregate";
import { validateCase } from "@/lib/case-ledger/check";
import { addRow, createCase, ensurePool, importCaseWorkbook, importOwnerActions, loadCase, setPrivateTerms, setStage } from "@/lib/case-ledger/store";
import { caseToSheets, mergeWorkbook } from "@/lib/case-ledger/workbook";
import { readXlsx, writeXlsx, type Cell, type SheetOut } from "@/lib/case-ledger/xlsx";

const NOW = "2026-12-10T00:00:00Z";
const ID = "CASEF-202612-001";
/** Tests are trusted code: an explicit gate that accepts (the CLI's gate needs a terminal). */
const trusted: OwnerGate = () => {};
const tmpDirs: string[] = [];
function tmpRoot(): string {
  const d = mkdtempSync(join(tmpdir(), "case-ledger-actor-"));
  tmpDirs.push(d);
  return join(d, "business");
}
afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
});
const fictional = (root: string) => createCase(root, { title: "架空自動車工房 単体試験", pseudonym: "F-auto-unit", trade: "auto", opened_on: "2026-12-01", fictional: true, actor: "owner", ownerGate: trusted, now: NOW });

/** A scripted terminal: flags and the lines the "owner" types. */
function io(answers: Array<string | null>, tty = { stdin: true, stdout: true }): ConfirmIO & { said: string[]; asked: string[] } {
  const said: string[] = [];
  const asked: string[] = [];
  return {
    stdinIsTTY: tty.stdin,
    stdoutIsTTY: tty.stdout,
    ask: (p) => {
      asked.push(p);
      return answers.length ? answers.shift()! : null;
    },
    say: (l) => said.push(l),
    said,
    asked,
  };
}
/** A gate that records what it was asked and then refuses like a terminal-less run. */
function recordingGate(): OwnerGate & { calls: OwnerAction[][] } {
  const calls: OwnerAction[][] = [];
  const g: OwnerGate = (_, actions) => {
    calls.push(actions);
    throw new OwnerConfirmationError("OWNER_CONFIRMATION_NEEDS_TTY");
  };
  return Object.assign(g, { calls });
}
const noTty = makeOwnerGate(io([], { stdin: false, stdout: false }));
/** A terminal with nothing typed: enough for an ordinary owner write (nothing is asked). */
const tty = () => makeOwnerGate(io([]));

describe("Claude Code session → actor claude", () => {
  it("detects CLAUDECODE (any non-empty value) or CLAUDE_CODE_ENTRYPOINT", () => {
    expect(isClaudeSession({ CLAUDECODE: "1" })).toBe(true);
    expect(isClaudeSession({ CLAUDECODE: "yes" })).toBe(true);
    expect(isClaudeSession({ CLAUDE_CODE_ENTRYPOINT: "cli" })).toBe(true);
    expect(isClaudeSession({ CLAUDECODE: "" })).toBe(false);
    expect(isClaudeSession({ SR_LEDGER_ACTOR: "claude" })).toBe(false);
    expect(isClaudeSession({})).toBe(false);
  });
  it("forces claude, needs no --by, refuses an owner claim from --by or SR_LEDGER_ACTOR", () => {
    const s = { claudeSession: true };
    expect(resolveActor(undefined, undefined, s)).toBe("claude");
    expect(resolveActor("claude", undefined, s)).toBe("claude");
    expect(resolveActor(undefined, "claude", s)).toBe("claude");
    expect(() => resolveActor("owner", undefined, s)).toThrow("OWNER_CLAIM_FROM_CLAUDE_SESSION");
    expect(() => resolveActor(undefined, "owner", s)).toThrow("OWNER_CLAIM_FROM_CLAUDE_SESSION");
    expect(() => resolveActor("claude", "owner", s)).toThrow("OWNER_CLAIM_FROM_CLAUDE_SESSION");
    expect(() => resolveActor("admin", undefined, s)).toThrow("ACTOR_INVALID");
  });
  it("outside a Claude session the old rules hold (required, no default, must agree)", () => {
    expect(() => resolveActor(undefined, undefined, { claudeSession: false })).toThrow("ACTOR_REQUIRED");
    expect(resolveActor("owner", undefined, { claudeSession: false })).toBe("owner");
    expect(() => resolveActor("owner", "claude")).toThrow("ACTOR_CONFLICT");
  });
});

describe("owner-only actions", () => {
  it("are amounts, payments, contracts and customer approvals; ordinary rows are not", () => {
    expect(ownerOnlyActions("payments", { id: "P-0001", amount_jpy: 55000 })).toEqual([{ ref: "payments:P-0001", reasons: ["payment"], amount_jpy: 55000 }]);
    expect(ownerOnlyActions("documents", { id: "D-0002", kind: "contract", status: "signed", amount_jpy_tax_included: 55000 })[0]).toMatchObject({ reasons: ["amount", "contract", "customer_approval"], amount_jpy: 55000 });
    expect(ownerOnlyActions("documents", { id: "D-0001", kind: "quote", status: "accepted", amount_jpy_tax_included: null })[0]).toMatchObject({ reasons: ["customer_approval"], amount_jpy: null });
    expect(ownerOnlyActions("documents", { id: "D-0003", kind: "contract", status: "drafted", amount_jpy_tax_included: null })[0].reasons).toEqual(["contract"]);
    expect(ownerOnlyActions("hearing", { id: "H-0001", status: "confirmed", decided_by: "customer" })[0].reasons).toEqual(["customer_approval"]);
    expect(ownerOnlyActions("spec_changes", { id: "X-0001", status: "approved", approved_by: "customer" })[0].reasons).toEqual(["approval"]);
    expect(ownerOnlyActions("documents", { id: "D-0004", kind: "invoice", status: "drafted", amount_jpy_tax_included: null })).toEqual([]);
    expect(ownerOnlyActions("hearing", { id: "H-0002", status: "unconfirmed", decided_by: null })).toEqual([]);
    expect(ownerOnlyActions("time_entries", { id: "T-0001", minutes: 60 })).toEqual([]);
    expect(ownerOnlyActions("expenses", { id: "E-0001", amount_jpy: 1650 })).toEqual([]);
  });
});

describe("terminal confirmation (makeOwnerGate)", () => {
  const actions: OwnerAction[] = [
    { ref: "documents:D-0001", reasons: ["amount"], amount_jpy: 55000 },
    { ref: "accept-edits:T-0003", reasons: ["accept_edits"], amount_jpy: null },
    { ref: "payments:P-0001", reasons: ["payment"], amount_jpy: 22000 },
  ];
  it("needs stdin AND stdout to be a terminal (OWNER_CONFIRMATION_NEEDS_TTY)", () => {
    for (const tty of [
      { stdin: false, stdout: false },
      { stdin: true, stdout: false },
      { stdin: false, stdout: true },
    ]) {
      const t = io([ID, "55000", "22000"], tty);
      expect(() => makeOwnerGate(t)(ID, actions)).toThrow("OWNER_CONFIRMATION_NEEDS_TTY");
      expect(t.asked).toEqual([]);
    }
  });
  it("every owner write needs a terminal; an ordinary one asks nothing more", () => {
    expect(() => noTty(ID, [])).toThrow("OWNER_CONFIRMATION_NEEDS_TTY");
    const t = io([]);
    expect(() => makeOwnerGate(t)(ID, [])).not.toThrow();
    expect(t.asked).toEqual([]);
  });
  it("reads the retyped case id after NFKC (full-width letters and digits)", () => {
    expect(() => makeOwnerGate(io(["ＣＡＳＥＦ－２０２６１２－００１"]))(ID, [{ ref: "stage:paid", reasons: ["stage"], amount_jpy: null }])).not.toThrow();
  });
  it("shows a changed amount as before → after and asks for the new one", () => {
    const t = io([ID, "60000"]);
    makeOwnerGate(t)(ID, [{ ref: "documents:D-0001", reasons: ["amount"], amount_jpy: 60000, before_amount_jpy: 55000 }]);
    expect(t.said[1]).toBe("  documents:D-0001  amount  55,000 円 → 60,000 円");
    expect(() => makeOwnerGate(io([ID, "55000"]))(ID, [{ ref: "documents:D-0001", reasons: ["amount"], amount_jpy: 60000, before_amount_jpy: 55000 }])).toThrow("OWNER_CONFIRMATION_MISMATCH");
  });
  it("passes when the owner retypes the case id and every amount shown (full-width, commas and 円 are read)", () => {
    const t = io([` ${ID} `, "５５，０００", "22,000円"]);
    expect(() => makeOwnerGate(t)(ID, actions)).not.toThrow();
    expect(t.asked).toEqual(["retype the case id to confirm: ", "retype the amount of documents:D-0001 (円): ", "retype the amount of payments:P-0001 (円): "]);
    expect(t.said.join("\n")).toMatch(/documents:D-0001 {2}amount {2}55,000 円/);
  });
  it("refuses a wrong case id, a wrong amount and end of input", () => {
    expect(() => makeOwnerGate(io(["CASEF-202612-002", "55000", "22000"]))(ID, actions)).toThrow("OWNER_CONFIRMATION_MISMATCH: case id");
    expect(() => makeOwnerGate(io([ID, "55000", "2200"]))(ID, actions)).toThrow("OWNER_CONFIRMATION_MISMATCH: payments:P-0001");
    expect(() => makeOwnerGate(io([ID, "55000"]))(ID, actions)).toThrow("OWNER_CONFIRMATION_ABORTED");
    expect(() => makeOwnerGate(io([]))(ID, actions)).toThrow("OWNER_CONFIRMATION_ABORTED");
  });
});

describe("store: owner-only writes go through the gate; nothing is written when it refuses", () => {
  const invoice = { kind: "invoice", status: "sent", amount_jpy_tax_included: "55000", issued_on: "2026-12-10" };
  it("add: an amount and a payment by the owner are confirmed; an ordinary row needs only the terminal; claude is refused before any gate", () => {
    const root = tmpRoot();
    fictional(root);
    const g = recordingGate();
    expect(() => addRow(root, ID, "documents", invoice, { actor: "owner", ownerGate: g })).toThrow("OWNER_CONFIRMATION_NEEDS_TTY");
    expect(g.calls[0]).toEqual([{ ref: "documents:D-0001", reasons: ["amount"], amount_jpy: 55000 }]);
    expect(loadCase(root, ID).revision).toBe(1);
    // an ordinary row by the owner: refused without a terminal, written on one without questions
    const time = { date: "2026-12-02", minutes: 30, kind: "owner_bound", purpose: "sales", stage: "S7", actor: "owner", basis: "estimated" };
    expect(() => addRow(root, ID, "time_entries", time, { actor: "owner", ownerGate: noTty })).toThrow("OWNER_CONFIRMATION_NEEDS_TTY");
    expect(addRow(root, ID, "time_entries", time, { actor: "owner", ownerGate: tty() }).rowId).toBe("T-0001");
    // confirmed on a terminal → written
    const ok = makeOwnerGate(io([ID, "55000"]));
    expect(addRow(root, ID, "documents", invoice, { actor: "owner", ownerGate: ok }).rowId).toBe("D-0001");
    expect(() => addRow(root, ID, "payments", { invoice_id: "D-0001", received_on: "2026-12-20", amount_jpy: "55000", method: "bank_transfer" }, { actor: "owner", ownerGate: noTty })).toThrow("OWNER_CONFIRMATION_NEEDS_TTY");
    const g2 = recordingGate();
    expect(() => addRow(root, ID, "payments", { invoice_id: "D-0001", received_on: "2026-12-20", amount_jpy: "1", method: "bank_transfer" }, { actor: "claude", ownerGate: g2 })).toThrow(/PAYMENT_BY_CLAUDE_ACTOR/);
    expect(g2.calls).toEqual([]);
    expect(loadCase(root, ID).payments).toEqual([]);
  });
  it("stage: contracted / paid / closed / lost / cancelled are confirmed; other stages need only the terminal", () => {
    const root = tmpRoot();
    fictional(root);
    expect(() => setStage(root, ID, "meeting", "2026-12-03", "owner", null, { ownerGate: noTty })).toThrow("OWNER_CONFIRMATION_NEEDS_TTY");
    expect(setStage(root, ID, "meeting", "2026-12-03", "owner", null, { ownerGate: tty() }).record.stage).toBe("meeting");
    for (const s of ["contracted", "paid", "lost", "cancelled"] as const) {
      expect(() => setStage(root, ID, s, "2026-12-04", "owner", null, { ownerGate: noTty })).toThrow("OWNER_CONFIRMATION_NEEDS_TTY");
    }
    expect(loadCase(root, ID).stage).toBe("meeting");
    // closing needs a hand-over first (CLOSED_WITHOUT_DELIVERY): the same confirmation, on a case already handed over
    const other = tmpRoot();
    const rec = fictional(other).record;
    const delivered = { ...rec, stage: "delivered", stage_history: [...rec.stage_history, { stage: "delivered", on: "2026-12-03", by: "owner", note: null }] };
    writeFileSync(join(other, "cases", ID, "case.json"), JSON.stringify(delivered, null, 2));
    expect(() => setStage(other, ID, "closed", "2026-12-04", "owner", null, { ownerGate: noTty })).toThrow("OWNER_CONFIRMATION_NEEDS_TTY");
    expect(loadCase(other, ID).stage).toBe("delivered");
    expect(setStage(root, ID, "contracted", "2026-12-04", "owner", null, { ownerGate: makeOwnerGate(io([ID])) }).record.stage).toBe("contracted");
  });
  it("terms: a change is gated", () => {
    const root = tmpRoot();
    fictional(root);
    expect(() => setPrivateTerms(root, ID, { add: ["架空町"] }, "owner", { ownerGate: noTty })).toThrow("OWNER_CONFIRMATION_NEEDS_TTY");
    expect(loadCase(root, ID).private_terms).toEqual([]);
    expect(setPrivateTerms(root, ID, { add: ["架空町"] }, "owner", { ownerGate: makeOwnerGate(io([ID])) }).record.private_terms).toEqual(["架空町"]);
  });
  it("from-xlsx: owner rows and --accept-edits are gated (one list); a dry run and claude's ordinary rows are not", () => {
    const root = tmpRoot();
    fictional(root);
    addRow(root, ID, "time_entries", { date: "2026-12-02", minutes: 90, kind: "owner_bound", purpose: "first_time_rnd", stage: "OTHER", actor: "owner", basis: "estimated" }, { actor: "claude" });
    const rec = loadCase(root, ID);
    const sheets: SheetOut[] = readXlsx(writeXlsx(caseToSheets(rec, summarizeCase(rec))));
    const sheet = (n: string) => sheets.find((s) => s.name === n)!;
    const keys = (n: string) => sheet(n).rows[0].map((h) => /\[(\w+)\]/.exec(String(h))![1]);
    const type = (n: string, v: Record<string, Cell>) => sheet(n).rows.push(keys(n).map((k) => v[k] ?? null));
    type("作業時間", { date: "2026-12-08", minutes: 50, kind: "owner_bound", purpose: "case_production", stage: "D3", actor: "owner", basis: "estimated" });
    type("書類", { kind: "invoice", status: "sent", amount_jpy_tax_included: 55000, issued_on: "2026-12-10" });
    type("入金", { invoice_id: "D-0001", received_on: "2026-12-20", amount_jpy: 55000, method: "bank_transfer" });
    const t = sheet("作業時間");
    t.rows[1][keys("作業時間").indexOf("minutes")] = 120;
    const file = join(root, "edited.xlsx");
    writeFileSync(file, writeXlsx(sheets.map((s) => ({ name: s.name, rows: s.rows, hidden: s.hidden }))));

    const g = recordingGate();
    expect(() => importCaseWorkbook(root, ID, file, { actor: "owner", acceptEdits: true, ownerGate: g })).toThrow("OWNER_CONFIRMATION_NEEDS_TTY");
    expect(g.calls[0]).toEqual([
      { ref: "accept-edits:T-0001", reasons: ["accept_edits"], amount_jpy: null },
      { ref: "documents:D-0001", reasons: ["amount"], amount_jpy: 55000 },
      { ref: "payments:P-0001", reasons: ["payment"], amount_jpy: 55000 },
    ]);
    expect(loadCase(root, ID).revision).toBe(rec.revision);
    // a dry run writes nothing and asks nothing
    expect(importCaseWorkbook(root, ID, file, { actor: "owner", acceptEdits: true, dryRun: true, ownerGate: noTty }).added).toMatchObject({ time_entries: ["T-0002"] });
    // the owner confirms on a terminal → imported; a second import of the same file adds nothing and asks nothing
    const r = importCaseWorkbook(root, ID, file, { actor: "owner", acceptEdits: true, ownerGate: makeOwnerGate(io([ID, "55000", "55000"])) });
    expect(r.added).toEqual({ time_entries: ["T-0002"], documents: ["D-0001"], payments: ["P-0001"] });
    expect(r.record.time_entries[0].minutes).toBe(120);
    const again = importCaseWorkbook(root, ID, file, { actor: "claude", ownerGate: noTty });
    expect(again.unchanged).toBe(true);
    expect(summarizeCase(loadCase(root, ID)).revenue_jpy.received).toBe(55000);
  });
  it("importOwnerActions: --accept-edits with nothing edited is not an owner-only action", () => {
    const root = tmpRoot();
    const rec = fictional(root).record;
    expect(importOwnerActions({ record: rec, added: {}, edited: {} }, true)).toEqual([]);
  });
});

describe("H1: a claude actor never records a customer's approval on a document", () => {
  const doc = (kind: string, status: string) => ({ kind, status, issued_on: ["sent", "accepted", "signed", "paid"].includes(status) ? "2026-12-05" : null });
  it("accepted / signed / paid, and a contract past its draft, are refused for claude (CUSTOMER_APPROVAL_BY_CLAUDE_ACTOR)", () => {
    const root = tmpRoot();
    fictional(root);
    for (const [k, st] of [["quote", "accepted"], ["contract", "signed"], ["invoice", "paid"], ["contract", "sent"], ["contract", "void"], ["contract", "rejected"]]) {
      expect(() => addRow(root, ID, "documents", doc(k, st), { actor: "claude" })).toThrow(/CUSTOMER_APPROVAL_BY_CLAUDE_ACTOR/);
    }
    expect(loadCase(root, ID).documents).toEqual([]);
    // what Claude may record: a document not yet decided by the customer
    expect(addRow(root, ID, "documents", doc("contract", "drafted"), { actor: "claude" }).rowId).toBe("D-0001");
    expect(addRow(root, ID, "documents", doc("quote", "sent"), { actor: "claude" }).rowId).toBe("D-0002");
    // the owner may, through the gate (customer_approval, paid included)
    const g = recordingGate();
    expect(() => addRow(root, ID, "documents", doc("invoice", "paid"), { actor: "owner", ownerGate: g })).toThrow("OWNER_CONFIRMATION_NEEDS_TTY");
    expect(g.calls[0][0].reasons).toEqual(["customer_approval"]);
    expect(addRow(root, ID, "documents", doc("invoice", "paid"), { actor: "owner", ownerGate: makeOwnerGate(io([ID])) }).record.documents.at(-1)!.entered_by).toBe("owner");
  });
  it("validateCase refuses such a row with entered_by=claude (CUSTOMER_APPROVAL_BY_CLAUDE)", () => {
    const root = tmpRoot();
    const rec = fictional(root).record;
    const base = { id: "D-0001", label: null, amount_jpy_tax_included: null, entered_by: "claude", issued_on: "2026-12-05", due_on: null, related_doc_id: null, doc_ref: null, note: null };
    const codes = (d: object) => validateCase({ ...rec, documents: [{ ...base, ...d }] }).errors.map((e) => e.code);
    expect(codes({ kind: "invoice", status: "paid" })).toContain("CUSTOMER_APPROVAL_BY_CLAUDE");
    expect(codes({ kind: "contract", status: "sent" })).toContain("CUSTOMER_APPROVAL_BY_CLAUDE");
    expect(codes({ kind: "quote", status: "sent" })).not.toContain("CUSTOMER_APPROVAL_BY_CLAUDE");
    expect(codes({ kind: "invoice", status: "paid", entered_by: "owner" })).not.toContain("CUSTOMER_APPROVAL_BY_CLAUDE");
  });
  it("a workbook row like that, imported by claude, is refused", () => {
    const root = tmpRoot();
    const rec = fictional(root).record;
    const sheets: SheetOut[] = readXlsx(writeXlsx(caseToSheets(rec, summarizeCase(rec))));
    const s = sheets.find((x) => x.name === "書類")!;
    const keys = s.rows[0].map((h) => /\[(\w+)\]/.exec(String(h))![1]);
    const v: Record<string, Cell> = { kind: "contract", status: "signed", issued_on: "2026-12-07" };
    s.rows.push(keys.map((k) => v[k] ?? null));
    expect(() => mergeWorkbook(rec, sheets, { actor: "claude" })).toThrow(/CUSTOMER_APPROVAL_BY_CLAUDE_ACTOR/);
  });
  it("a case holding an older Claude-written approval cannot be saved until the owner fixes that row (--accept-edits)", () => {
    const root = tmpRoot();
    const rec = fictional(root).record;
    const legacy = { ...rec, documents: [{ id: "D-0001", kind: "invoice", status: "paid", label: null, amount_jpy_tax_included: null, entered_by: "claude", issued_on: "2026-12-05", due_on: null, related_doc_id: null, doc_ref: null, note: null }] };
    writeFileSync(join(root, "cases", ID, "case.json"), JSON.stringify(legacy, null, 2));
    const time = { date: "2026-12-02", minutes: 30, kind: "owner_bound", purpose: "sales", stage: "S7", actor: "owner", basis: "estimated" };
    expect(() => addRow(root, ID, "time_entries", time, { actor: "claude" })).toThrow(/CUSTOMER_APPROVAL_BY_CLAUDE/);
    // reading still works; the owner corrects the row in the workbook and imports it with --accept-edits
    const loaded = loadCase(root, ID);
    const sheets: SheetOut[] = readXlsx(writeXlsx(caseToSheets(loaded, summarizeCase(loaded))));
    const d = sheets.find((x) => x.name === "書類")!;
    d.rows[1][d.rows[0].findIndex((h) => String(h).endsWith("[status]"))] = "sent";
    const file = join(root, "fixed.xlsx");
    writeFileSync(file, writeXlsx(sheets.map((x) => ({ name: x.name, rows: x.rows, hidden: x.hidden }))));
    const r = importCaseWorkbook(root, ID, file, { actor: "owner", acceptEdits: true, ownerGate: trusted });
    expect(r.record.documents[0]).toMatchObject({ status: "sent", entered_by: "owner" });
    expect(addRow(root, ID, "time_entries", time, { actor: "claude" }).rowId).toBe("T-0001");
  });
  it("ownerOnlyActions: status paid is a customer approval", () => {
    expect(ownerOnlyActions("documents", { id: "D-0001", kind: "invoice", status: "paid", amount_jpy_tax_included: null })[0].reasons).toEqual(["customer_approval"]);
  });
});

describe("M2 / L2: the library refuses an owner write without a gate, and checks before it asks", () => {
  it("OWNER_GATE_REQUIRED on every owner entry point without a gate; claude needs none", () => {
    const root = tmpRoot();
    const input = { title: "架空自動車工房 単体試験", pseudonym: "F-auto-unit", trade: "auto", opened_on: "2026-12-01", fictional: true, now: NOW };
    // an untyped caller (plain JS) that forgets the gate
    const loose = (o: object) => o as never;
    expect(() => createCase(root, loose({ ...input, actor: "owner" }))).toThrow("OWNER_GATE_REQUIRED");
    createCase(root, { ...input, actor: "claude" });
    const time = { date: "2026-12-02", minutes: 30, kind: "owner_bound", purpose: "sales", stage: "S7", actor: "owner", basis: "estimated" };
    expect(() => addRow(root, ID, "time_entries", time, loose({ actor: "owner" }))).toThrow("OWNER_GATE_REQUIRED");
    expect(() => setStage(root, ID, "meeting", "2026-12-03", "owner", null, loose({}))).toThrow("OWNER_GATE_REQUIRED");
    expect(() => setPrivateTerms(root, ID, { add: ["架空町"] }, "owner", loose({}))).toThrow("OWNER_GATE_REQUIRED");
    expect(() => ensurePool(root, "2026-12", loose({ fictional: true, actor: "owner" }))).toThrow("OWNER_GATE_REQUIRED");
    expect(loadCase(root, ID).revision).toBe(1);
    expect(addRow(root, ID, "time_entries", time, { actor: "claude" }).rowId).toBe("T-0001");
  });
  it("an invalid owner write fails its checks before the owner is asked anything", () => {
    const root = tmpRoot();
    fictional(root);
    const g = recordingGate();
    // a payment to an unknown invoice: PAYMENT_INVOICE_UNKNOWN, the gate is never called
    expect(() => addRow(root, ID, "payments", { invoice_id: "D-0009", received_on: "2026-12-20", amount_jpy: "55000", method: "bank_transfer" }, { actor: "owner", ownerGate: g })).toThrow(/CASE_INVALID.*PAYMENT_INVOICE_UNKNOWN/);
    expect(g.calls).toEqual([]);
  });
});

describe("L3: an accepted edit of an owner-only row shows the amount before → after", () => {
  it("importOwnerActions carries before_amount_jpy for a changed amount", () => {
    const root = tmpRoot();
    fictional(root);
    addRow(root, ID, "documents", { kind: "quote", status: "sent", amount_jpy_tax_included: "55000", issued_on: "2026-12-05" }, { actor: "owner", ownerGate: makeOwnerGate(io([ID, "55000"])) });
    const before = loadCase(root, ID);
    const after = { ...before, documents: [{ ...before.documents[0], amount_jpy_tax_included: 60000 }] };
    expect(importOwnerActions({ record: after, added: {}, edited: { documents: [{ id: "D-0001", recorder_was: "owner" }] } }, true, before)).toEqual([
      { ref: "accept-edits:D-0001", reasons: ["accept_edits"], amount_jpy: null },
      { ref: "documents:D-0001", reasons: ["amount"], amount_jpy: 60000, before_amount_jpy: 55000 },
    ]);
    // an amount removed by the edit is still owner-only (shown as 55,000 円 → なし)
    const cleared = { ...before, documents: [{ ...before.documents[0], amount_jpy_tax_included: null }] };
    expect(importOwnerActions({ record: cleared, added: {}, edited: { documents: [{ id: "D-0001", recorder_was: "owner" }] } }, true, before)[1]).toEqual({ ref: "documents:D-0001", reasons: ["amount"], amount_jpy: null, before_amount_jpy: 55000 });
  });
});
