import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { unpaidForDelivery } from "@/lib/case-ledger/check";
import { addRow, createCase, loadCase, setStage } from "@/lib/case-ledger/store";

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
    expect(why([pay("D-2", "2027-01-15")], [doc("D-1", "contract", "signed", null, null), ...docs.slice(1)])).toContain("no signed contract"));
  it("refuses the stage in the store, and writes nothing; accepts it once paid", () => {
    const dir = mkdtempSync(join(tmpdir(), "ledger-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const root = join(dir, "store");
    const { record } = createCase(root, { title: "架空の店", pseudonym: "F-bakery-z9", trade: "bakery", opened_on: "2027-01-05", fictional: true, actor: "owner", ownerGate: trusted, now });
    const id = record.case_id;
    const opts = { actor: "owner", ownerGate: trusted, now } as const;
    const deliver = () => setStage(root, id, "delivered", "2027-02-12", "owner", null, { ownerGate: trusted, now });
    addRow(root, id, "documents", { kind: "contract", status: "signed", amount_jpy_tax_included: "30000", issued_on: "2027-01-10", doc_ref: "docs/contract" }, opts);
    addRow(root, id, "documents", { kind: "invoice", status: "sent", label: "全額", amount_jpy_tax_included: "30000", issued_on: "2027-01-10", doc_ref: "docs/invoice" }, opts);
    expect(deliver).toThrow(/DELIVERED_BEFORE_PAYMENT/);
    expect(loadCase(root, id).stage).toBe("lead");
    addRow(root, id, "payments", { invoice_id: "D-0002", received_on: "2027-02-10", amount_jpy: "30000", method: "bank_transfer" }, opts);
    deliver();
    expect(loadCase(root, id).stage).toBe("delivered");
  });
});
