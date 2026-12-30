/**
 * An amount taken from a document already in the case, instead of typing it again (docs/design/case-ledger-spec.md §4.6).
 *
 *   documents  amount_jpy_tax_included = same:D-0001   the same amount as that document
 *                                        half:D-0002   the first half of the signed contract (an odd yen goes to the rest)
 *                                        rest:D-0002   the signed contract less what is already invoiced
 *   payments   amount_jpy              = unpaid        what is still unpaid on invoice_id
 *
 * It only saves typing: the result is an ordinary amount, so an owner still retypes it on a terminal and actor=claude
 * is still refused. Anything unclear is an error; an amount is never guessed.
 */
import { currentContracts, isAddition } from "./aggregate";
import type { CaseRecord, TableName } from "./schema";

export class AmountFromError extends Error {}
/** Which document may take its amount from which: a quote is always typed by the owner. */
const FROM: Record<string, string[]> = { contract: ["quote"], invoice: ["quote", "contract"], receipt: ["invoice"] };
const DOC = /^(same|half|rest):(D-\d{4})$/;

export function resolveAmountFrom(rec: Pick<CaseRecord, "documents" | "payments">, table: TableName, values: Record<string, unknown>): Record<string, unknown> {
  if (table === "payments" && values.amount_jpy === "unpaid") {
    const inv = rec.documents.find((d) => d.id === values.invoice_id);
    if (!inv || inv.kind !== "invoice") throw new AmountFromError("invoice_id is not an invoice of this case");
    if (inv.status === "void" || inv.status === "rejected") throw new AmountFromError(`${inv.id} is ${inv.status}`);
    if (inv.amount_jpy_tax_included === null) throw new AmountFromError(`${inv.id} has no amount`);
    const left = inv.amount_jpy_tax_included - rec.payments.filter((p) => p.invoice_id === inv.id).reduce((a, p) => a + p.amount_jpy, 0);
    if (left <= 0) throw new AmountFromError(`${inv.id} is already paid in full`);
    return { ...values, amount_jpy: left };
  }
  const v = values.amount_jpy_tax_included;
  if (table !== "documents" || typeof v !== "string") return values;
  const m = DOC.exec(v.trim());
  if (!m) return values;
  const [, how, id] = m;
  const src = rec.documents.find((d) => d.id === id);
  if (!src) throw new AmountFromError(`${id} is not in this case`);
  if (src.status === "void" || src.status === "rejected") throw new AmountFromError(`${id} is ${src.status}`);
  if (src.amount_jpy_tax_included === null) throw new AmountFromError(`${id} has no amount`);
  const given = values.related_doc_id;
  if (given !== undefined && given !== null && given !== "" && given !== id) throw new AmountFromError(`related_doc_id is ${String(given)}, but the amount is from ${id}`);
  const label = typeof values.label === "string" ? values.label : "";
  if (!(FROM[String(values.kind)] ?? []).includes(src.kind)) throw new AmountFromError(`${String(values.kind)} cannot take its amount from a ${src.kind}`);
  // an addition stays an addition: 「追加 X-0001」 on one side only would let it pass for the main contract
  const change = (l: string | null) => (isAddition({ label: l }) ? (l ?? "").slice(0, 9) : (l ?? "").includes("追加") ? "?" : "");
  if (change(label) !== change(src.label) || change(label) === "?") throw new AmountFromError(`label and ${id} must both be the same addition 「追加 X-0001」, or neither`);
  const done = (amount: number) => ({ ...values, amount_jpy_tax_included: amount, related_doc_id: id });
  if (how === "same") return done(src.amount_jpy_tax_included);

  if (values.kind !== "invoice") throw new AmountFromError(`${how}: is for an invoice`);
  if (isAddition(src)) throw new AmountFromError(`an addition is invoiced in full: use same:${id}`);
  const current = currentContracts(rec.documents).filter((d) => !isAddition(d));
  if (current.length !== 1 || current[0].id !== id) throw new AmountFromError(`${id} is not the one signed contract in force`);
  const billed = rec.documents.filter((d) => d.kind === "invoice" && d.status !== "void" && d.status !== "rejected" && !isAddition(d));
  const unclear = billed.find((d) => (d.label ?? "").includes("追加") || d.amount_jpy_tax_included === null);
  if (unclear) throw new AmountFromError(`${unclear.id} has no amount or an unclear label`);
  if (how === "half") {
    if (billed.length) throw new AmountFromError(`already invoiced: ${billed.map((d) => d.id).join(", ")}`);
    return done(Math.floor(src.amount_jpy_tax_included / 2));
  }
  if (!billed.length) throw new AmountFromError(`nothing is invoiced yet: use half:${id} or same:${id}`);
  const rest = src.amount_jpy_tax_included - billed.reduce((a, d) => a + (d.amount_jpy_tax_included ?? 0), 0);
  if (rest <= 0) throw new AmountFromError(`${id} is already invoiced in full`);
  return done(rest);
}
