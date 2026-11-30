/**
 * Case ledger cross-field rules (docs/design/case-ledger-spec.md §4). Pure. `validateCase` = zod parse + these rules;
 * an error blocks the write (store.ts), a warning is printed and kept.
 */
import { CASE_ID_RE, CaseRecord, RESERVED_TOPICS, TABLES, TABLE_NAMES, type Row } from "./schema";
import { leaksIn } from "./learnings";

export type Finding = { code: string; path: string; message?: string };
export type CheckResult = { ok: boolean; errors: Finding[]; warnings: Finding[]; record: CaseRecord | null };

const AI_ACTORS = new Set(["claude", "codex", "chatgpt"]);
const ORDER = ["lead", "meeting", "proposal", "contracted", "production", "delivered", "invoiced", "paid", "closed"];

export function checkRules(r: CaseRecord): { errors: Finding[]; warnings: Finding[] } {
  const errors: Finding[] = [];
  const warnings: Finding[] = [];
  const err = (code: string, path: string, message?: string) => errors.push({ code, path, message });
  const warn = (code: string, path: string, message?: string) => warnings.push({ code, path, message });

  const m = CASE_ID_RE.exec(r.case_id);
  if (m && (m[1] === "F") !== r.fictional) err("FICTIONAL_MISMATCH", "case_id", "CASEF- ids and only they are fictional");

  // stage history: dated in order, and the current stage is its last entry
  const last = r.stage_history[r.stage_history.length - 1];
  if (last.stage !== r.stage) err("STAGE_HISTORY_MISMATCH", "stage");
  for (let i = 1; i < r.stage_history.length; i++) {
    if (r.stage_history[i].on < r.stage_history[i - 1].on) err("STAGE_HISTORY_ORDER", `stage_history[${i}]`);
    const a = ORDER.indexOf(r.stage_history[i - 1].stage);
    const b = ORDER.indexOf(r.stage_history[i].stage);
    if (a >= 0 && b >= 0 && b < a) warn("STAGE_WENT_BACK", `stage_history[${i}]`);
  }

  // row ids: unique within their table, with the table's letter
  for (const t of TABLE_NAMES) {
    const seen = new Set<string>();
    (r[t] as Row[]).forEach((row, i) => {
      const id = String(row.id);
      if (!id.startsWith(`${TABLES[t].prefix}-`)) err("ROW_ID_PREFIX", `${t}[${i}]`);
      if (seen.has(id)) err("ROW_ID_DUPLICATE", `${t}[${i}]`, id);
      seen.add(id);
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
      if (h.recorded_by === "claude" && !h.evidence_ref) err("AI_RECORDED_WITHOUT_EVIDENCE", p, "Claude may transcribe a decision only with the evidence it came from");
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

  // spec changes: approval is a person's decision with a date
  r.spec_changes.forEach((c, i) => {
    const p = `spec_changes[${i}]`;
    if (c.status === "approved" || c.status === "done") {
      if (!c.approved_by || !c.approved_on) err("APPROVED_WITHOUT_APPROVER", p);
      if (c.recorded_by === "claude" && !c.evidence_ref) err("AI_RECORDED_WITHOUT_EVIDENCE", p);
    } else if (c.status !== "rejected" && (c.approved_by || c.approved_on)) {
      err("APPROVER_ON_OPEN_CHANGE", p);
    }
    if (c.status === "done" && c.counts_as_revision === null) warn("REVISION_NOT_JUDGED", p);
  });

  // time: who × what are consistent; AI time names its capacity pool
  r.time_entries.forEach((t, i) => {
    const p = `time_entries[${i}]`;
    if ((t.kind === "customer_wait") !== (t.purpose === "waiting")) err("WAIT_PURPOSE_MISMATCH", p, "customer_wait ⇔ purpose waiting");
    if (t.kind === "owner_bound" && t.actor !== "owner") err("ACTOR_KIND_MISMATCH", p);
    if (t.kind === "ai_processing" && !AI_ACTORS.has(t.actor)) err("ACTOR_KIND_MISMATCH", p);
    if (t.kind === "customer_wait" && t.actor !== "customer") err("ACTOR_KIND_MISMATCH", p);
    if (t.kind === "ai_processing" && t.ai_pool === null) err("AI_POOL_MISSING", p, "AI time records the usage pool it drew from (capacity cost)");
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
  for (const [id, sum] of paidByInvoice) {
    const inv = docs.get(id);
    if (inv?.amount_jpy_tax_included != null && sum > inv.amount_jpy_tax_included) warn("PAYMENT_EXCEEDS_INVOICE", `documents.${id}`);
  }

  // notes: a publishable learning has an anonymised summary
  r.improvement_notes.forEach((n, i) => {
    const p = `improvement_notes[${i}]`;
    if (n.publishable && !n.public_summary) err("PUBLISHABLE_WITHOUT_SUMMARY", p);
    if (n.public_summary) {
      const leaks = leaksIn(n.public_summary, r);
      if (leaks.length > 0) err(n.publishable ? "LEARNING_NOT_ANONYMOUS" : "SUMMARY_NOT_ANONYMOUS", p, leaks.map((l) => l.code).join(","));
    }
  });

  return { errors, warnings };
}

/** Parse + rules. Never throws on bad input. */
export function validateCase(input: unknown): CheckResult {
  const parsed = CaseRecord.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => ({ code: "SCHEMA", path: i.path.join("."), message: i.message })),
      warnings: [],
      record: null,
    };
  }
  const { errors, warnings } = checkRules(parsed.data);
  return { ok: errors.length === 0, errors, warnings, record: parsed.data };
}
