/**
 * Sales time without double entry (docs/design/sales-research-record-spec.md §5).
 *
 * ONE canonical place: the research record's `effort` and `costs` rows are canonical for the sales time and sales
 * costs spent on a candidate BEFORE it becomes a case. The case ledger's view is DERIVED here, in memory, at read
 * time — nothing is copied into a case.json:
 *   - a candidate linked to a case (case_links) → its rows are added to that case as purpose=sales time / expenses;
 *   - every other candidate → its rows go to the month's sales pool CASE-POOL-YYYYMM (created in memory if the ledger
 *     has no pool file for that month).
 * From min(linked_on, case opened_on) on, the research record refuses effort / costs for that candidate
 * (EFFORT_AFTER_CASE_LINK): from then on the case ledger is canonical. Re-linking or relabelling needs no data move, because nothing was copied.
 *
 * Manual sales-purpose rows in the ledger stay what they are: pool rows are ONLY for sales work not tied to a
 * registered candidate. Possible double entries are reported, never merged: a ledger row carrying the derived note
 * (LEDGER_ROW_COPIES_RESEARCH), a linked case's sales row dated on or before min(linked_on, case opened_on)
 * (LEDGER_SALES_ROW_BEFORE_LINK), a pool row with the same day and minutes as an unlinked candidate's research time
 * (LEDGER_POOL_ROW_MATCHES_RESEARCH). A link to a case missing from the ledger counts the time in the month's pool
 * (LINKED_CASE_NOT_IN_LEDGER).
 */
import type { CaseRecord, Expense, TimeEntry } from "../case-ledger/schema";
import { CASE_SCHEMA, parseCaseId } from "../case-ledger/schema";
import type { ResearchRecord, SalesCost } from "./schema";

export type BridgeWarning = { code: string; path: string; message?: string };
export type BridgeResult = {
  records: CaseRecord[];
  derived_time_entries: number;
  derived_expenses: number;
  synthesized_pools: string[];
  warnings: BridgeWarning[];
};

export const DERIVED_NOTE_PREFIX = "derived:sales-research";

const COST_TO_EXPENSE: Record<SalesCost["category"], Expense["category"]> = {
  travel: "travel",
  printing: "other",
  postage: "other",
  advertising: "other",
  software: "software",
  outsourcing: "outsourcing",
  other: "other",
};

function emptyPool(id: string, month: string, fictional: boolean): CaseRecord {
  return {
    schema: CASE_SCHEMA,
    case_id: id,
    fictional,
    title: `営業プール ${month} (研究の記録から導出)`,
    pseudonym: `pool-${month.replace("-", "")}`,
    private_terms: [],
    trade: "other",
    stage: "lead",
    stage_history: [{ stage: "lead", on: `${month}-01`, by: "owner", note: null }],
    opened_on: `${month}-01`,
    links: { sales_prospect_id: null, sales_outreach_id: null, private_csv_ref: null, source_sha256: null },
    tax_treatment: "unknown",
    hearing: [],
    materials: [],
    spec_changes: [],
    time_entries: [],
    expenses: [],
    documents: [],
    payments: [],
    improvement_notes: [],
    imports: [],
    revision: 1,
    updated_at: `${month}-01T00:00:00Z`,
  } as CaseRecord;
}

const seq = (prefix: string, n: number) => `${prefix}-${String(n).padStart(4, "0")}`;
const maxNum = (rows: Array<{ id: string }>) => rows.reduce((m, r) => Math.max(m, Number(r.id.slice(2)) || 0), 0);

/**
 * The ledger records with the research record's pre-case sales time and costs merged in (in memory). The input
 * records are not modified. A fictional research record only feeds fictional ledger ids, a real one only real ids.
 */
export function withResearchSales(ledger: CaseRecord[], research: ResearchRecord): BridgeResult {
  const warnings: BridgeWarning[] = [];
  const byId = new Map(ledger.map((r) => [r.case_id, structuredClone(r)]));
  const synthesized: string[] = [];
  const fictional = research.fictional;
  const F = fictional ? "F" : "";
  const linkOf = new Map(research.case_links.map((l) => [l.candidate_id, l]));
  let times = 0;
  let costs = 0;

  const poolFor = (date: string): CaseRecord => {
    const month = date.slice(0, 7);
    const id = `CASE${F}-POOL-${month.replace("-", "")}`;
    let pool = byId.get(id);
    if (!pool) {
      pool = emptyPool(id, month, fictional);
      byId.set(id, pool);
      synthesized.push(id);
    }
    return pool;
  };
  const missingWarned = new Set<string>();
  const target = (candidateId: string, date: string): CaseRecord => {
    const link = linkOf.get(candidateId);
    if (link) {
      const rec = byId.get(link.case_id);
      if (rec) return rec;
      // the case file is missing (not created yet, or another root): count the time in the month's pool, never drop it
      if (!missingWarned.has(candidateId)) {
        missingWarned.add(candidateId);
        warnings.push({ code: "LINKED_CASE_NOT_IN_LEDGER", path: `${candidateId}→${link.case_id}`, message: "counted in the month's sales pool until the case exists" });
      }
    }
    return poolFor(date);
  };

  // ledger rows that carry the derived note (someone copied research time into a case.json)
  for (const r of ledger) {
    r.time_entries.forEach((t, i) => {
      if (t.note?.startsWith(DERIVED_NOTE_PREFIX)) warnings.push({ code: "LEDGER_ROW_COPIES_RESEARCH", path: `${r.case_id}/time_entries[${i}]`, message: "research time is derived, do not copy it into the ledger" });
    });
  }
  // linked cases: the research record holds the time before the cutoff; a ledger sales row on or before it may be
  // the same work entered twice
  for (const l of research.case_links) {
    const rec = byId.get(l.case_id);
    if (!rec) continue;
    if (rec.opened_on !== l.case_opened_on) warnings.push({ code: "LINK_CASE_OPENED_MISMATCH", path: l.case_id, message: `link says ${l.case_opened_on}, ledger says ${rec.opened_on}` });
    const cutoff = [l.linked_on, l.case_opened_on, rec.opened_on].sort()[0];
    const early = rec.time_entries.filter((t) => t.purpose === "sales" && t.date <= cutoff && !t.note?.startsWith(DERIVED_NOTE_PREFIX));
    if (early.length) warnings.push({ code: "LEDGER_SALES_ROW_BEFORE_LINK", path: l.case_id, message: `${early.length} ledger sales row(s) dated on or before ${cutoff}; the research record holds ${l.candidate_id}'s time before then — possible double entry` });
  }
  // unlinked candidates: a manual pool row with the same day and minutes as research time may be a copy
  // (pool rows are only for sales work not tied to a registered candidate)
  for (const r of ledger) {
    if (!parseCaseId(r.case_id)?.pool) continue;
    const hits = r.time_entries.filter((t) => !t.note?.startsWith(DERIVED_NOTE_PREFIX) && research.effort.some((e) => !linkOf.has(e.candidate_id) && e.date === t.date && e.minutes === t.minutes));
    if (hits.length) warnings.push({ code: "LEDGER_POOL_ROW_MATCHES_RESEARCH", path: r.case_id, message: `${hits.length} pool row(s) match research time on the same day and minutes; pool rows are for work not tied to a candidate` });
  }

  for (const e of research.effort) {
    const rec = target(e.candidate_id, e.date);
    if ((parseCaseId(rec.case_id)?.fictional ?? false) !== fictional) {
      warnings.push({ code: "FICTIONAL_MISMATCH", path: `${e.candidate_id}/${e.id}` });
      continue;
    }
    const row: TimeEntry = {
      id: seq("T", maxNum(rec.time_entries) + 1),
      date: e.date,
      minutes: e.minutes,
      kind: e.kind,
      purpose: "sales",
      stage: e.stage,
      actor: e.actor,
      basis: e.basis,
      started_at: null,
      ended_at: null,
      ai_pool: e.ai_pool,
      ai_runs: e.ai_runs,
      note: `${DERIVED_NOTE_PREFIX} ${e.candidate_id}/${e.id} ${e.activity}`,
    };
    rec.time_entries.push(row);
    times++;
  }
  for (const c of research.costs) {
    const rec = target(c.candidate_id, c.date);
    if ((parseCaseId(rec.case_id)?.fictional ?? false) !== fictional) {
      warnings.push({ code: "FICTIONAL_MISMATCH", path: `${c.candidate_id}/${c.id}` });
      continue;
    }
    const row: Expense = {
      id: seq("E", maxNum(rec.expenses) + 1),
      date: c.date,
      amount_jpy: c.amount_jpy,
      category: COST_TO_EXPENSE[c.category],
      paid_by: "second_root",
      reimbursable: false,
      basis: c.basis,
      receipt_ref: null,
      entered_by: c.entered_by,
      note: `${DERIVED_NOTE_PREFIX} ${c.candidate_id}/${c.id} ${c.category}`,
    };
    rec.expenses.push(row);
    costs++;
  }
  const records = [...byId.values()].sort((a, b) => a.case_id.localeCompare(b.case_id));
  return { records, derived_time_entries: times, derived_expenses: costs, synthesized_pools: synthesized.sort(), warnings };
}
