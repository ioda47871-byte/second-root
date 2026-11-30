/**
 * The evaluator snapshot (Stage 1): evidence rows of one candidate → the advisory evaluator's input → a flat
 * `evaluations` row. The evaluator (lib/sales/targeting/cross-trade-evaluator.ts) is used as it is; the proposed
 * signals (sig_*) are recorded but not passed to it (it does not score them).
 */
// Server or test only (node:crypto via the evaluator).
import { createHash } from "node:crypto";
import {
  evaluateCandidate,
  FACT_KINDS,
  PUBLIC_SOURCE_TYPES,
  SITE_PROBLEMS,
  type CandidateInput,
  type Fact,
  type FactKind,
  type Hypothesis as EvalHypothesis,
  type PublicSourceType,
} from "../sales/targeting/cross-trade-evaluator";
import { EVALUATOR_ID, PROPOSED_SIGNALS, type Candidate, type Evaluation, type Evidence, type Hypothesis, type ResearchRecord } from "./schema";

const NUMBER_KINDS = new Set<string>(["operating_since_year", "team_size_stated", "website_independent_checks"]);

/** A typed evidence value → the value of its kind, or null when it cannot be read (EVIDENCE_VALUE_INVALID). */
export function parseEvidenceValue(kind: string, raw: string): string | number | boolean | null {
  const v = raw.normalize("NFKC").trim();
  if (NUMBER_KINDS.has(kind)) {
    if (!/^\d{1,5}$/.test(v)) return null;
    const n = Number(v);
    if (kind === "operating_since_year") return n >= 1800 && n <= 2100 ? n : null;
    return n <= 10_000 ? n : null;
  }
  if (kind === "last_public_activity") return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : null;
  if (kind === "website_status") return v === "present" || v === "not_found" || v === "unknown" ? v : null;
  if (kind === "site_problem") return (SITE_PROBLEMS as readonly string[]).includes(v) ? v : null;
  if ((FACT_KINDS as readonly string[]).includes(kind) || (PROPOSED_SIGNALS as readonly string[]).includes(kind)) {
    const s = v.toLowerCase();
    if (["true", "yes", "はい", "あり"].includes(s)) return true;
    if (["false", "no", "いいえ", "なし"].includes(s)) return false;
    return null;
  }
  return null;
}

function toFact(e: Evidence): Fact | null {
  if (!(FACT_KINDS as readonly string[]).includes(e.kind)) return null;
  const value = parseEvidenceValue(e.kind, e.value);
  if (value === null) return null;
  const provenance =
    e.provenance === "public_source"
      ? {
          kind: "public_source" as const,
          url: e.url ?? "",
          sourceType: ((PUBLIC_SOURCE_TYPES as readonly string[]).includes(e.source_type ?? "") ? e.source_type : "other") as PublicSourceType,
          observedAt: `${e.observed_on}T00:00:00+09:00`,
        }
      : { kind: e.provenance };
  return { id: e.id, kind: e.kind as FactKind, value, provenance } as unknown as Fact;
}

/** Open hypotheses still standing on `asOf` (a confirmed / refuted row resolves them). */
function openHypotheses(rec: ResearchRecord, candidateId: string, asOf: string): Hypothesis[] {
  const resolved = new Set(rec.hypotheses.filter((h) => h.status !== "open" && h.resolves && h.recorded_on <= asOf).map((h) => h.resolves));
  return rec.hypotheses.filter((h) => h.candidate_id === candidateId && h.status === "open" && h.recorded_on <= asOf && !resolved.has(h.id));
}

/** The evaluator input for one candidate on `asOf` (only evidence observed on or before that day). */
export function evaluatorInput(rec: ResearchRecord, c: Candidate, asOf: string): CandidateInput {
  const facts = rec.evidence.filter((e) => e.candidate_id === c.id && e.observed_on <= asOf).map(toFact).filter((f): f is Fact => f !== null);
  const hypotheses: EvalHypothesis[] = openHypotheses(rec, c.id, asOf).map((h) => ({ id: h.id, topic: h.topic, text: h.text }));
  return {
    key: c.id,
    trade: c.trade,
    origin: c.origin,
    facts,
    hypotheses,
    production: c.area ? { address: c.area, category: c.trade } : undefined,
    asOf: `${asOf}T12:00:00+09:00`,
  };
}

const joinOrNull = (xs: readonly string[]) => (xs.length ? xs.join(";") : null);

/** One evaluation snapshot row (id assigned by the store). */
export function evaluationRow(rec: ResearchRecord, c: Candidate, asOf: string, recordedBy: "owner" | "claude"): Omit<Evaluation, "id"> {
  const input = evaluatorInput(rec, c, asOf);
  const e = evaluateCandidate(input);
  return {
    candidate_id: c.id,
    evaluated_on: asOf,
    evaluator: EVALUATOR_ID,
    verdict: e.verdict,
    score: e.score,
    established: e.byCriterion.established,
    small_team: e.byCriterion.small_team,
    web_gap: e.byCriterion.web_gap,
    trust_need: e.byCriterion.trust_need,
    hold_reasons: joinOrNull(e.holdReasons),
    exclusions: joinOrNull(e.exclusions),
    to_verify: joinOrNull(e.toVerify),
    production_accepted: e.production.accepted,
    production_reasons: joinOrNull(e.production.reasons),
    input_sha256: createHash("sha256").update(JSON.stringify(input)).digest("hex"),
    recorded_by: recordedBy,
  };
}
