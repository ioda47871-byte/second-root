/**
 * Cross-row rules of the sales research record (docs/design/sales-research-record-spec.md §4). Errors make the record
 * invalid (the store refuses to write it); warnings are shown and kept.
 */
import { checkInsight } from "../sales/insights";
import { assignComparisonArm, isForbiddenInference } from "../sales/targeting/cross-trade-evaluator";
import type { Finding } from "../case-ledger/check";
import { normalizeForMatch } from "../case-ledger/learnings";
import { parseEvidenceValue } from "./evaluate";
import { ResearchRecord, R_TABLE_NAMES, type Candidate, type ComparisonArm, type RRow } from "./schema";

export type { Finding };
export type ResearchCheck = { ok: boolean; errors: Finding[]; warnings: Finding[]; record: ResearchRecord | null };

/** A clear DNC / exclusion / duplicate check older than this before a send is refused (DNC_CHECK_OLD): check again. */
export const DNC_CHECK_FRESH_DAYS = 30;

const EXAMPLE_HOST = /(^|\.)(example\.(com|net|org)|example|test|invalid|localhost)$/i;
const ISSUE_LIKE = /^(#|S|PR|DEV|HUMAN)?-?\d+$/i;

const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** The arm the candidate is analysed in: the assigned one, or the owner's latest arm_override on or before `asOf`. */
export function effectiveArm(rec: ResearchRecord, c: Candidate, asOf = "9999-12-31"): ComparisonArm {
  const o = rec.decisions.filter((d) => d.candidate_id === c.id && d.kind === "arm_override" && d.date <= asOf && d.value).at(-1);
  return (o?.value as ComparisonArm | undefined) ?? c.comparison_arm;
}

/** Excluded on `asOf`: the owner's latest exclude / reopen decision is an exclude. */
export function isExcluded(rec: ResearchRecord, candidateId: string, asOf: string): boolean {
  const d = rec.decisions.filter((x) => x.candidate_id === candidateId && (x.kind === "exclude" || x.kind === "reopen") && x.date <= asOf).at(-1);
  return d?.kind === "exclude";
}

/**
 * Free text where an inference about money, ability to pay, motivation, busyness or IT skill is refused outright:
 * the fields that ARE inferences (the reason for proposing, a decision's reason; hypotheses are checked below).
 */
const INFERENCE_TEXT: Array<[string, string]> = [
  ["candidates", "proposal_reason"],
  ["decisions", "reason"],
];
/**
 * Observation fields: the same words may appear in an honest observation (a menu text, a job ad), so a match there is
 * a warning for the reader (TEXT_POSSIBLE_INFERENCE), not a refusal.
 */
const OBSERVATION_TEXT: Array<[string, string]> = [
  ["candidates", "found_how"],
  ["candidates", "sub_trade"],
  ["evidence", "note"],
  ["evidence", "value"],
  ["effort", "note"],
  ["costs", "note"],
  ["dnc_checks", "note"],
];

/** The day from which the case ledger, not this record, holds the candidate's time: min(linked_on, case_opened_on). */
export function linkCutoff(l: { linked_on: string; case_opened_on: string }): string {
  return l.linked_on < l.case_opened_on ? l.linked_on : l.case_opened_on;
}

export function checkResearchRules(r: ResearchRecord): { errors: Finding[]; warnings: Finding[] } {
  const errors: Finding[] = [];
  const warnings: Finding[] = [];
  const err = (code: string, path: string, message?: string) => errors.push({ code, path, ...(message ? { message } : {}) });
  const warn = (code: string, path: string, message?: string) => warnings.push({ code, path, ...(message ? { message } : {}) });

  // ids unique per table; every candidate_id known
  const cand = new Map(r.candidates.map((c) => [c.id, c]));
  for (const t of R_TABLE_NAMES) {
    const seen = new Set<string>();
    (r[t] as RRow[]).forEach((row, i) => {
      const id = String(row.id);
      if (seen.has(id)) err("ROW_ID_DUPLICATE", `${t}[${i}]`, id);
      seen.add(id);
      if (t !== "candidates" && !cand.has(String(row.candidate_id))) err("UNKNOWN_CANDIDATE", `${t}[${i}].candidate_id`);
    });
  }

  // free text: inferences refused in inference fields, flagged in observation fields
  for (const [list, report] of [
    [INFERENCE_TEXT, (p: string) => err("TEXT_FORBIDDEN_INFERENCE", p)],
    [OBSERVATION_TEXT, (p: string) => warn("TEXT_POSSIBLE_INFERENCE", p, "read it: an observation may not guess money, motivation, busyness or skill")],
  ] as const) {
    for (const [t, k] of list) {
      (r[t as keyof ResearchRecord] as RRow[]).forEach((row, i) => {
        const v = row[k];
        if (typeof v === "string" && isForbiddenInference(v)) report(`${t}[${i}].${k}`);
      });
    }
  }

  // candidates
  const pseud = new Set<string>();
  r.candidates.forEach((c, i) => {
    const p = `candidates[${i}]`;
    if (pseud.has(c.pseudonym)) err("PSEUDONYM_DUPLICATE", `${p}.pseudonym`);
    pseud.add(c.pseudonym);
    const np = normalizeForMatch(c.pseudonym);
    if (ISSUE_LIKE.test(c.pseudonym) || (np.length >= 2 && normalizeForMatch(c.label).includes(np)) || normalizeForMatch(c.label) === np) {
      err("PSEUDONYM_IDENTIFYING", `${p}.pseudonym`);
    }
    if (c.comparison_arm !== assignComparisonArm(c.id, r.study.salt)) err("ARM_NOT_ASSIGNED", `${p}.comparison_arm`, "the arm comes from assignComparisonArm(id, study salt) only");
  });

  // evidence
  r.evidence.forEach((e, i) => {
    const p = `evidence[${i}]`;
    if (parseEvidenceValue(e.kind, e.value) === null) err("EVIDENCE_VALUE_INVALID", `${p}.value`, e.kind);
    if (e.provenance === "public_source") {
      if (!e.url || !e.source_type) err("PUBLIC_FACT_WITHOUT_SOURCE", p, "a public fact needs its URL and source type");
    } else if (e.url || e.source_type) err("NON_PUBLIC_WITH_SOURCE", p, "introducer / owner_direct context has no public URL (it is never scored)");
  });

  // hypotheses
  const hyp = new Map(r.hypotheses.map((h) => [h.id, h]));
  r.hypotheses.forEach((h, i) => {
    const p = `hypotheses[${i}]`;
    if (isForbiddenInference(h.text)) err("HYPOTHESIS_FORBIDDEN_INFERENCE", `${p}.text`);
    else {
      const c = checkInsight(h.text);
      if (!c.ok) err("HYPOTHESIS_REFUSED", `${p}.text`, c.reason);
    }
    if (h.status === "open") {
      if (h.resolves) err("OPEN_HYPOTHESIS_RESOLVES", `${p}.resolves`);
    } else {
      const target = h.resolves ? hyp.get(h.resolves) : undefined;
      if (!target || target.status !== "open" || target.candidate_id !== h.candidate_id) err("HYPOTHESIS_RESOLVES_UNKNOWN", `${p}.resolves`);
      if (h.recorded_by !== "owner") err("RESOLUTION_BY_CLAUDE", p, "only the owner records what the meeting confirmed or refuted");
    }
  });

  // DNC checks
  r.dnc_checks.forEach((k, i) => {
    if (k.result === "clear" && !(k.dnc_list && k.exclusion_list && k.existing_prospects)) err("DNC_CHECK_INCOMPLETE", `dnc_checks[${i}]`, "clear needs all three lists checked");
  });

  // links
  const linkOf = new Map<string, string>();
  const linkedCases = new Set<string>();
  r.case_links.forEach((l, i) => {
    const p = `case_links[${i}]`;
    if (linkOf.has(l.candidate_id)) err("CANDIDATE_ALREADY_LINKED", p);
    if (linkedCases.has(l.case_id)) err("CASE_ALREADY_LINKED", p);
    if (l.case_id.startsWith("CASEF-") !== r.fictional) err("FICTIONAL_MISMATCH", `${p}.case_id`);
    if (l.linked_on > l.case_opened_on) err("LINK_AFTER_CASE_OPENED", p, "link the candidate when the case is opened, not later");
    linkOf.set(l.candidate_id, linkCutoff(l));
    linkedCases.add(l.case_id);
  });

  // effort and costs: canonical only until the candidate becomes a case
  r.effort.forEach((t, i) => {
    const p = `effort[${i}]`;
    const ai = t.kind === "ai_processing";
    if (ai !== (t.actor !== "owner")) err("ACTOR_KIND_MISMATCH", p);
    if (ai && t.ai_pool === null) err("AI_POOL_MISSING", p);
    if (ai && t.ai_runs === null) err("AI_RUNS_MISSING", p);
    if (!ai && (t.ai_pool !== null || t.ai_runs !== null)) err("AI_FIELDS_ON_OWNER_TIME", p);
    if ((t.activity === "demo") !== (t.stage === "S5")) err("EFFORT_STAGE_MISMATCH", p, "demo production is stage S5 and S5 is demo production");
    const linked = linkOf.get(t.candidate_id);
    if (linked && t.date >= linked) err("EFFORT_AFTER_CASE_LINK", p, "from the link / case opening day on, record the time in the case ledger");
  });
  r.costs.forEach((e, i) => {
    const p = `costs[${i}]`;
    if (e.entered_by === "claude" && !e.receipt_ref) err("COST_WITHOUT_RECEIPT", p);
    const linked = linkOf.get(e.candidate_id);
    if (linked && e.date >= linked) err("COST_AFTER_CASE_LINK", p, "from the link / case opening day on, record the cost in the case ledger");
  });

  // decisions
  r.decisions.forEach((d, i) => {
    if ((d.kind === "arm_override") !== (d.value !== null)) err("DECISION_VALUE_MISMATCH", `decisions[${i}]`);
  });

  // contacts (owner only by schema)
  const byCand = new Map<string, typeof r.contacts>();
  for (const c of r.contacts) byCand.set(c.candidate_id, [...(byCand.get(c.candidate_id) ?? []), c]);
  r.contacts.forEach((x, i) => {
    const p = `contacts[${i}]`;
    const c = cand.get(x.candidate_id);
    if (x.event === "sent" && !x.method) err("METHOD_MISSING", p);
    if (x.event !== "sent" && x.method) err("METHOD_ONLY_ON_SENT", p);
    if ((x.event === "reply") !== (x.reply_kind !== null)) err("REPLY_KIND_MISMATCH", p);
    if ((x.reason === null) !== (x.reason_kind === null)) err("REASON_KIND_MISMATCH", p, "a reason is only what the business said (reason_kind=shop_words)");
    const mine = byCand.get(x.candidate_id) ?? [];
    const earlier = mine.filter((y) => y !== x && y.date <= x.date);
    if (x.event === "sent") {
      const checks = r.dnc_checks.filter((k) => k.candidate_id === x.candidate_id && k.checked_on <= x.date);
      // the latest check day decides; on that day a hit wins over a clear (order-independent)
      const lastDay = checks.reduce((m, k) => (k.checked_on > m ? k.checked_on : m), "");
      const lastResult = !lastDay ? null : checks.some((k) => k.checked_on === lastDay && k.result === "hit") ? "hit" : "clear";
      if (!lastResult) err("CONTACT_BEFORE_DNC_CHECK", p, "check DNC, the exclusion list and existing prospects by hand first");
      else if (lastResult === "hit") err("CONTACT_AFTER_DNC_HIT", p);
      else if (days(lastDay, x.date) > DNC_CHECK_FRESH_DAYS) err("DNC_CHECK_OLD", p, `${days(lastDay, x.date)} days; check again before sending`);
      if (earlier.some((y) => y.event === "opt_out" || y.reply_kind === "opt_out")) err("CONTACT_AFTER_OPT_OUT", p);
      if (isExcluded(r, x.candidate_id, x.date)) err("CONTACT_TO_EXCLUDED", p);
      const ev = r.evaluations.filter((v) => v.candidate_id === x.candidate_id && v.evaluated_on <= x.date).at(-1);
      if (!ev) warn("CONTACT_WITHOUT_EVALUATION", p);
      else if (ev.verdict === "exclude") err("CONTACT_TO_EXCLUDED", p, "the latest evaluation is exclude");
      else if (ev.verdict === "hold") warn("CONTACT_ON_HOLD_VERDICT", p);
      if (c && c.origin !== "discovery") warn("CONTACT_OUTSIDE_CURRENT_CHANNEL_RULES", p, "manual / referral contact is outside MVP_SPEC §3.2 until the owner approves it (design doc §4)");
    } else if (!earlier.some((y) => y.event === "sent")) err("CONTACT_WITHOUT_SENT", p);
    if (x.event === "opt_out" || x.reply_kind === "opt_out") warn("OPT_OUT_ADD_TO_DNC", p, "add the business to the admin DNC list by hand");
    if (x.event === "won" && !linkOf.has(x.candidate_id)) warn("WON_WITHOUT_CASE_LINK", p);
  });

  // fictional records: example domains only; real records: no fictional ids
  if (r.fictional) {
    r.evidence.forEach((e, i) => {
      if (!e.url) return;
      let host = "";
      try {
        host = new URL(e.url).hostname;
      } catch {
        host = "";
      }
      if (!EXAMPLE_HOST.test(host)) err("FICTIONAL_URL_NOT_EXAMPLE", `evidence[${i}].url`);
    });
  }
  return { errors, warnings };
}

export function validateResearch(input: unknown): ResearchCheck {
  const parsed = ResearchRecord.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => ({ code: "SCHEMA", path: i.path.join("."), message: i.message })), warnings: [], record: null };
  }
  const { errors, warnings } = checkResearchRules(parsed.data);
  return { ok: errors.length === 0, errors, warnings, record: parsed.data };
}
