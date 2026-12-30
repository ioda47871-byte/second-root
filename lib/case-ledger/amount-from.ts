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

const inForce = (d: { status: string }) => d.status !== "void" && d.status !== "rejected";
/** "" the main contract's side, 「追加 X-0001」 an addition, null when the label says 追加 in another form. */
const changeOf = (label: string | null) => (isAddition({ label }) ? (label ?? "").slice(0, 9) : (label ?? "").includes("追加") ? null : "");

export function resolveAmountFrom(rec: Pick<CaseRecord, "documents" | "payments">, table: TableName, values: Record<string, unknown>): Record<string, unknown> {
  if (table === "payments" && values.amount_jpy === "unpaid") {
    const inv = rec.documents.find((d) => d.id === values.invoice_id);
    if (!inv || inv.kind !== "invoice") throw new AmountFromError("invoice_id is not an invoice of this case");
    if (!inForce(inv) || inv.status === "not_started" || inv.status === "drafted") throw new AmountFromError(`${inv.id} is ${inv.status}`);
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
  if (!inForce(src)) throw new AmountFromError(`${id} is ${src.status}`);
  if (src.amount_jpy_tax_included === null) throw new AmountFromError(`${id} has no amount`);
  const change = changeOf(typeof values.label === "string" ? values.label : null);
  const kind = String(values.kind);
  if (!(FROM[kind] ?? []).includes(src.kind)) throw new AmountFromError(`${kind} cannot take its amount from a ${src.kind}`);
  // an addition stays an addition: 「追加 X-0001」 on one side only would let it pass for the main contract
  if (change === null || change !== changeOf(src.label)) throw new AmountFromError(`label and ${id} must both be the same addition 「追加 X-0001」, or neither`);

  const mine = rec.documents.filter((d) => inForce(d) && changeOf(d.label) === change);
  const signed = currentContracts(rec.documents).filter((d) => changeOf(d.label) === change);
  const given = values.related_doc_id ? String(values.related_doc_id) : null;
  const done = (amount: number, related = id) => {
    if (given !== null && given !== related) throw new AmountFromError(`related_doc_id is ${given}, but it should be ${related}`);
    return { ...values, amount_jpy_tax_included: amount, related_doc_id: related };
  };
  const paid = (invoice: string) => rec.payments.filter((p) => p.invoice_id === invoice).reduce((a, p) => a + p.amount_jpy, 0);

  if (src.kind === "quote") {
    const newer = mine.filter((d) => d.kind === "quote").at(-1);
    if (newer && newer.id !== id) throw new AmountFromError(`${newer.id} is a newer quote`);
    if (src.status === "not_started" || src.status === "drafted" || (kind === "invoice" && src.status !== "accepted")) throw new AmountFromError(`${id} is only ${src.status}`);
  }
  if (src.kind === "contract" && (signed.length !== 1 || signed[0].id !== id)) throw new AmountFromError(`${id} is not the one signed contract in force`);

  if (kind === "contract") {
    if (how !== "same") throw new AmountFromError(`${how}: is for an invoice`);
    if (!signed.length) return done(src.amount_jpy_tax_included);
    // an amendment must point to the contract it replaces, or both would count
    if (signed.length > 1 || given === null) throw new AmountFromError(`${signed.map((d) => d.id).join(", ")} is already signed: an amendment needs related_doc_id=${signed[0].id}`);
    return done(src.amount_jpy_tax_included, signed[0].id);
  }
  if (kind === "receipt") {
    if (how !== "same") throw new AmountFromError(`${how}: is for an invoice`);
    if (paid(id) !== src.amount_jpy_tax_included) throw new AmountFromError(`received ${paid(id)} of ${src.amount_jpy_tax_included} JPY for ${id}`);
    const before = rec.documents.find((d) => d.kind === "receipt" && inForce(d) && d.related_doc_id === id);
    if (before) throw new AmountFromError(`${before.id} is already the receipt for ${id}`);
    return done(src.amount_jpy_tax_included);
  }

  // invoices
  if (src.kind === "quote" && (change === "" || signed.length)) throw new AmountFromError("invoice from the signed contract, not from the quote");
  const loose = rec.documents.find((d) => d.kind === "invoice" && inForce(d) && (changeOf(d.label) === null || (changeOf(d.label) === change && d.amount_jpy_tax_included === null)));
  if (loose) throw new AmountFromError(`${loose.id} has no amount or an unclear label`);
  const stray = rec.documents.find((d) => d.kind === "invoice" && (inForce(d) ? paid(d.id) > (d.amount_jpy_tax_included ?? 0) : paid(d.id) > 0));
  if (stray) throw new AmountFromError(`money was received on ${stray.id} beyond what it asks for (${stray.status}): work out the amount by hand`);
  const billed = mine.filter((d) => d.kind === "invoice");
  if (how !== "rest" && billed.length) throw new AmountFromError(`already invoiced: ${billed.map((d) => d.id).join(", ")}`);
  if (how === "same") return done(src.amount_jpy_tax_included);
  if (change !== "") throw new AmountFromError(`an addition is invoiced in full: use same:${id}`);
  if (how === "half") return done(Math.floor(src.amount_jpy_tax_included / 2));
  if (!billed.length) throw new AmountFromError(`nothing is invoiced yet: use half:${id} or same:${id}`);
  const rest = src.amount_jpy_tax_included - billed.reduce((a, d) => a + (d.amount_jpy_tax_included ?? 0), 0);
  if (rest <= 0) throw new AmountFromError(`${id} is already invoiced in full`);
  return done(rest);
}
