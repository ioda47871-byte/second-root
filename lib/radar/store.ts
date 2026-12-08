import { parseCandidate } from "./parse";
import {
  HISTORY_STATES,
  RADAR_LIMITS,
  RADAR_SCHEMA_VERSION,
  SECOND_ROOT_PROFILE,
  emptyWorkspace,
  type Candidate,
  type DncEntry,
  type RadarProfile,
  type RadarWorkspace,
  type RunLog,
} from "./model";
import { reviewCandidate } from "./review";
import { currentState } from "./history";

// Save / restore the workspace (browser localStorage in the MVP; a DB table
// only after a separate approval — see docs/business-radar/migration-draft.sql).
// Restoring re-validates everything: stored data is treated like an import.

export const STORAGE_KEY = "sr.businessRadar.v1";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function serializeWorkspace(ws: RadarWorkspace): string {
  const s = JSON.stringify(ws);
  if (new TextEncoder().encode(s).length > RADAR_LIMITS.maxStoreBytes) throw new Error("workspace_too_large");
  return s;
}

function restoreProfile(v: unknown): RadarProfile {
  const base = { ...SECOND_ROOT_PROFILE };
  if (!isRecord(v)) return base;
  const str = (k: keyof RadarProfile) => (typeof v[k] === "string" ? String(v[k]).slice(0, RADAR_LIMITS.maxText) : (base[k] as string));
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

function restoreCandidate(v: unknown, index: number): Candidate | null {
  if (!isRecord(v)) return null;
  const now = typeof v.importedAt === "string" && !Number.isNaN(Date.parse(v.importedAt)) ? new Date(v.importedAt) : new Date(0);
  // Imported flags are kept; a re-parse would otherwise flag the masked text again.
  const { candidate } = parseCandidate(v, index, now);
  if (!candidate) return null;
  const history = Array.isArray(v.history)
    ? v.history
        .filter((h): h is Record<string, unknown> => isRecord(h) && (HISTORY_STATES as readonly string[]).includes(String(h.state)))
        .map((h) => ({ state: h.state as Candidate["history"][number]["state"], at: String(h.at ?? ""), note: String(h.note ?? "").slice(0, RADAR_LIMITS.maxShortText) }))
    : [];
  const approval =
    isRecord(v.approval) && typeof v.approval.at === "string" && typeof v.approval.fingerprint === "string"
      ? { at: v.approval.at, fingerprint: v.approval.fingerprint }
      : null;
  return {
    ...candidate,
    id: typeof v.id === "string" && /^[a-z0-9]{1,40}$/.test(v.id) ? v.id : candidate.id,
    importFlags: Array.isArray(v.importFlags) ? v.importFlags.filter((f): f is string => typeof f === "string").slice(0, 20) : candidate.importFlags,
    approval,
    history: history.length > 0 ? history : candidate.history,
  };
}

export function restoreWorkspace(raw: string | null): { workspace: RadarWorkspace; dropped: number } {
  if (!raw) return { workspace: emptyWorkspace(), dropped: 0 };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { workspace: emptyWorkspace(), dropped: 0 };
  }
  if (!isRecord(data) || data.version !== RADAR_SCHEMA_VERSION) return { workspace: emptyWorkspace(), dropped: 0 };
  const list = Array.isArray(data.candidates) ? data.candidates : [];
  const candidates = list.map(restoreCandidate).filter((c): c is Candidate => c !== null);
  const dnc: DncEntry[] = Array.isArray(data.dnc)
    ? data.dnc.filter((d): d is DncEntry => isRecord(d) && typeof d.key === "string" && /^(name|site|source):/.test(d.key)).map((d) => ({ key: d.key.slice(0, 300), label: String(d.label ?? "").slice(0, 200), addedAt: String(d.addedAt ?? "") }))
    : [];
  const runs: RunLog[] = Array.isArray(data.runs) ? (data.runs.filter(isRecord) as RunLog[]).slice(-200) : [];
  return { workspace: { version: RADAR_SCHEMA_VERSION, profile: restoreProfile(data.profile), candidates, dnc, runs }, dropped: list.length - candidates.length };
}

/** Own-use measurements for the research (spec §6). Zero new stays zero. */
export function workspaceMetrics(ws: RadarWorkspace, today: string, externalDncKeys: readonly string[] = []) {
  const counts = { total: ws.candidates.length, new: 0, ready: 0, hold: 0, stale: 0, expired: 0, duplicate: 0, blocked: 0, contacted: 0, meeting: 0, won: 0 };
  for (const c of ws.candidates) {
    const r = reviewCandidate(c, { today, others: ws.candidates, dnc: ws.dnc, externalDncKeys });
    counts[r.status] += 1;
    if (r.isNew) counts.new += 1;
    const states = new Set(c.history.map((h) => h.state));
    if (states.has("contacted_manually")) counts.contacted += 1;
    if (states.has("meeting")) counts.meeting += 1;
    if (currentState(c) === "won") counts.won += 1;
  }
  return counts;
}
