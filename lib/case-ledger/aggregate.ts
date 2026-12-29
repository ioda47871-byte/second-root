/**
 * Case ledger aggregation (docs/design/case-ledger-spec.md §6). Pure. Hours on both axes (who × what), cost, revenue
 * if known, profit, hourly rate — every number says whether it rests on measured or estimated entries.
 *
 * Definitions (kept deliberately simple; the spec explains each):
 *   revenue  = payments actually received (measured). The contract amount is shown separately as `contracted`.
 *   cost     = expenses paid by Second Root (customer-paid items are not our cost).
 *   profit   = revenue − cost, before fixed costs. When tax_treatment is taxable, the output tax contained in the
 *              revenue (floor(revenue×10/110)) is taken out; costs stay tax-included and no input-tax credit is applied
 *              (a warning says so). This is NOT the tax payable: that is the owner's / accountant's calculation.
 *   hourly   = profit / owner-bound hours. `case_only` = sales + case_production hours; `all_in` adds first-time R&D
 *              and reusable-asset hours. AI hours and customer wait are never in the divisor (not owner labour), but
 *              AI time is reported with its capacity pools (usage limits are a real, non-cash cost).
 */
import { parseCaseId, TIME_KINDS, TIME_PURPOSES, type CaseRecord } from "./schema";

/** An addition ordered after the contract (「追加 X-0001」 + the change row's id): priced and invoiced apart from the contract. */
export const isAddition = (d: { label: string | null }) => /^追加 X-\d{4}(?!\d)/.test(d.label ?? "");

/**
 * Signed contracts in force: one that a later signed contract points to (related_doc_id) is superseded by it (an amendment).
 * An addition replaces another addition, never the main contract it points to.
 */
export function currentContracts(documents: CaseRecord["documents"]): CaseRecord["documents"] {
  const signed = documents.filter((d) => d.kind === "contract" && d.status === "signed");
  const additions = new Set(signed.filter(isAddition).map((d) => d.id));
  const superseded = new Set(signed.map((d) => d.related_doc_id).filter((id, i) => id !== null && (!isAddition(signed[i]) || additions.has(id))));
  return signed.filter((d) => !superseded.has(d.id));
}

type Kind = (typeof TIME_KINDS)[number];
type Purpose = (typeof TIME_PURPOSES)[number];
export type Basis = "measured" | "estimated" | "mixed" | "none";

function basisOf(measured: number, estimated: number): Basis {
  if (measured === 0 && estimated === 0) return "none";
  if (estimated === 0) return "measured";
  if (measured === 0) return "estimated";
  return "mixed";
}
const hours = (min: number) => Math.round((min / 60) * 100) / 100;

export type CaseSummary = {
  case_id: string;
  pseudonym: string;
  stage: string;
  minutes: Record<Kind, Record<Purpose, number>>;
  minutes_by_stage: Record<string, number>;
  time_basis: { measured_minutes: number; estimated_minutes: number; basis: Basis };
  owner_time_basis: { measured_minutes: number; estimated_minutes: number; basis: Basis };
  owner_hours: { sales: number; case_production: number; first_time_rnd: number; reusable_asset: number; case_only: number; all_in: number };
  ai: { hours: number; runs: number; by_pool: Record<string, { minutes: number; runs: number }>; cash_cost_jpy: 0 };
  customer_wait_hours: number;
  cost_jpy: { total: number; measured: number; estimated: number; basis: Basis; customer_paid: number };
  revenue_jpy: { contracted: number | null; invoiced: number; received: number; known: boolean };
  tax: { treatment: string; output_tax_in_revenue_jpy: number | null };
  profit_jpy: number | null;
  hourly_jpy: { case_only: number | null; all_in: number | null };
  revisions_used: number;
  hearing: Record<string, number>;
  materials: Record<string, number> & { rights_incomplete: number };
  warnings: string[];
};

export function summarizeCase(r: CaseRecord): CaseSummary {
  const minutes = Object.fromEntries(TIME_KINDS.map((k) => [k, Object.fromEntries(TIME_PURPOSES.map((p) => [p, 0]))])) as CaseSummary["minutes"];
  const byStage: Record<string, number> = {};
  const byPool: CaseSummary["ai"]["by_pool"] = {};
  let measuredMin = 0;
  let estimatedMin = 0;
  let ownerM = 0;
  let ownerE = 0;
  let aiRuns = 0;
  for (const t of r.time_entries) {
    minutes[t.kind][t.purpose] += t.minutes;
    byStage[t.stage] = (byStage[t.stage] ?? 0) + t.minutes;
    if (t.kind !== "customer_wait") {
      if (t.basis === "measured") measuredMin += t.minutes;
      else estimatedMin += t.minutes;
    }
    if (t.kind === "owner_bound") {
      if (t.basis === "measured") ownerM += t.minutes;
      else ownerE += t.minutes;
    }
    if (t.kind === "ai_processing") {
      const pool = t.ai_pool ?? "unknown";
      byPool[pool] ??= { minutes: 0, runs: 0 };
      byPool[pool].minutes += t.minutes;
      byPool[pool].runs += t.ai_runs ?? 0;
      aiRuns += t.ai_runs ?? 0;
    }
  }
  const ob = minutes.owner_bound;
  const caseOnlyMin = ob.sales + ob.case_production;
  const allInMin = caseOnlyMin + ob.first_time_rnd + ob.reusable_asset;
  const aiMin = TIME_PURPOSES.reduce((s, p) => s + minutes.ai_processing[p], 0);

  let costM = 0;
  let costE = 0;
  let customerPaid = 0;
  for (const e of r.expenses) {
    if (e.paid_by === "customer") customerPaid += e.amount_jpy;
    else if (e.basis === "measured") costM += e.amount_jpy;
    else costE += e.amount_jpy;
  }

  const signed = currentContracts(r.documents).filter((d) => d.amount_jpy_tax_included !== null);
  const contracted = signed.length > 0 ? signed.reduce((s, d) => s + (d.amount_jpy_tax_included ?? 0), 0) : null;
  const invoiced = r.documents
    .filter((d) => d.kind === "invoice" && !["void", "not_started", "drafted", "rejected"].includes(d.status))
    .reduce((s, d) => s + (d.amount_jpy_tax_included ?? 0), 0);
  const received = r.payments.reduce((s, p) => s + p.amount_jpy, 0);
  const known = r.payments.length > 0;

  const warnings: string[] = [];
  let taxEstimate: number | null = null;
  if (r.tax_treatment === "taxable") {
    taxEstimate = Math.floor((received * 10) / 110);
    if (known) warnings.push("COSTS_TAX_INCLUDED_NO_INPUT_CREDIT: output tax is taken out of revenue only; not the tax payable");
  }
  else if (r.tax_treatment === "exempt") taxEstimate = 0;
  else if (known) warnings.push("TAX_TREATMENT_UNKNOWN: profit uses tax-included revenue");
  const cost = costM + costE;
  const profit = known ? received - (taxEstimate ?? 0) - cost : null;
  if (!known && contracted !== null) warnings.push("REVENUE_NOT_RECEIVED: profit waits for payments (contracted amount shown separately)");
  if (costE > 0) warnings.push("COST_INCLUDES_ESTIMATES");
  if (estimatedMin > 0) warnings.push("HOURS_INCLUDE_ESTIMATES");
  if (Object.keys(byPool).includes("unknown")) warnings.push("AI_POOL_UNKNOWN");
  const rate = (min: number) => (profit === null || min === 0 ? null : Math.round(profit / (min / 60)));

  const hearing: Record<string, number> = { confirmed: 0, producer_proposal: 0, unconfirmed: 0 };
  for (const h of r.hearing) if (!h.superseded_by) hearing[h.status] += 1;
  const materials = { requested: 0, received: 0, verified: 0, rejected: 0, rights_incomplete: 0 } as CaseSummary["materials"];
  for (const m of r.materials) {
    materials[m.status] += 1;
    if (m.status !== "rejected" && (m.rights_holder === "unknown" || m.usage_consent === "none" || m.people_in_material === "unknown")) materials.rights_incomplete += 1;
  }

  return {
    case_id: r.case_id,
    pseudonym: r.pseudonym,
    stage: r.stage,
    minutes,
    minutes_by_stage: byStage,
    time_basis: { measured_minutes: measuredMin, estimated_minutes: estimatedMin, basis: basisOf(measuredMin, estimatedMin) },
    owner_time_basis: { measured_minutes: ownerM, estimated_minutes: ownerE, basis: basisOf(ownerM, ownerE) },
    owner_hours: {
      sales: hours(ob.sales),
      case_production: hours(ob.case_production),
      first_time_rnd: hours(ob.first_time_rnd),
      reusable_asset: hours(ob.reusable_asset),
      case_only: hours(caseOnlyMin),
      all_in: hours(allInMin),
    },
    ai: { hours: hours(aiMin), runs: aiRuns, by_pool: byPool, cash_cost_jpy: 0 },
    customer_wait_hours: hours(minutes.customer_wait.waiting),
    cost_jpy: { total: cost, measured: costM, estimated: costE, basis: basisOf(costM, costE), customer_paid: customerPaid },
    revenue_jpy: { contracted, invoiced, received, known },
    tax: { treatment: r.tax_treatment, output_tax_in_revenue_jpy: taxEstimate },
    profit_jpy: profit,
    hourly_jpy: { case_only: rate(caseOnlyMin), all_in: rate(allInMin) },
    revisions_used: r.spec_changes.filter((c) => c.counts_as_revision === true && (c.status === "approved" || c.status === "done")).length,
    hearing,
    materials,
    warnings,
  };
}

/** Stages after which a case's money and hours will not change any more (the all-in rate uses only these). */
export const FINISHED_STAGES = ["paid", "closed", "lost", "cancelled"] as const;

/**
 * Totals across cases (only the additive numbers; rates are recomputed, never averaged).
 *
 *   case_only rate = Σ profit of cases with revenue / Σ their case-only owner hours.
 *   all_in rate    = (Σ received − Σ output tax − Σ ALL costs) / Σ ALL owner hours, over the FINISHED cases (paid, closed,
 *                    lost, cancelled: lost and unpaid work included) plus every sales pool (CASE-POOL-YYYYMM). Open
 *                    cases are left out (their money and hours are incomplete) and counted in open_cases_excluded.
 */
export function summarizeAll(records: CaseRecord[]) {
  const pools = records.filter((r) => parseCaseId(r.case_id)?.pool);
  const cases = records.filter((r) => !parseCaseId(r.case_id)?.pool);
  const s = cases.map(summarizeCase);
  const p = pools.map(summarizeCase);
  const sum = (xs: CaseSummary[], f: (x: CaseSummary) => number) => xs.reduce((a, x) => a + f(x), 0);
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const profitKnown = s.filter((x) => x.profit_jpy !== null);
  const profit = profitKnown.reduce((a, x) => a + (x.profit_jpy ?? 0), 0);
  const caseOnlyH = profitKnown.reduce((a, x) => a + x.owner_hours.case_only, 0);
  const finished = s.filter((x) => (FINISHED_STAGES as readonly string[]).includes(x.stage));
  const allIn = [...finished, ...p];
  const allInNet = sum(allIn, (x) => x.revenue_jpy.received - (x.tax.output_tax_in_revenue_jpy ?? 0) - x.cost_jpy.total);
  const allInH = sum(allIn, (x) => x.owner_hours.all_in);
  return {
    cases: s.length,
    cases_with_revenue: profitKnown.length,
    finished_cases: finished.length,
    open_cases_excluded: s.length - finished.length,
    owner_hours_case_only: r2(sum(s, (x) => x.owner_hours.case_only)),
    owner_hours_rnd: r2(sum(s, (x) => x.owner_hours.first_time_rnd)),
    owner_hours_reusable: r2(sum(s, (x) => x.owner_hours.reusable_asset)),
    pool_owner_hours: r2(sum(p, (x) => x.owner_hours.all_in)),
    pool_cost_jpy: sum(p, (x) => x.cost_jpy.total),
    ai_hours: r2(sum([...s, ...p], (x) => x.ai.hours)),
    ai_runs: sum([...s, ...p], (x) => x.ai.runs),
    cost_jpy: sum([...s, ...p], (x) => x.cost_jpy.total),
    received_jpy: sum(s, (x) => x.revenue_jpy.received),
    profit_jpy_cases_with_revenue: profitKnown.length ? profit : null,
    hourly_jpy_case_only: caseOnlyH > 0 && profitKnown.length ? Math.round(profit / caseOnlyH) : null,
    all_in: { basis: "finished_cases_and_pools" as const, net_jpy: allInNet, owner_hours: r2(allInH) },
    hourly_jpy_all_in: finished.length > 0 && allInH > 0 ? Math.round(allInNet / allInH) : null,
    per_case: s,
    pools: p,
  };
}
