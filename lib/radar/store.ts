import { CHECK_STATES, HISTORY_STATES, RADAR_LIMITS, RADAR_SCHEMA_VERSION, SECOND_ROOT_PROFILE, emptyWorkspace, type Candidate, type CheckState, type DncEntry, type RadarProfile, type RadarWorkspace, type RunLog } from "./model";
import { cleanText, parseCandidate, safeText, sanitizeProfile } from "./parse";
import { normalizeName } from "@/lib/sales/normalize";
import { reviewCandidate, sourceKey } from "./review";
import { NEXT, currentState } from "./history";

// Save / restore the workspace (browser localStorage in the MVP; a DB table
// only after a separate approval — see docs/business-radar/migration-draft.sql).
//
// localStorage is NOT an authentication boundary: anything on this origin can
// read or rewrite it, and the approval fingerprint (FNV-1a) can be recomputed
// by anyone. Restoring therefore re-validates everything like an import and
// never treats stored approvals or history as proof of what the owner did.

export const STORAGE_KEY = "sr.businessRadar.v1";

export type RestoreResult = {
  workspace: RadarWorkspace;
  /** Candidates (or DNC rows) not restored: invalid, duplicate id, over the limit. */
  dropped: number;
  /** Candidates restored with their history / approval / checks reset. */
  repaired: number;
  /** The stored text was present but unreadable or of another version. */
  corrupt: boolean;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function serializeWorkspace(ws: RadarWorkspace): string {
  // The profile is typed freely; what is stored or exported is cleaned and masked.
  const s = JSON.stringify({ ...ws, profile: sanitizeProfile(ws.profile) });
  if (new TextEncoder().encode(s).length > RADAR_LIMITS.maxStoreBytes) throw new Error("workspace_too_large");
  return s;
}

function restoreProfile(v: unknown): RadarProfile {
  const base = { ...SECOND_ROOT_PROFILE };
  if (!isRecord(v)) return base;
  const str = (k: keyof RadarProfile) => (typeof v[k] === "string" ? safeText(v[k], RADAR_LIMITS.maxText) : (base[k] as string));
  return {
    name: str("name"),
    offer: str("offer"),
    regions: str("regions"),
    remoteOk: typeof v.remoteOk === "boolean" ? v.remoteOk : base.remoteOk,
    priceAndCapacity: str("priceAndCapacity"),
    wantedCustomers: str("wantedCustomers"),
    wantedPartners: str("wantedPartners"),
  };
}

/** A history is valid only if it starts at 未審査, follows the allowed steps and moves forward in time. */
function validHistory(v: unknown): Candidate["history"] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > 200) return null;
  const out: Candidate["history"] = [];
  let prevAt = -Infinity;
  for (const h of v) {
    if (!isRecord(h) || typeof h.state !== "string" || !(HISTORY_STATES as readonly string[]).includes(h.state)) return null;
    const state = h.state as Candidate["history"][number]["state"];
    const at = typeof h.at === "string" ? Date.parse(h.at) : Number.NaN;
    if (Number.isNaN(at) || at < prevAt) return null;
    if (out.length === 0 ? state !== "unreviewed" : !NEXT[out[out.length - 1].state].includes(state)) return null;
    prevAt = at;
    out.push({ state, at: String(h.at), note: safeText(h.note, RADAR_LIMITS.maxShortText) });
  }
  return out;
}

function check(v: unknown): CheckState | null {
  return typeof v === "string" && (CHECK_STATES as readonly string[]).includes(v) ? (v as CheckState) : null;
}

function restoreCandidate(v: unknown, index: number): { candidate: Candidate; repaired: boolean } | null {
  if (!isRecord(v)) return null;
  const now = typeof v.importedAt === "string" && !Number.isNaN(Date.parse(v.importedAt)) ? new Date(v.importedAt) : new Date(0);
  // Re-parse the stored row like an import; the AI's claims are what the import stored.
  const ai = isRecord(v.aiClaims) ? v.aiClaims : {};
  // Only the AI claim fields are taken from aiClaims (it must not overwrite target, URLs, ...).
  const aiRaw = { usePermission: ai.usePermission, fit: ai.fit, contactPermission: ai.contactPermission, reasons: ai.reasons };
  const { candidate } = parseCandidate({ ...v, target: v.targetKind === "public_request" ? v.title : v.target, ...aiRaw }, index, now);
  if (!candidate) return null;

  const history = validHistory(v.history);
  const humanRaw = { usePermission: check(v.usePermission), fit: check(v.fit), contactPermission: check(v.contactPermission) };
  const reasonsRaw = isRecord(v.reasons) ? v.reasons : {};
  const storedFlags = Array.isArray(v.importFlags) ? v.importFlags.filter((f): f is string => typeof f === "string").map((f) => cleanText(f, RADAR_LIMITS.maxShortText)) : [];
  const flags = [...new Set([...storedFlags, ...candidate.importFlags])].slice(0, 30);
  const approval =
    isRecord(v.approval) && typeof v.approval.at === "string" && typeof v.approval.fingerprint === "string" && /^[0-9a-f]{8}$/.test(v.approval.fingerprint)
      ? { at: v.approval.at, fingerprint: v.approval.fingerprint }
      : null;

  if (!history) {
    // Unknown or forged history: keep the facts, start over at 未審査 with nothing confirmed.
    return {
      candidate: { ...candidate, importFlags: flags, history: [{ state: "unreviewed", at: now.toISOString(), note: "保存データの履歴が不正だったため初期化" }] },
      repaired: true,
    };
  }
  const human = (k: keyof typeof humanRaw): CheckState => humanRaw[k] ?? candidate[k];
  return {
    candidate: {
      ...candidate,
      id: typeof v.id === "string" && /^[a-z0-9]{1,40}$/.test(v.id) ? v.id : candidate.id,
      usePermission: human("usePermission"),
      fit: human("fit"),
      contactPermission: human("contactPermission"),
      reasons: {
        usePermission: safeText(reasonsRaw.usePermission, RADAR_LIMITS.maxShortText),
        fit: safeText(reasonsRaw.fit, RADAR_LIMITS.maxShortText),
        contactPermission: safeText(reasonsRaw.contactPermission, RADAR_LIMITS.maxShortText),
      },
      fitProfileKey: typeof v.fitProfileKey === "string" && /^[0-9a-f]{8}$/.test(v.fitProfileKey) ? v.fitProfileKey : null,
      checkedByOwner: v.checkedByOwner === true && candidate.checkedDate !== null,
      importFlags: flags,
      approval,
      history,
    },
    repaired: false,
  };
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e7 ? v : null;
}

function restoreRun(v: unknown): RunLog | null {
  if (!isRecord(v) || typeof v.at !== "string" || Number.isNaN(Date.parse(v.at))) return null;
  return {
    at: v.at,
    imported: num(v.imported) ?? 0,
    rejected: num(v.rejected) ?? 0,
    newCount: num(v.newCount) ?? 0,
    ready: num(v.ready) ?? 0,
    hold: num(v.hold) ?? 0,
    duplicate: num(v.duplicate) ?? 0,
    minutesResearch: num(v.minutesResearch),
    minutesReview: num(v.minutesReview),
    costYen: num(v.costYen),
  };
}

export function restoreWorkspace(raw: string | null): RestoreResult {
  const empty = (corrupt: boolean): RestoreResult => ({ workspace: emptyWorkspace(), dropped: 0, repaired: 0, corrupt });
  if (!raw) return empty(false);
  if (raw.length > RADAR_LIMITS.maxStoreBytes) return empty(true);
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return empty(true);
  }
  if (!isRecord(data) || data.version !== RADAR_SCHEMA_VERSION) return empty(true);

  const list = Array.isArray(data.candidates) ? data.candidates : [];
  const seen = new Set<string>();
  const candidates: Candidate[] = [];
  let repaired = 0;
  list.forEach((row, i) => {
    if (candidates.length >= RADAR_LIMITS.maxCandidates) return;
    const r = restoreCandidate(row, i);
    if (!r || seen.has(r.candidate.id)) return;
    seen.add(r.candidate.id);
    candidates.push(r.candidate);
    if (r.repaired) repaired += 1;
  });
  const dncRaw = Array.isArray(data.dnc) ? data.dnc : [];
  const dnc: DncEntry[] = dncRaw
    .filter((d): d is Record<string, unknown> => isRecord(d) && typeof d.key === "string" && /^(name|site|source):/.test(d.key) && d.key.length <= RADAR_LIMITS.maxDncKey)
    .map((d) => ({ key: String(d.key), label: safeText(d.label, RADAR_LIMITS.maxShortText), addedAt: cleanText(d.addedAt, 40) }));
  const runs = (Array.isArray(data.runs) ? data.runs : []).map(restoreRun).filter((r): r is RunLog => r !== null).slice(-200);
  return {
    workspace: { version: RADAR_SCHEMA_VERSION, profile: restoreProfile(data.profile), candidates, dnc, runs },
    dropped: list.length - candidates.length + (dncRaw.length - dnc.length),
    repaired,
    corrupt: false,
  };
}

const FINAL: readonly string[] = ["contacted_manually", "replied", "meeting", "won", "lost", "dnc"];

/**
 * Add imported candidates. A re-import of a posting already in the workspace
 * (same source) that has not been contacted updates that candidate instead
 * of adding a duplicate: new facts and AI claims, owner checks back to
 * unknown (blocked stays), approval voided, history kept.
 */
/** Same subject on the same page: same company name, or (public request) same title. */
function sameSubject(a: Candidate, b: Candidate): boolean {
  if (a.targetKind !== b.targetKind) return false;
  if (a.targetKind === "public_request") return a.title === b.title;
  const na = normalizeName(a.target);
  return na !== null && na !== "" && na === normalizeName(b.target);
}

export type MergeResult = { ok: true; candidates: Candidate[]; added: number; updated: number } | { ok: false; error: string };

export function mergeImport(existing: Candidate[], accepted: Candidate[], now: Date): MergeResult {
  const out = [...existing];
  let added = 0;
  let updated = 0;
  for (const c of accepted) {
    const key = sourceKey(c.sourceUrl);
    // Update only the same subject on the same page; anything ambiguous is added and shown as a duplicate for the owner.
    const i = out.findIndex((o) => sourceKey(o.sourceUrl) === key && sameSubject(o, c) && !FINAL.includes(currentState(o)));
    if (i === -1) {
      out.push(c);
      added += 1;
      continue;
    }
    const old = out[i];
    const keep = (s: CheckState): CheckState => (s === "blocked" ? "blocked" : "unknown");
    const state = currentState(old);
    out[i] = {
      ...c,
      id: old.id,
      importedAt: old.importedAt,
      usePermission: keep(old.usePermission) === "blocked" ? "blocked" : c.usePermission,
      fit: keep(old.fit) === "blocked" ? "blocked" : c.fit,
      contactPermission: keep(old.contactPermission) === "blocked" ? "blocked" : c.contactPermission,
      reasons: {
        usePermission: old.usePermission === "blocked" ? old.reasons.usePermission : c.reasons.usePermission,
        fit: old.fit === "blocked" ? old.reasons.fit : c.reasons.fit,
        contactPermission: old.contactPermission === "blocked" ? old.reasons.contactPermission : c.reasons.contactPermission,
      },
      approval: null,
      history: state === "prepared" || state === "skipped" ? [...old.history, { state: "unreviewed", at: now.toISOString(), note: "再取り込みで情報を更新" }] : old.history,
    };
    updated += 1;
  }
  if (out.length > RADAR_LIMITS.maxCandidates) {
    return { ok: false, error: `候補は ${RADAR_LIMITS.maxCandidates} 件までです（取り込むと ${out.length} 件）。不要な候補を書き出して消してから取り込んでください` };
  }
  return { ok: true, candidates: out, added, updated };
}

/** Own-use measurements for the research (spec §6). Zero new stays zero. */
export function workspaceMetrics(ws: RadarWorkspace, today: string, externalDncKeys: readonly string[] = [], extra: { dncUnavailable?: boolean; profileKey?: string; lockReason?: string | null } = {}) {
  const counts = { total: ws.candidates.length, new: 0, ready: 0, hold: 0, stale: 0, expired: 0, duplicate: 0, blocked: 0, contacted: 0, meeting: 0, won: 0 };
  for (const c of ws.candidates) {
    const r = reviewCandidate(c, { today, others: ws.candidates, dnc: ws.dnc, externalDncKeys, ...extra });
    counts[r.status] += 1;
    if (r.isNew) counts.new += 1;
    const states = new Set(c.history.map((h) => h.state));
    if (states.has("contacted_manually")) counts.contacted += 1;
    if (states.has("meeting")) counts.meeting += 1;
    if (currentState(c) === "won") counts.won += 1;
  }
  return counts;
}
