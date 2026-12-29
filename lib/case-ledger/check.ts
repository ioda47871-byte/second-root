/**
 * Case ledger cross-field rules (docs/design/case-ledger-spec.md §4). Pure. `validateCase` = zod parse + these rules;
 * an error blocks the write (store.ts), a warning is printed and kept.
 *
 * The recorder columns (recorded_by / entered_by) are set by the store from the actor of the write (store.ts
 * actor rules), so the AI rules below read them. They guard against honest mistakes (an AI session filling in a
 * decision), not against someone who sets the actor falsely.
 */
import { CaseRecord, parseCaseId, POOL_TABLES, RESERVED_TOPICS, TABLES, TABLE_NAMES, type Row } from "./schema";
import { currentContracts, isAddition } from "./aggregate";
import { leaksIn, normalizeForMatch } from "./learnings";
import { isCustomerApprovalDoc } from "./actor";

export type Finding = { code: string; path: string; message?: string };
export type CheckResult = { ok: boolean; errors: Finding[]; warnings: Finding[]; record: CaseRecord | null };

const AI_ACTORS = new Set(["claude", "codex", "chatgpt"]);
/** Stages only the owner records (store.ts refuses them for actor=claude too). */
export const CLAUDE_FORBIDDEN_STAGES = ["contracted", "paid", "closed", "lost", "cancelled"] as const;
const FINISHED = new Set(["paid", "closed", "lost", "cancelled"]);
/** An open case with no stage change for longer than this is flagged (OPEN_CASE_STALE). */
export const STALE_OPEN_DAYS = 60;
export type CheckOptions = { /** YYYY-MM-DD; default: today (UTC). */ today?: string };
/**
 * Why the hand-over may not be recorded yet, or null: the signed contracts in force with their amounts, and payments up to
 * `on` that cover them. An addition (isAddition) counts on neither side. Whatever could be an addition but is not labelled
 * as one stops the hand-over: its payment would otherwise pass for the balance.
 */
export function unpaidForDelivery(r: Pick<CaseRecord, "documents" | "payments">, on: string): string | null {
  const live = r.documents.filter((d) => d.status !== "void" && d.status !== "rejected");
  const unclear = live.filter((d) => (d.kind === "contract" || d.kind === "invoice") && (d.label ?? "").includes("追加") && !isAddition(d));
  if (unclear.length) return `label of ${ids(unclear)}: write an addition as 「追加 X-0001」 (the change row's id), and leave 「追加」 out of any other label`;
  const contracts = currentContracts(r.documents).filter((d) => !isAddition(d));
  if (contracts.length === 0) return "no signed contract";
  const noAmount = contracts.filter((d) => d.amount_jpy_tax_included === null);
  if (noAmount.length) return `no amount on the signed contract ${ids(noAmount)}`;
  const amount = contracts.reduce((a, d) => a + (d.amount_jpy_tax_included ?? 0), 0);
  const invoices = live.filter((d) => d.kind === "invoice" && !isAddition(d));
  const paidTo = (id: string) => r.payments.filter((p) => p.invoice_id === id && p.received_on <= on).reduce((a, p) => a + p.amount_jpy, 0);
  const blank = invoices.filter((d) => d.amount_jpy_tax_included === null && r.payments.some((p) => p.invoice_id === d.id));
  if (blank.length) return `no amount on the paid invoice ${ids(blank)}`;
  // the invoices may still follow a contract that was later reduced
  const cap = Math.max(amount, ...live.filter((d) => d.kind === "contract" && d.status === "signed" && !isAddition(d)).map((d) => d.amount_jpy_tax_included ?? 0));
  const billed = invoices.reduce((a, d) => a + (d.amount_jpy_tax_included ?? 0), 0);
  if (invoices.length > 1 && billed > cap)
    return `invoices ${ids(invoices)} add up to ${billed}, more than the contract ${ids(contracts)} (${cap} JPY): label an addition 「追加 X-0001」, or void the invoice that was replaced`;
  // what was paid beyond an invoice (an addition sent along with it) does not count towards the contract
  const got = invoices.reduce((a, d) => a + Math.min(paidTo(d.id), d.amount_jpy_tax_included ?? 0), 0);
  if (got >= amount) return null;
  const several = contracts.length > 1 ? "; an amended contract must point to the contract it replaces (related_doc_id)" : "";
  const over = invoices.filter((d) => paidTo(d.id) > (d.amount_jpy_tax_included ?? 0));
  const split = over.length ? `; more was paid on ${ids(over)} than invoiced: record one payment per invoice` : "";
  return `received ${got} of ${amount} JPY for ${ids(contracts)}${several}${split}`;
}
const ids = (rows: { id: string }[]) => rows.map((d) => d.id).join(", ");

/** What a NEW stage entry may not claim: a hand-over that is unpaid or in the future, or closing a case never handed over. */
export function stageEntryProblem(r: CaseRecord, index: number, today: string): { code: string; message: string } | null {
  const h = r.stage_history[index];
  if (h.stage === "closed" && !r.stage_history.slice(0, index).some((x) => x.stage === "delivered"))
    return { code: "CLOSED_WITHOUT_DELIVERY", message: "record delivered first (a case that ended without a hand-over is lost or cancelled)" };
  if (h.stage !== "delivered") return null;
  if (h.on > today) return { code: "DELIVERED_IN_FUTURE", message: `${h.on} is after today (${today})` };
  const why = unpaidForDelivery(r, h.on);
  return why ? { code: "DELIVERED_BEFORE_PAYMENT", message: why } : null;
}
/** Rank of each stage. The balance is invoiced and paid before the hand-over; older cases did it the other way round. */
const ORDER: Partial<Record<string, number>> = { lead: 0, meeting: 1, proposal: 2, contracted: 3, production: 4, invoiced: 5, paid: 5, delivered: 5, closed: 6 };
/** Looks like an Issue / PR number or a bare number: S380, #263, PR417, 263. */
const ISSUE_LIKE = /^(#|S|I|PR|ISSUE)?-?\d{2,}$/i;

export function checkRules(r: CaseRecord, opts: CheckOptions = {}): { errors: Finding[]; warnings: Finding[] } {
  const errors: Finding[] = [];
  const warnings: Finding[] = [];
  const err = (code: string, path: string, message?: string) => errors.push({ code, path, message });
  const warn = (code: string, path: string, message?: string) => warnings.push({ code, path, message });

  const id = parseCaseId(r.case_id);
  if (id && id.fictional !== r.fictional) err("FICTIONAL_MISMATCH", "case_id", "CASEF- ids and only they are fictional");
  if (id?.pool) {
    for (const t of TABLE_NAMES) if (!(POOL_TABLES as readonly string[]).includes(t) && (r[t] as Row[]).length > 0) err("POOL_ROW_NOT_ALLOWED", t, "a sales pool holds sales time, sales expenses and notes only");
    r.time_entries.forEach((t, i) => {
      if (t.purpose !== "sales") err("POOL_PURPOSE_NOT_SALES", `time_entries[${i}]`);
    });
    if (r.stage !== "lead") err("POOL_STAGE", "stage");
  }

  // private terms: a real case names at least one (the shop's name), so its learnings are checked against it
  if (!id?.pool && r.private_terms.length === 0) {
    if (r.fictional) warn("PRIVATE_TERMS_EMPTY", "private_terms", "add the words that identify the case (terms --add)");
    else err("PRIVATE_TERMS_EMPTY", "private_terms", "a real case needs at least one private term (the shop's name)");
  }
  // an open case that has not moved for a long time
  if (!id?.pool && !FINISHED.has(r.stage)) {
    const today = opts.today ?? new Date().toISOString().slice(0, 10);
    const lastOn = r.stage_history[r.stage_history.length - 1].on;
    const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${lastOn}T00:00:00Z`)) / 86_400_000;
    if (days > STALE_OPEN_DAYS) warn("OPEN_CASE_STALE", "stage", `no stage change for ${Math.floor(days)} days`);
  }

  // pseudonym: never Issue-like, never the title or a private term
  const pseu = normalizeForMatch(r.pseudonym);
  const title = normalizeForMatch(r.title);
  if (ISSUE_LIKE.test(r.pseudonym) || /#\d/.test(r.pseudonym)) err("PSEUDONYM_IDENTIFYING", "pseudonym", "looks like an Issue / PR number");
  else if (pseu.length >= 2 && (title.includes(pseu) || pseu.includes(title))) err("PSEUDONYM_IDENTIFYING", "pseudonym", "matches the title");
  else if (r.private_terms.some((t) => normalizeForMatch(t).length >= 2 && pseu.includes(normalizeForMatch(t)))) err("PSEUDONYM_IDENTIFYING", "pseudonym", "contains a private term");

  // stage history: dated in order, and the current stage is its last entry
  const last = r.stage_history[r.stage_history.length - 1];
  if (last.stage !== r.stage) err("STAGE_HISTORY_MISMATCH", "stage");
  for (let i = 1; i < r.stage_history.length; i++) {
    if (r.stage_history[i].on < r.stage_history[i - 1].on) err("STAGE_HISTORY_ORDER", `stage_history[${i}]`);
    const a = ORDER[r.stage_history[i - 1].stage];
    const b = ORDER[r.stage_history[i].stage];
    if (a !== undefined && b !== undefined && b < a) warn("STAGE_WENT_BACK", `stage_history[${i}]`);
  }
  // a contract, a payment and closing the case are the owner's to record
  r.stage_history.forEach((h, i) => {
    if (h.by === "claude" && (CLAUDE_FORBIDDEN_STAGES as readonly string[]).includes(h.stage)) err("STAGE_DECIDED_BY_CLAUDE", `stage_history[${i}]`);
  });

  // row ids: unique within their table, with the table's letter
  for (const t of TABLE_NAMES) {
    const seen = new Set<string>();
    (r[t] as Row[]).forEach((row, i) => {
      const rid = String(row.id);
      if (!rid.startsWith(`${TABLES[t].prefix}-`)) err("ROW_ID_PREFIX", `${t}[${i}]`);
      if (seen.has(rid)) err("ROW_ID_DUPLICATE", `${t}[${i}]`, rid);
      seen.add(rid);
    });
  }

  // hearing: confirmed / producer proposal / unconfirmed never merge; AI never decides
  const hearingIds = new Set(r.hearing.map((h) => h.id));
  r.hearing.forEach((h, i) => {
    const p = `hearing[${i}]`;
    const reserved = (RESERVED_TOPICS as readonly string[]).includes(h.topic);
    if (h.status === "confirmed") {
      if (!h.decided_by || !h.decided_on) err("CONFIRMED_WITHOUT_DECIDER", p, "a confirmed item needs decided_by (customer/owner) and decided_on");
      if (h.source === "claude_draft") err("AI_DRAFT_CONFIRMED", p, "an AI draft is never a confirmed item; record the customer's or owner's words as a new item");
      if (h.recorded_by === "claude") err("CONFIRMED_BY_CLAUDE", p, "only the owner records a confirmed item; Claude records it as unconfirmed with its evidence");
    } else if (h.decided_by || h.decided_on) {
      err("DECIDER_ON_OPEN_ITEM", p, "only confirmed items have a decider");
    }
    if (reserved && h.source === "claude_draft") err("AI_PROPOSES_RESERVED_TOPIC", p, "price, contract terms and the customer's wishes are never drafted by AI");
    if (h.status === "producer_proposal" && h.source === "customer_words") warn("PROPOSAL_FROM_CUSTOMER_WORDS", p);
    if (h.superseded_by && (!hearingIds.has(h.superseded_by) || h.superseded_by === h.id)) err("SUPERSEDED_BY_UNKNOWN", p);
  });

  // materials: dates follow the status; verified means rights and consent are settled, by the owner
  r.materials.forEach((mat, i) => {
    const p = `materials[${i}]`;
    if (mat.status === "requested" && !mat.requested_on) warn("REQUESTED_WITHOUT_DATE", p);
    if ((mat.status === "received" || mat.status === "verified") && !mat.received_on) err("RECEIVED_WITHOUT_DATE", p);
    if (mat.status === "verified") {
      if (!mat.verified_on || mat.verified_by !== "owner") err("VERIFIED_WITHOUT_OWNER", p);
      const rightsOk =
        mat.rights_holder !== "unknown" &&
        mat.usage_consent !== "none" &&
        mat.people_in_material !== "unknown" &&
        (mat.people_in_material === "no" ? true : mat.person_consent === "verbal" || mat.person_consent === "written");
      if (!rightsOk) err("MATERIAL_RIGHTS_INCOMPLETE", p, "verified needs a known rights holder, usage consent and (if people appear) their consent");
      if (mat.usage_consent === "verbal" && !mat.consent_ref) warn("VERBAL_CONSENT_WITHOUT_REF", p);
    } else if (mat.verified_on || mat.verified_by) {
      err("VERIFIED_FIELDS_ON_UNVERIFIED", p);
    }
    if (mat.people_in_material === "no" && mat.person_consent !== "not_needed") warn("PERSON_CONSENT_NOT_NEEDED", p);
  });

  // spec changes: approval is a person's decision with a date; Claude never approves nor judges the contract alone
  r.spec_changes.forEach((c, i) => {
    const p = `spec_changes[${i}]`;
    if (c.status === "approved" || c.status === "done") {
      if (!c.approved_by || !c.approved_on) err("APPROVED_WITHOUT_APPROVER", p);
      if (c.recorded_by === "claude") err("APPROVAL_BY_CLAUDE", p, "only the owner records an approval");
    } else if (c.status !== "rejected" && (c.approved_by || c.approved_on)) {
      err("APPROVER_ON_OPEN_CHANGE", p);
    }
    if (c.recorded_by === "claude" && (c.scope !== "unknown" || c.counts_as_revision !== null) && !c.evidence_ref) {
      err("CONTRACT_JUDGEMENT_WITHOUT_EVIDENCE", p, "scope and revision counting are contract judgements: unknown/null, or the owner's evidence");
    }
    if (c.status === "done" && c.counts_as_revision === null) warn("REVISION_NOT_JUDGED", p);
  });

  // time: who × what are consistent; AI time names its capacity pool and runs
  r.time_entries.forEach((t, i) => {
    const p = `time_entries[${i}]`;
    if ((t.kind === "customer_wait") !== (t.purpose === "waiting")) err("WAIT_PURPOSE_MISMATCH", p, "customer_wait ⇔ purpose waiting");
    if (t.kind === "owner_bound" && t.actor !== "owner") err("ACTOR_KIND_MISMATCH", p);
    if (t.kind === "ai_processing" && !AI_ACTORS.has(t.actor)) err("ACTOR_KIND_MISMATCH", p);
    if (t.kind === "customer_wait" && t.actor !== "customer") err("ACTOR_KIND_MISMATCH", p);
    if (t.kind === "ai_processing" && t.ai_pool === null) err("AI_POOL_MISSING", p, "AI time records the usage pool it drew from (capacity cost)");
    if (t.kind === "ai_processing" && t.ai_runs === null) err("AI_RUNS_MISSING", p, "AI time records how many runs it took (capacity cost)");
    if (t.kind !== "ai_processing" && (t.ai_pool !== null || t.ai_runs !== null)) err("AI_FIELDS_ON_NON_AI", p);
    if ((t.started_at === null) !== (t.ended_at === null)) err("CLOCK_HALF", p);
    if (t.started_at && t.ended_at) {
      const span = (Date.parse(t.ended_at) - Date.parse(t.started_at)) / 60000;
      if (!(span > 0)) err("CLOCK_ORDER", p);
      else if (t.minutes > Math.ceil(span) + 1) err("MINUTES_EXCEED_CLOCK", p);
      if (t.basis === "estimated") warn("CLOCK_ON_ESTIMATE", p);
    }
    if (t.basis === "measured" && t.started_at === null && t.kind !== "customer_wait") warn("MEASURED_WITHOUT_CLOCK", p);
  });

  // money: amounts on documents are entered by the owner; Claude may enter an expense only from a receipt
  r.expenses.forEach((e, i) => {
    if (e.entered_by === "claude" && !e.receipt_ref) err("EXPENSE_WITHOUT_RECEIPT", `expenses[${i}]`);
    if (e.paid_by === "second_root" && e.basis === "measured" && !e.receipt_ref) warn("MEASURED_EXPENSE_WITHOUT_RECEIPT", `expenses[${i}]`);
  });
  const docs = new Map(r.documents.map((d) => [d.id, d]));
  r.documents.forEach((d, i) => {
    const p = `documents[${i}]`;
    if (d.amount_jpy_tax_included !== null && d.entered_by !== "owner") err("AMOUNT_NOT_OWNER_ENTERED", p, "a quoted / contracted / invoiced amount is the owner's decision");
    if (d.entered_by === "claude" && isCustomerApprovalDoc(d)) err("CUSTOMER_APPROVAL_BY_CLAUDE", p, "a quote accepted, a contract past its draft or an invoice paid is the customer's decision, recorded by the owner");
    if (d.entered_by === "claude" && (d.due_on !== null || d.label !== null) && !d.doc_ref) err("CONTRACT_JUDGEMENT_WITHOUT_EVIDENCE", p, "a due date or a payment label is a term: null, or the document it comes from");
    if (["sent", "accepted", "signed", "paid"].includes(d.status) && !d.issued_on) err("ISSUED_WITHOUT_DATE", p);
    if (d.related_doc_id && (!docs.has(d.related_doc_id) || d.related_doc_id === d.id)) err("RELATED_DOC_UNKNOWN", p);
    if (d.kind === "contract" && d.status === "accepted") warn("CONTRACT_ACCEPTED_NOT_SIGNED", p);
  });
  const paidByInvoice = new Map<string, number>();
  r.payments.forEach((pay, i) => {
    const inv = docs.get(pay.invoice_id);
    if (!inv || inv.kind !== "invoice") err("PAYMENT_INVOICE_UNKNOWN", `payments[${i}]`);
    paidByInvoice.set(pay.invoice_id, (paidByInvoice.get(pay.invoice_id) ?? 0) + pay.amount_jpy);
  });
  for (const [did, sum] of paidByInvoice) {
    const inv = docs.get(did);
    if (inv?.amount_jpy_tax_included != null && sum > inv.amount_jpy_tax_included) warn("PAYMENT_EXCEEDS_INVOICE", `documents.${did}`);
  }

  // notes: a publishable learning has an anonymised summary
  r.improvement_notes.forEach((n, i) => {
    const p = `improvement_notes[${i}]`;
    if (n.publishable && !n.public_summary) err("PUBLISHABLE_WITHOUT_SUMMARY", p);
    if (n.public_summary) {
      const leaks = leaksIn(n.public_summary, r);
      // a publishable learning that leaks is refused; an ordinary (not publishable) note only gets a warning
      if (leaks.length > 0) (n.publishable ? err : warn)(n.publishable ? "LEARNING_NOT_ANONYMOUS" : "SUMMARY_NOT_ANONYMOUS", p, leaks.map((l) => l.code).join(","));
    }
  });

  return { errors, warnings };
}

/** Parse + rules. Never throws on bad input. */
export function validateCase(input: unknown, opts: CheckOptions = {}): CheckResult {
  const parsed = CaseRecord.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => ({ code: "SCHEMA", path: i.path.join("."), message: i.message })),
      warnings: [],
      record: null,
    };
  }
  const { errors, warnings } = checkRules(parsed.data, opts);
  return { ok: errors.length === 0, errors, warnings, record: parsed.data };
}
