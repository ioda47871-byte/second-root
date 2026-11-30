/**
 * Measurements over the sales research record (docs/design/sales-target-research-2026-12.md §6): per candidate, and
 * grouped by comparison arm, trade, origin and recorded signal. Only counts, minutes and yen: no names, no free text,
 * so a grouped summary can be shared once the owner has read it. Rates are recomputed from totals, never averaged.
 */
import { effectiveArm } from "./check";
import { CONTACT_ACTIVITIES, PREP_ACTIVITIES, PROPOSED_SIGNALS, type Candidate, type ResearchRecord } from "./schema";
import { parseEvidenceValue } from "./evaluate";

/** Below this many contacted candidates in a group, a rate is a trend note only (design doc §6: no decision). */
export const MIN_GROUP_FOR_DECISION = 10;

export type CandidateSummary = {
  id: string;
  pseudonym: string;
  trade: string;
  origin: string;
  arm: string;
  verdict: string | null;
  score: number | null;
  prep_minutes: number;
  demo_minutes: number;
  contact_minutes: number;
  owner_minutes: number;
  ai_minutes: number;
  ai_runs: number;
  cost_jpy: number;
  sent: boolean;
  replied: boolean;
  positive_reply: boolean;
  meeting: boolean;
  won: boolean;
  lost: boolean;
  no_reply: boolean;
  opt_out: boolean;
  case_id: string | null;
  /** Public signals recorded true (evaluator fact kinds that are booleans, site problems, proposed signals). */
  signals: string[];
};

const PREP = new Set<string>(PREP_ACTIVITIES);
const CONTACT = new Set<string>(CONTACT_ACTIVITIES);

function signalsOf(rec: ResearchRecord, c: Candidate): string[] {
  const out = new Set<string>();
  for (const e of rec.evidence) {
    if (e.candidate_id !== c.id || e.provenance !== "public_source") continue;
    const v = parseEvidenceValue(e.kind, e.value);
    if (e.kind === "site_problem" && typeof v === "string") out.add(`site_problem:${v}`);
    else if (e.kind === "website_status" && typeof v === "string") out.add(`website_status:${v}`);
    else if (v === true) out.add(e.kind);
  }
  return [...out].sort();
}

export function summarizeCandidate(rec: ResearchRecord, c: Candidate): CandidateSummary {
  const eff = rec.effort.filter((t) => t.candidate_id === c.id);
  const sum = (f: (t: (typeof eff)[number]) => boolean) => eff.filter(f).reduce((a, t) => a + t.minutes, 0);
  const con = rec.contacts.filter((x) => x.candidate_id === c.id);
  const has = (ev: string) => con.some((x) => x.event === ev);
  const ev = rec.evaluations.filter((v) => v.candidate_id === c.id).at(-1);
  return {
    id: c.id,
    pseudonym: c.pseudonym,
    trade: c.trade,
    origin: c.origin,
    arm: effectiveArm(rec, c),
    verdict: ev?.verdict ?? null,
    score: ev?.score ?? null,
    prep_minutes: sum((t) => PREP.has(t.activity)),
    demo_minutes: sum((t) => t.activity === "demo"),
    contact_minutes: sum((t) => CONTACT.has(t.activity)),
    owner_minutes: sum((t) => t.kind === "owner_bound"),
    ai_minutes: sum((t) => t.kind === "ai_processing"),
    ai_runs: eff.reduce((a, t) => a + (t.ai_runs ?? 0), 0),
    cost_jpy: rec.costs.filter((e) => e.candidate_id === c.id).reduce((a, e) => a + e.amount_jpy, 0),
    sent: has("sent"),
    replied: has("reply"),
    positive_reply: con.some((x) => x.event === "reply" && x.reply_kind === "positive"),
    meeting: has("meeting"),
    won: has("won"),
    lost: has("lost"),
    no_reply: has("no_reply"),
    opt_out: has("opt_out") || con.some((x) => x.reply_kind === "opt_out"),
    case_id: rec.case_links.find((l) => l.candidate_id === c.id)?.case_id ?? null,
    signals: signalsOf(rec, c),
  };
}

export type GroupSummary = {
  candidates: number;
  contacted: number;
  replied: number;
  meetings: number;
  won: number;
  lost: number;
  no_reply: number;
  opt_out: number;
  reply_rate: number | null;
  meeting_rate: number | null;
  win_rate: number | null;
  owner_minutes: number;
  prep_minutes: number;
  demo_minutes: number;
  owner_minutes_per_contact: number | null;
  owner_minutes_per_meeting: number | null;
  owner_minutes_per_win: number | null;
  cost_jpy: number;
  /** false while fewer than MIN_GROUP_FOR_DECISION candidates were contacted: report the trend, decide nothing. */
  enough_for_decision: boolean;
};

const rate = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 1000 : null);
const per = (n: number, d: number) => (d > 0 ? Math.round(n / d) : null);

export function summarizeGroup(xs: CandidateSummary[]): GroupSummary {
  const contacted = xs.filter((x) => x.sent);
  const n = (f: (x: CandidateSummary) => boolean) => contacted.filter(f).length;
  const owner = xs.reduce((a, x) => a + x.owner_minutes, 0);
  const meetings = n((x) => x.meeting);
  const won = n((x) => x.won);
  return {
    candidates: xs.length,
    contacted: contacted.length,
    replied: n((x) => x.replied),
    meetings,
    won,
    lost: n((x) => x.lost),
    no_reply: n((x) => x.no_reply),
    opt_out: n((x) => x.opt_out),
    reply_rate: rate(n((x) => x.replied), contacted.length),
    meeting_rate: rate(meetings, contacted.length),
    win_rate: rate(won, contacted.length),
    owner_minutes: owner,
    prep_minutes: xs.reduce((a, x) => a + x.prep_minutes, 0),
    demo_minutes: xs.reduce((a, x) => a + x.demo_minutes, 0),
    // all owner minutes (including candidates never contacted) over the outcome: the honest cost of one outcome
    owner_minutes_per_contact: per(owner, contacted.length),
    owner_minutes_per_meeting: per(owner, meetings),
    owner_minutes_per_win: per(owner, won),
    cost_jpy: xs.reduce((a, x) => a + x.cost_jpy, 0),
    enough_for_decision: contacted.length >= MIN_GROUP_FOR_DECISION,
  };
}

function groupBy(xs: CandidateSummary[], key: (x: CandidateSummary) => string): Record<string, GroupSummary> {
  const m = new Map<string, CandidateSummary[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return Object.fromEntries([...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, summarizeGroup(v)]));
}

/** For each signal: the group with the signal and the group without it, among candidates of the same record. */
function bySignal(xs: CandidateSummary[]): Record<string, { with: GroupSummary; without: GroupSummary }> {
  const keys = new Set<string>([...PROPOSED_SIGNALS, ...xs.flatMap((x) => x.signals)]);
  const out: Record<string, { with: GroupSummary; without: GroupSummary }> = {};
  for (const k of [...keys].sort()) {
    const w = xs.filter((x) => x.signals.includes(k));
    if (w.length === 0) continue;
    out[k] = { with: summarizeGroup(w), without: summarizeGroup(xs.filter((x) => !x.signals.includes(k))) };
  }
  return out;
}

export function summarizeResearch(rec: ResearchRecord) {
  const per_candidate = rec.candidates.map((c) => summarizeCandidate(rec, c));
  // the comparison is only among candidates that were eligible for it (design doc §6: priority / consider)
  const eligible = per_candidate.filter((x) => x.verdict === "priority" || x.verdict === "consider");
  return {
    basis: "measured_records_only" as const,
    fictional: rec.fictional,
    total: summarizeGroup(per_candidate),
    by_arm: groupBy(eligible, (x) => x.arm),
    by_trade: groupBy(per_candidate, (x) => x.trade),
    by_origin: groupBy(per_candidate, (x) => x.origin),
    by_verdict: groupBy(per_candidate, (x) => x.verdict ?? "not_evaluated"),
    by_signal: bySignal(per_candidate),
    per_candidate,
  };
}

/** The shareable view: groups only (no per-candidate rows, no pseudonyms). The owner reads it before posting. */
export function publicSummary(rec: ResearchRecord) {
  const s: Partial<ReturnType<typeof summarizeResearch>> = summarizeResearch(rec);
  delete s.per_candidate;
  return s as Omit<ReturnType<typeof summarizeResearch>, "per_candidate">;
}
