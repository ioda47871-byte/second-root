/**
 * An amount taken from a document already in the case, instead of typing it again (docs/design/case-ledger-spec.md §4.6).
 *
 *   documents  amount_jpy_tax_included = same:D-0001   the same amount as that document
 *                                        half:D-0002   the first half of the signed contract (an odd yen goes to the rest)
 *                                        rest:D-0002   the signed contract less what is already invoiced
 *   payments   amount_jpy              = unpaid        what is still unpaid on invoice_id
 *
 * It only saves typing: the result is an ordinary amount, so an owner still retypes it on a terminal and actor=claude
 * is still refused. Only the plain way is covered (quote → contract → invoices → payment → receipt, and one-off additions);
 * an amended contract is typed. Anything unclear is an error; an amount is never guessed.
 */
import { currentContracts } from "./aggregate";
import type { CaseRecord, TableName } from "./schema";

export class AmountFromError extends Error {}
/** Which document may take its amount from which: a quote is always typed by the owner. */
const FROM: Record<string, string[]> = { contract: ["quote"], invoice: ["quote", "contract"], receipt: ["invoice"] };
const DOC = /^(same|half|rest):(D-\d{4})$/;

const inForce = (d: { status: string }) => d.status !== "void" && d.status !== "rejected";
/** Labels that say nothing beyond the main contract. Any other wording may be an addition, so it is not guessed. */
const MAIN_LABELS = ["", "着手金", "残金", "中間金", "全額"];
/** "" the main contract's side, 「追加 X-0001」 one addition, null anything else. */
const changeOf = (label: string | null) => {
  const l = (label ?? "").trim();
  return MAIN_LABELS.includes(l) ? "" : /^追加 X-\d{4}$/.test(l) ? l : null;
};
const BY_HAND = "write the amount yourself in the Excel 書類 sheet";
const isDraft = (d: { status: string }) => d.status === "not_started" || d.status === "drafted";

type Docs = CaseRecord["documents"];
/** First of all: every document that was sent must say which side it is on, and each side has at most one signed contract in force. */
function refuseUnclear(documents: Docs, change: string | null) {
  const odd = documents.find((d) => inForce(d) && !isDraft(d) && changeOf(d.label) === null);
  if (odd) throw new AmountFromError(`${odd.id} has an unclear label (use 着手金 / 残金 / 追加 X-0001): ${BY_HAND}`);
  const signed = currentContracts(documents).filter((d) => changeOf(d.label) === change);
  if (signed.length > 1) throw new AmountFromError(`${signed.map((d) => d.id).join(", ")} are both signed: an amended contract needs related_doc_id = the contract it replaces`);
}
/** Money is taken or receipted only while the invoices fit what is agreed now: the signed contract, or for an addition without one its newest quote. */
function refuseOverBilled(documents: Docs, inv: Docs[number]) {
  const change = changeOf(inv.label);
  refuseUnclear(documents, change);
  const mine = documents.filter((d) => inForce(d) && changeOf(d.label) === change);
  const quote = change === "" || mine.some((d) => d.kind === "contract") ? undefined : mine.filter((d) => d.kind === "quote" && !isDraft(d)).at(-1);
  const agreed = currentContracts(mine)[0] ?? (quote?.status === "accepted" ? quote : undefined);
  if (!agreed || agreed.amount_jpy_tax_included === null) throw new AmountFromError(`no signed contract with an amount behind ${inv.id}: ${BY_HAND}`);
  const billed = mine.filter((d) => d.kind === "invoice").reduce((a, d) => a + (d.amount_jpy_tax_included ?? 0), 0);
  if (billed > agreed.amount_jpy_tax_included)
    throw new AmountFromError(`the invoices add up to ${billed}, more than ${agreed.id} (${agreed.amount_jpy_tax_included} JPY): void the old invoice and send a new one`);
}

export function resolveAmountFrom(rec: Pick<CaseRecord, "documents" | "payments">, table: TableName, values: Record<string, unknown>): Record<string, unknown> {
  if (table === "payments" && values.amount_jpy === "unpaid") {
    const inv = rec.documents.find((d) => d.id === values.invoice_id);
    if (!inv || inv.kind !== "invoice") throw new AmountFromError("invoice_id is not an invoice of this case");
    if (!inForce(inv) || isDraft(inv)) throw new AmountFromError(`${inv.id} is ${inv.status}`);
    if (inv.amount_jpy_tax_included === null) throw new AmountFromError(`${inv.id} has no amount`);
    refuseOverBilled(rec.documents, inv);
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
  if (change === null || change !== changeOf(src.label)) throw new AmountFromError(`label and ${id} must both be the same addition 「追加 X-0001」, or both the main contract (no label, 着手金, 残金, 中間金, 全額)`);

  refuseUnclear(rec.documents, change);

  const mine = rec.documents.filter((d) => inForce(d) && changeOf(d.label) === change);
  const signed = currentContracts(rec.documents).filter((d) => changeOf(d.label) === change);
  const given = values.related_doc_id ? String(values.related_doc_id) : null;
  if (given !== null && given !== id) throw new AmountFromError(`related_doc_id is ${given}, but the amount is from ${id}`);
  const done = (amount: number) => ({ ...values, amount_jpy_tax_included: amount, related_doc_id: id });
  const paid = (invoice: string) => rec.payments.filter((p) => p.invoice_id === invoice).reduce((a, p) => a + p.amount_jpy, 0);

  if (src.kind === "quote") {
    const newer = mine.filter((d) => d.kind === "quote" && !isDraft(d)).at(-1);
    if (newer && newer.id !== id && !isDraft(src)) throw new AmountFromError(`${newer.id} is a newer quote`);
    if (isDraft(src) || (kind === "invoice" && src.status !== "accepted")) throw new AmountFromError(`${id} is only ${src.status}`);
  }
  if (src.kind === "contract" && (signed.length !== 1 || signed[0].id !== id)) throw new AmountFromError(`${id} is not the one signed contract in force (${signed.map((d) => d.id).join(", ") || "none is signed"})`);

  if (kind === "contract") {
    if (how !== "same") throw new AmountFromError(`${how}: is for an invoice`);
    if (signed.length) throw new AmountFromError(`${signed.map((d) => d.id).join(", ")} is already signed: for an amended contract, ${BY_HAND}, with related_doc_id = the contract it replaces`);
    return done(src.amount_jpy_tax_included);
  }
  if (kind === "receipt") {
    if (how !== "same") throw new AmountFromError(`${how}: is for an invoice`);
    if (isDraft(src)) throw new AmountFromError(`${id} is only ${src.status}`);
    refuseOverBilled(rec.documents, src);
    if (paid(id) !== src.amount_jpy_tax_included) throw new AmountFromError(`received ${paid(id)} of ${src.amount_jpy_tax_included} JPY for ${id}`);
    const before = mine.find((d) => d.kind === "receipt" && (d.related_doc_id === id || !rec.documents.some((x) => x.id === d.related_doc_id && x.kind === "invoice")));
    if (before) throw new AmountFromError(before.related_doc_id === id ? `${before.id} is already the receipt for ${id}` : `${before.id} does not say which invoice it is for (related_doc_id)`);
    return done(src.amount_jpy_tax_included);
  }

  // invoices
  if (src.kind === "quote" && (change === "" || mine.some((d) => d.kind === "contract"))) throw new AmountFromError("invoice from the signed contract, not from the quote");
  const loose = rec.documents.find((d) => d.kind === "invoice" && inForce(d) && (changeOf(d.label) ?? change) === change && (changeOf(d.label) === null || d.amount_jpy_tax_included === null));
  if (loose) throw new AmountFromError(`${loose.id} has no amount or an unclear label (use 着手金 / 残金 / 追加 X-0001): ${BY_HAND}`);
  const stray = rec.documents.find((d) => d.kind === "invoice" && changeOf(d.label) === change && (inForce(d) ? paid(d.id) > (d.amount_jpy_tax_included ?? 0) : paid(d.id) > 0));
  if (stray) throw new AmountFromError(`money was received on ${stray.id} beyond what it asks for (${stray.status}): ${BY_HAND}`);
  const billed = mine.filter((d) => d.kind === "invoice");
  if (how !== "rest" && billed.length) throw new AmountFromError(`already invoiced: ${billed.map((d) => d.id).join(", ")}; to send it again, void the old one first${change === "" ? `, or use rest:${id}` : `; if the addition itself changed, ${BY_HAND}`}`);
  if (how === "same") return done(src.amount_jpy_tax_included);
  if (change !== "") throw new AmountFromError(`an addition is invoiced in full: use same:${id}`);
  if (how === "half") return done(Math.floor(src.amount_jpy_tax_included / 2));
  if (!billed.length) throw new AmountFromError(`nothing is invoiced yet: use half:${id} or same:${id}`);
  // an extra invoice without a label looks like the main one: at least it must say which contract it follows
  const alone = billed.find((d) => d.related_doc_id === null);
  if (alone) throw new AmountFromError(`${alone.id} does not say which contract it follows (related_doc_id): ${BY_HAND}`);
  const rest = src.amount_jpy_tax_included - billed.reduce((a, d) => a + (d.amount_jpy_tax_included ?? 0), 0);
  if (rest <= 0) throw new AmountFromError(`${id} is already invoiced in full; if the contract was reduced, void the old invoice first`);
  return done(rest);
}
