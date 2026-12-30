import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { makeOwnerGate } from "@/lib/case-ledger/actor";
import { resolveAmountFrom } from "@/lib/case-ledger/amount-from";
import { unpaidForDelivery } from "@/lib/case-ledger/check";
import { addRow, createCase, loadCase } from "@/lib/case-ledger/store";

const doc = (id: string, kind: string, status: string, amount: number | null, label: string | null = null, related_doc_id: string | null = null) => ({ id, kind, status, label, amount_jpy_tax_included: amount, related_doc_id });
const Q = doc("D-0001", "quote", "accepted", 30001);
const C = doc("D-0002", "contract", "signed", 30001, null, "D-0001");
const I1 = doc("D-0003", "invoice", "sent", 15000, "着手金", "D-0002");
const read = (documents: unknown[], values: Record<string, unknown>, payments: unknown[] = [], table = "documents") => resolveAmountFrom({ documents, payments } as never, table as never, values);
const amount = (documents: unknown[], values: Record<string, unknown>) => read(documents, values).amount_jpy_tax_included;

describe("an amount taken from a document already in the case", () => {
  it("quote → contract → first half → the rest, with the odd yen in the rest", () => {
    expect(read([Q], { kind: "contract", amount_jpy_tax_included: "same:D-0001" })).toMatchObject({ amount_jpy_tax_included: 30001, related_doc_id: "D-0001" });
    expect(amount([Q, C], { kind: "invoice", amount_jpy_tax_included: "half:D-0002" })).toBe(15000);
    expect(amount([Q, C, I1], { kind: "invoice", amount_jpy_tax_included: "rest:D-0002" })).toBe(15001);
  });
  it("leaves typed amounts and other tables alone", () => {
    const v = { kind: "quote", amount_jpy_tax_included: "30000" };
    expect(read([], v)).toBe(v);
    expect(read([], { amount_jpy: "same:D-0001" }, [], "expenses")).toEqual({ amount_jpy: "same:D-0001" });
  });
  it("takes what is still unpaid on the invoice", () => {
    const v = { invoice_id: "D-0003", amount_jpy: "unpaid" };
    expect(read([C, I1], v, [], "payments").amount_jpy).toBe(15000);
    expect(read([C, I1], v, [{ invoice_id: "D-0003", amount_jpy: 5000 }], "payments").amount_jpy).toBe(10000);
    expect(() => read([C, I1], v, [{ invoice_id: "D-0003", amount_jpy: 15000 }], "payments")).toThrow("already paid");
    expect(() => read([{ ...I1, status: "void" }], v, [], "payments")).toThrow("void");
    expect(() => read([{ ...I1, amount_jpy_tax_included: null }], v, [], "payments")).toThrow("no amount");
    expect(() => read([C], { ...v, invoice_id: "D-0002" }, [], "payments")).toThrow("not an invoice");
  });
  it.each([
    ["an unknown document", [], "contract", "same:D-0009", {}, "not in this case"],
    ["a rejected quote", [{ ...Q, status: "rejected" }], "contract", "same:D-0001", {}, "is rejected"],
    ["a quote without an amount", [{ ...Q, amount_jpy_tax_included: null }], "contract", "same:D-0001", {}, "has no amount"],
    ["another related document", [Q, C], "invoice", "same:D-0002", { related_doc_id: "D-0001" }, "related_doc_id is D-0001"],
    ["a quote copied from a contract", [Q, C], "quote", "same:D-0002", {}, "cannot take its amount"],
    ["half of a quote", [Q, C], "invoice", "half:D-0001", {}, "invoice from the signed contract"],
    ["half of an unsigned contract", [Q, { ...C, status: "sent" }], "invoice", "half:D-0002", {}, "not the one signed contract"],
    ["half after an invoice", [Q, C, I1], "invoice", "half:D-0002", {}, "already invoiced: D-0003"],
    ["the rest before any invoice", [Q, C], "invoice", "rest:D-0002", {}, "nothing is invoiced yet"],
    ["the rest when nothing is left", [Q, C, I1, { ...I1, id: "D-0004", amount_jpy_tax_included: 15001 }], "invoice", "rest:D-0002", {}, "already invoiced in full"],
    ["an earlier invoice without an amount", [Q, C, { ...I1, amount_jpy_tax_included: null }], "invoice", "rest:D-0002", {}, "D-0003 has no amount"],
    ["a loosely labelled addition among the invoices", [Q, C, { ...I1, label: "追加メニュー" }], "invoice", "rest:D-0002", {}, "unclear label"],
    ["a contract that was replaced", [Q, C, doc("D-0005", "contract", "signed", 40000, null, "D-0002")], "invoice", "half:D-0002", {}, "not the one signed contract"],
    ["an addition labelled on one side only", [doc("D-0006", "quote", "accepted", 16500, "追加 X-0001")], "invoice", "same:D-0006", {}, "must both be the same addition"],
    ["another addition", [doc("D-0006", "quote", "accepted", 16500, "追加 X-0001")], "invoice", "same:D-0006", { label: "追加 X-0002" }, "must both be the same addition"],
    ["a full invoice from a replaced contract", [Q, C, doc("D-0005", "contract", "signed", 40000, null, "D-0002")], "invoice", "same:D-0002", {}, "not the one signed contract"],
    ["an invoice from the quote of a reduced contract", [Q, C, doc("D-0005", "contract", "signed", 20000, null, "D-0002")], "invoice", "same:D-0001", {}, "not from the quote"],
    ["a full invoice after the first half", [Q, C, I1], "invoice", "same:D-0002", {}, "already invoiced: D-0003"],
    ["an addition invoiced twice", [doc("D-0006", "quote", "accepted", 5000, "追加 X-0001"), doc("D-0007", "invoice", "sent", 5000, "追加 X-0001")], "invoice", "same:D-0006", { label: "追加 X-0001" }, "already invoiced: D-0007"],
    ["an addition whose contract was replaced", [doc("D-0006", "contract", "signed", 5000, "追加 X-0001"), doc("D-0007", "contract", "signed", 8000, "追加 X-0001", "D-0006")], "invoice", "same:D-0006", { label: "追加 X-0001" }, "not the one signed contract"],
    ["an addition nobody accepted yet", [doc("D-0006", "quote", "sent", 5000, "追加 X-0001")], "invoice", "same:D-0006", { label: "追加 X-0001" }, "is only sent"],
    ["an older quote", [Q, doc("D-0002", "quote", "accepted", 40000)], "contract", "same:D-0001", {}, "D-0002 is a newer quote"],
    ["a drafted quote", [{ ...Q, status: "drafted" }], "contract", "same:D-0001", {}, "is only drafted"],
    ["an amendment that would count next to the first contract", [Q, C, doc("D-0005", "quote", "accepted", 40000)], "contract", "same:D-0005", {}, "D-0002 is already signed: for an amended contract"],
    ["an amendment even when it says which contract it replaces", [Q, C, doc("D-0005", "quote", "accepted", 40000)], "contract", "same:D-0005", { related_doc_id: "D-0002" }, "related_doc_id is D-0002"],
    ["an extra quote that is not called an addition", [Q, C, doc("D-0005", "quote", "accepted", 5000, "オプション")], "contract", "same:D-0005", { label: "オプション" }, "must both be"],
    ["the rest when an extra invoice is not called an addition", [Q, C, I1, doc("D-0005", "invoice", "sent", 5000, "オプション")], "invoice", "rest:D-0002", {}, "D-0005 has an unclear label"],
    ["two additions under one label", [doc("D-0006", "quote", "accepted", 5000, "追加 X-0001・X-0002")], "invoice", "same:D-0006", { label: "追加 X-0001・X-0002" }, "must both be"],
    ["an addition's quote while its contract waits for a signature", [doc("D-0006", "quote", "accepted", 5000, "追加 X-0001"), doc("D-0007", "contract", "sent", 8000, "追加 X-0001")], "invoice", "same:D-0006", { label: "追加 X-0001" }, "not from the quote"],
    ["an older quote when the newer one is labelled 改訂", [Q, doc("D-0002", "quote", "accepted", 40000, "改訂")], "contract", "same:D-0001", {}, "D-0002 has an unclear label"],
    ["a side with two signed contracts", [Q, C, I1, doc("D-0005", "contract", "signed", 20000)], "receipt", "same:D-0003", {}, "both signed"],
    ["the rest when an invoice does not say which contract it follows", [Q, C, I1, doc("D-0005", "invoice", "sent", 5000)], "invoice", "rest:D-0002", {}, "D-0005 does not say which contract"],
    ["a receipt before the payment", [Q, C, I1], "receipt", "same:D-0003", {}, "received 0 of 15000"],
    ["half of an addition", [doc("D-0006", "contract", "signed", 16500, "追加 X-0001")], "invoice", "half:D-0006", { label: "追加 X-0001" }, "invoiced in full"],
  ])("refuses %s", (_n, documents, kind, from, more, why) => {
    expect(() => read(documents as unknown[], { kind, amount_jpy_tax_included: from, ...(more as object) })).toThrow(why as string);
  });
  it("gives one receipt, for the whole payment only", () => {
    const v = { kind: "receipt", amount_jpy_tax_included: "same:D-0003" };
    const paid = (n: number) => [{ invoice_id: "D-0003", amount_jpy: n }];
    expect(read([C, I1], v, paid(15000)).amount_jpy_tax_included).toBe(15000);
    expect(() => read([C, I1], v, paid(10000))).toThrow("received 10000 of 15000");
    expect(() => read([C, I1, doc("D-0004", "receipt", "sent", 15000, null, "D-0003")], v, paid(15000))).toThrow("D-0004 is already the receipt");
    expect(() => read([C, I1, doc("D-0004", "receipt", "sent", 15000)], v, paid(15000))).toThrow("does not say which invoice");
    expect(() => read([C, I1, doc("D-0004", "receipt", "sent", 15000, null, "D-0002")], v, paid(15000))).toThrow("does not say which invoice");
    expect(() => read([C, { ...I1, status: "drafted" }], v, paid(15000))).toThrow("is only drafted");
  });
  it.each(["half", "same", "rest"])("%s: stops when money sits on a voided or overpaid invoice", (how) => {
    const v = { kind: "invoice", amount_jpy_tax_included: `${how}:D-0002` };
    expect(() => read([C, { ...I1, status: "void" }], v, [{ invoice_id: "D-0003", amount_jpy: 15000 }])).toThrow("money was received on D-0003");
    expect(() => read([C, I1], v, [{ invoice_id: "D-0003", amount_jpy: 20000 }])).toThrow("money was received on D-0003");
  });
  it("a contract reduced after the invoice: neither the payment nor the receipt follows the old invoice", () => {
    const reduced = [C, { ...I1, amount_jpy_tax_included: 30001 }, doc("D-0005", "contract", "signed", 20000, null, "D-0002")];
    expect(() => read(reduced, { invoice_id: "D-0003", amount_jpy: "unpaid" }, [], "payments")).toThrow("more than D-0005 (20000 JPY)");
    const pay = (documents: unknown[]) => () => read(documents, { invoice_id: "D-0003", amount_jpy: "unpaid" }, [], "payments");
    expect(pay([C, reduced[1], doc("D-0005", "contract", "signed", 20000, "変更契約", "D-0002")])).toThrow("D-0005 has an unclear label");
    expect(pay([C, reduced[1], doc("D-0005", "contract", "signed", 20000)])).toThrow("both signed");
    expect(pay([{ ...C, status: "void" }, reduced[1]])).toThrow("no signed contract");
    const extra = (n: number, status = "accepted") => [doc("D-0001", "quote", "accepted", 5000, "追加 X-0001"), { ...I1, amount_jpy_tax_included: 5000, label: "追加 X-0001" }, doc("D-0006", "quote", status, n, "追加 X-0001")];
    expect(pay(extra(3000))).toThrow("more than D-0006");
    expect(pay(extra(3000, "sent"))).toThrow("no signed contract");
    expect(pay(extra(5000))).not.toThrow();
    expect(() => read(reduced, { kind: "receipt", amount_jpy_tax_included: "same:D-0003" }, [{ invoice_id: "D-0003", amount_jpy: 30001 }])).toThrow("more than D-0005");
  });
  it("ordinary work still goes through: a newer quote in draft, money on an unrelated invoice, a voided invoice sent again", () => {
    expect(amount([Q, doc("D-0002", "quote", "drafted", 40000)], { kind: "contract", amount_jpy_tax_included: "same:D-0001" })).toBe(30001);
    const extra = doc("D-0006", "quote", "accepted", 5000, "追加 X-0001");
    expect(read([Q, C, I1, extra], { kind: "invoice", label: "追加 X-0001", amount_jpy_tax_included: "same:D-0006" }, [{ invoice_id: "D-0003", amount_jpy: 20000 }]).amount_jpy_tax_included).toBe(5000);
    expect(amount([extra, doc("D-0007", "invoice", "void", 5000, "追加 X-0001")], { kind: "invoice", label: "追加 X-0001", amount_jpy_tax_included: "same:D-0006" })).toBe(5000);
  });
  it("does not record a payment on an invoice that was never sent", () =>
    expect(() => read([{ ...I1, status: "drafted" }], { invoice_id: "D-0003", amount_jpy: "unpaid" }, [], "payments")).toThrow("is drafted"));
  it("follows an amended contract, counts a voided invoice as not invoiced, and leaves additions out", () => {
    const amended = [Q, C, I1, doc("D-0005", "contract", "signed", 40000, null, "D-0002")];
    expect(amount(amended, { kind: "invoice", amount_jpy_tax_included: "rest:D-0005" })).toBe(25000);
    expect(amount([Q, C, { ...I1, status: "void" }], { kind: "invoice", amount_jpy_tax_included: "half:D-0002" })).toBe(15000);
    expect(amount([Q, C, I1, doc("D-0006", "invoice", "sent", 16500, "追加 X-0001")], { kind: "invoice", amount_jpy_tax_included: "rest:D-0002" })).toBe(15001);
    expect(amount([doc("D-0006", "quote", "accepted", 16500, "追加 X-0001")], { kind: "invoice", label: "追加 X-0001", amount_jpy_tax_included: "same:D-0006" })).toBe(16500);
  });
});

describe("the whole way through the store", () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), "ledger-amount-"));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const asked: string[] = [];
    const answers: string[] = [];
    const ownerGate = makeOwnerGate({ stdinIsTTY: true, stdoutIsTTY: true, say: () => {}, ask: (p) => (asked.push(p), answers.shift() ?? null) });
    const id = createCase(root, { title: "架空の店", pseudonym: "F-amount", trade: "bakery", opened_on: "2027-01-05", fictional: true, actor: "claude" }).record.case_id;
    const add = (table: "documents" | "payments", values: Record<string, string>, typed: string) => {
      answers.splice(0, 9, id, typed);
      return addRow(root, id, table, values, { actor: "owner", ownerGate });
    };
    return { root, id, add, asked };
  };
  it("one typed amount carries the case to a paid hand-over; the owner still retypes each result", () => {
    const { root, id, add, asked } = setup();
    add("documents", { kind: "quote", status: "accepted", issued_on: "2027-01-06", amount_jpy_tax_included: "30000" }, "30000");
    add("documents", { kind: "contract", status: "signed", issued_on: "2027-01-07", amount_jpy_tax_included: "same:D-0001" }, "30,000円");
    add("documents", { kind: "invoice", status: "sent", label: "着手金", issued_on: "2027-01-07", amount_jpy_tax_included: "half:D-0002" }, "15000");
    add("documents", { kind: "invoice", status: "sent", label: "残金", issued_on: "2027-02-01", amount_jpy_tax_included: "rest:D-0002" }, "15000");
    for (const invoice_id of ["D-0003", "D-0004"]) add("payments", { invoice_id, received_on: "2027-02-05", amount_jpy: "unpaid", method: "bank_transfer" }, "15000");
    const rec = loadCase(root, id);
    expect(rec.documents.map((d) => [d.amount_jpy_tax_included, d.related_doc_id])).toEqual([[30000, null], [30000, "D-0001"], [15000, "D-0002"], [15000, "D-0002"]]);
    expect(unpaidForDelivery(rec, "2027-02-05")).toBeNull();
    expect(asked.filter((p) => p.includes("amount"))).toHaveLength(6);
  });
  it("writes nothing when the retyped amount differs, when Claude tries, or when it is unclear", () => {
    const { root, id, add } = setup();
    add("documents", { kind: "quote", status: "accepted", issued_on: "2027-01-06", amount_jpy_tax_included: "30000" }, "30000");
    const contract = { kind: "contract", status: "signed", issued_on: "2027-01-07", amount_jpy_tax_included: "same:D-0001" };
    expect(() => add("documents", contract, "3000")).toThrow("OWNER_CONFIRMATION_MISMATCH");
    expect(() => addRow(root, id, "documents", { kind: "contract", status: "drafted", amount_jpy_tax_included: "same:D-0001" }, { actor: "claude" })).toThrow("AMOUNT_BY_CLAUDE_ACTOR");
    expect(() => add("documents", { ...contract, amount_jpy_tax_included: "same:D-0007" }, "30000")).toThrow(/AMOUNT_FROM_REFUSED.*D-0007 is not in this case/);
    expect(loadCase(root, id).documents).toHaveLength(1);
  });
});
