import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { currentContracts, summarizeCase } from "@/lib/case-ledger/aggregate";
import { unpaidForDelivery } from "@/lib/case-ledger/check";
import { addRow, createCase, importCaseWorkbook, loadCase, setStage } from "@/lib/case-ledger/store";
import { caseToSheets } from "@/lib/case-ledger/workbook";
import { readXlsx, writeXlsx, type SheetOut } from "@/lib/case-ledger/xlsx";

const trusted = () => {};
const now = "2027-01-05T00:00:00.000Z";
const doc = (id: string, kind: string, status: string, label: string | null, amount: number | null, related_doc_id: string | null = null) => ({ id, kind, status, label, amount_jpy_tax_included: amount, related_doc_id });
const pay = (invoice_id: string, received_on: string, amount_jpy = 15000) => ({ invoice_id, received_on, amount_jpy });
const docs = [doc("D-1", "contract", "signed", null, 30000), doc("D-2", "invoice", "paid", "着手金", 15000), doc("D-3", "invoice", "paid", "残金", 15000), doc("D-4", "invoice", "paid", "追加 X-0001", 16500)];
const why = (payments: unknown[], documents: unknown[] = docs) => unpaidForDelivery({ documents, payments } as never, "2027-02-12");

describe("hand-over needs the contract paid in full", () => {
  it("passes with both payments", () => expect(why([pay("D-2", "2027-01-15"), pay("D-3", "2027-02-10")])).toBeNull());
  it("stops without the balance", () => expect(why([pay("D-2", "2027-01-15")])).toContain("15000 of 30000"));
  it("does not count a later payment", () => expect(why([pay("D-2", "2027-01-15"), pay("D-3", "2027-02-13")])).not.toBeNull());
  it("does not count an addition", () => expect(why([pay("D-2", "2027-01-15"), pay("D-4", "2027-02-10", 16500)])).not.toBeNull());
  it("does not count a voided invoice", () => expect(why([pay("D-2", "2027-01-15"), pay("D-3", "2027-02-10")], docs.map((d) => (d.id === "D-3" ? { ...d, status: "void" } : d)))).not.toBeNull());
  it("stops without a signed contract", () => expect(why([pay("D-2", "2027-01-15")], docs.slice(1))).toContain("no signed contract"));
  it("uses the amended contract, not the one it replaced", () => {
    const amended = [...docs, doc("D-5", "contract", "signed", null, 40000, "D-1"), doc("D-6", "invoice", "paid", "変更分", 10000)];
    const paid = [pay("D-2", "2027-01-15"), pay("D-3", "2027-02-10")];
    expect(why(paid, amended)).toContain("30000 of 40000");
    expect(why([...paid, pay("D-6", "2027-02-11", 10000)], amended)).toBeNull();
  });
  it("does not add a signed contract for an addition to what is owed first", () =>
    expect(why([pay("D-2", "2027-01-15"), pay("D-3", "2027-02-10")], [...docs, doc("D-5", "contract", "signed", "追加 X-0001", 16500)])).toBeNull());
  it("stops when the amount of the contract is not recorded", () =>
    expect(why([pay("D-2", "2027-01-15")], [doc("D-1", "contract", "signed", null, null), ...docs.slice(1)])).toContain("no amount on the signed contract D-1"));
  const both = [pay("D-2", "2027-01-15"), pay("D-3", "2027-02-10")];
  it("an addition that points to the contract does not replace it", () => {
    const withAddition = [...docs, doc("D-5", "contract", "signed", "追加 X-0001", 16500, "D-1")];
    expect(why(both, withAddition)).toBeNull();
    expect(why([pay("D-2", "2027-01-15"), pay("D-4", "2027-02-10", 16500)], withAddition)).toContain("15000 of 30000");
    expect(currentContracts(withAddition as never).map((d) => d.id)).toEqual(["D-1", "D-5"]);
  });
  it.each(["オプション追加", "（追加）メニュー", "【追加】X-0001", "契約後の追加", "追加X-0001", "追加 メニュー", "追加 X-00012"])("an addition labelled 「%s」 never passes for the balance", (label) => {
    const loose = [...docs.slice(0, 3), doc("D-4", "invoice", "paid", label, 16500)];
    expect(why([pay("D-2", "2027-01-15"), pay("D-4", "2027-02-10", 16500)], loose)).toContain("label of D-4");
    expect(why(both, [...docs, doc("D-5", "contract", "signed", label, 16500, "D-1")])).toContain("label of D-5");
  });
  it.each([null, "オプション"])("nor does one whose label (%s) does not say so: the invoices exceed the contract", (label) => {
    const loose = [...docs.slice(0, 3), doc("D-4", "invoice", "paid", label, 16500)];
    expect(why([pay("D-2", "2027-01-15"), pay("D-4", "2027-02-10", 16500)], loose)).toContain("more than the contract D-1");
  });
  it("stops at a paid invoice without an amount", () =>
    expect(why([pay("D-2", "2027-01-15"), pay("D-4", "2027-02-10", 16500)], [...docs.slice(0, 3), doc("D-4", "invoice", "sent", null, null)])).toContain("no amount on the paid invoice D-4"));
  it("does not count what was paid beyond an invoice", () => expect(why([pay("D-2", "2027-01-15", 31500)])).toMatch(/15000 of 30000 .*D-2 than invoiced: record one payment per invoice/));
  it("a contract reduced after it was paid does not get stuck", () => {
    const reduced = [...docs, doc("D-5", "contract", "signed", null, 25000, "D-1")];
    expect(why(both, reduced)).toBeNull();
    expect(why([pay("D-2", "2027-01-15")], reduced)).toContain("15000 of 25000");
  });
  it("an amended addition replaces the addition only", () => {
    const amended = [docs[0], doc("D-5", "contract", "signed", "追加 X-0001", 16500, "D-1"), doc("D-6", "contract", "signed", "追加 X-0001 変更後", 20000, "D-5")];
    expect(currentContracts(amended as never).map((d) => d.id)).toEqual(["D-1", "D-6"]);
  });
  it("names the rows when two amended contracts point to the same one", () =>
    expect(why(both, [...docs, doc("D-5", "contract", "signed", null, 40000, "D-1"), doc("D-6", "contract", "signed", null, 30000, "D-1")])).toMatch(/of 70000 JPY for D-5, D-6; .*related_doc_id/));
  it("does not count a payment on a rejected invoice; a contract of 0 yen owes nothing", () => {
    expect(why(both, docs.map((d) => (d.id === "D-3" ? { ...d, status: "rejected" } : d)))).toContain("15000 of 30000");
    expect(why([], [doc("D-1", "contract", "signed", null, 0)])).toBeNull();
  });
});

describe("the store checks each new stage entry", () => {
  const later = "2027-02-28T00:00:00.000Z";
  const opts = { actor: "owner", ownerGate: trusted, now } as const;
  const open = () => {
    const dir = mkdtempSync(join(tmpdir(), "ledger-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const root = join(dir, "store");
    const id = createCase(root, { title: "架空の店", pseudonym: "F-bakery-z9", trade: "bakery", opened_on: "2027-01-05", fictional: true, ...opts }).record.case_id;
    const stage = (to: "delivered" | "production" | "invoiced" | "paid" | "closed", on: string, at = later) => setStage(root, id, to, on, "owner", null, { ownerGate: trusted, now: at });
    return { root, id, stage };
  };
  const contract = ({ root, id }: ReturnType<typeof open>) => {
    addRow(root, id, "documents", { kind: "contract", status: "signed", amount_jpy_tax_included: "30000", issued_on: "2027-01-10", doc_ref: "docs/contract" }, opts);
    addRow(root, id, "documents", { kind: "invoice", status: "sent", label: "全額", amount_jpy_tax_included: "30000", issued_on: "2027-01-10", doc_ref: "docs/invoice" }, opts);
  };
  const payAll = ({ root, id }: ReturnType<typeof open>) => addRow(root, id, "payments", { invoice_id: "D-0002", received_on: "2027-02-10", amount_jpy: "30000", method: "bank_transfer" }, opts);

  it("refuses the hand-over and writes nothing; accepts it once paid, with no 'went back' warning", () => {
    const c = open();
    contract(c);
    expect(() => c.stage("delivered", "2027-02-12")).toThrow(/DELIVERED_BEFORE_PAYMENT/);
    expect(loadCase(c.root, c.id).stage).toBe("lead");
    payAll(c);
    c.stage("invoiced", "2027-02-01");
    c.stage("paid", "2027-02-10");
    expect(c.stage("delivered", "2027-02-12").warnings.map((w) => w.code)).not.toContain("STAGE_WENT_BACK");
    expect(c.stage("closed", "2027-02-28").record.stage).toBe("closed");
  });
  it("refuses a date after today in Japan", () => {
    const c = open();
    contract(c);
    payAll(c);
    expect(() => c.stage("delivered", "2027-02-12", "2027-02-11T14:59:00.000Z")).toThrow(/DELIVERED_IN_FUTURE/);
    expect(c.stage("delivered", "2027-02-12", "2027-02-11T15:00:00.000Z").record.stage).toBe("delivered");
  });
  it("does not close a case that was never handed over", () => {
    const c = open();
    contract(c);
    c.stage("invoiced", "2027-02-01");
    expect(() => c.stage("closed", "2027-02-02")).toThrow(/CLOSED_WITHOUT_DELIVERY/);
  });
  it("a case delivered unpaid in an older store stays writable, but a second hand-over is checked", () => {
    const c = open();
    const old = loadCase(c.root, c.id);
    const history = [...old.stage_history, { stage: "delivered", on: "2027-01-06", by: "owner", note: null }];
    writeFileSync(join(c.root, "cases", c.id, "case.json"), JSON.stringify({ ...old, stage: "delivered", stage_history: history }, null, 2));
    contract(c);
    c.stage("production", "2027-02-01");
    expect(() => c.stage("delivered", "2027-02-02")).toThrow(/DELIVERED_BEFORE_PAYMENT/);
    expect(c.stage("closed", "2027-02-03").record.stage).toBe("closed");
  });
  it("editing the stage in a workbook does not hand the case over", () => {
    const c = open();
    contract(c);
    const rec = loadCase(c.root, c.id);
    const sheets: SheetOut[] = readXlsx(writeXlsx(caseToSheets(rec, summarizeCase(rec))));
    for (const row of sheets.find((s) => s.name === "案件")!.rows) row.forEach((v, i) => { if (v === "lead") row[i] = "delivered"; });
    const file = join(c.root, "edited.xlsx");
    writeFileSync(file, writeXlsx(sheets.map((x) => ({ name: x.name, rows: x.rows, hidden: x.hidden }))));
    try { importCaseWorkbook(c.root, c.id, file, { actor: "owner", acceptEdits: true, ownerGate: trusted }); } catch { /* a refusal is fine too */ }
    expect(loadCase(c.root, c.id).stage).toBe("lead");
  });
});
