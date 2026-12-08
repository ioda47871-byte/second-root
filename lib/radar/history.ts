import { HISTORY_LABELS, RADAR_LIMITS, type Candidate, type HistoryState } from "./model";
import { approvalFingerprint, isApprovalValid, reviewCandidate, type Review } from "./review";

// Manual history and owner approval. The app never contacts anyone: these
// functions only record what the owner did by hand.

const NEXT: Record<HistoryState, readonly HistoryState[]> = {
  unreviewed: ["prepared", "skipped", "dnc"],
  prepared: ["contacted_manually", "skipped", "dnc", "unreviewed"],
  contacted_manually: ["replied", "lost", "dnc"],
  replied: ["meeting", "lost", "dnc"],
  meeting: ["won", "lost", "dnc"],
  won: [],
  lost: ["dnc"],
  skipped: ["unreviewed", "dnc"],
  dnc: [],
};

export function currentState(c: Candidate): HistoryState {
  return c.history.length > 0 ? c.history[c.history.length - 1].state : "unreviewed";
}

export function allowedNext(c: Candidate): readonly HistoryState[] {
  return NEXT[currentState(c)];
}

export type Outcome = { ok: true; candidate: Candidate } | { ok: false; error: string };

/** Owner approval of the exact draft + route. Only a "ready" candidate can be approved. */
export function approve(c: Candidate, review: Review, now: Date): Outcome {
  if (review.status !== "ready") return { ok: false, error: `承認できません：${review.reasons[0] ?? review.status}` };
  return { ok: true, candidate: { ...c, approval: { at: now.toISOString(), fingerprint: approvalFingerprint(c) } } };
}

/**
 * Edit the draft or route. A change voids the approval and, if the candidate
 * was already prepared, returns it to 未審査 for a new review.
 */
export function editCandidate(c: Candidate, patch: Partial<Pick<Candidate, "draft" | "contactUrl" | "contactMethod" | "hypothesis" | "unknowns">>, now: Date): Candidate {
  const next: Candidate = {
    ...c,
    ...patch,
    draft: (patch.draft ?? c.draft).slice(0, RADAR_LIMITS.maxDraft),
  };
  if (approvalFingerprint(next) === approvalFingerprint(c)) return next;
  const wasPrepared = currentState(c) === "prepared";
  return {
    ...next,
    approval: null,
    history: wasPrepared ? [...c.history, { state: "unreviewed", at: now.toISOString(), note: "承認後に文面・経路を編集したため再審査" }] : c.history,
  };
}

/** Record a manual step. "prepared" needs a ready review and a valid approval. */
export function transition(c: Candidate, to: HistoryState, now: Date, note: string, ctx: Parameters<typeof reviewCandidate>[1]): Outcome {
  const from = currentState(c);
  if (!NEXT[from].includes(to)) return { ok: false, error: `「${HISTORY_LABELS[from]}」から「${HISTORY_LABELS[to]}」には進めません` };
  if (to === "prepared") {
    const review = reviewCandidate(c, ctx);
    if (review.status !== "ready") return { ok: false, error: `連絡準備にできません：${review.reasons[0] ?? review.status}` };
    if (!isApprovalValid(c)) return { ok: false, error: "本人の承認がありません（または承認後に編集されています）" };
  }
  if (to === "contacted_manually" && !isApprovalValid(c)) {
    return { ok: false, error: "承認された文面と違います。もう一度審査・承認してください" };
  }
  return { ok: true, candidate: { ...c, history: [...c.history, { state: to, at: now.toISOString(), note: note.slice(0, RADAR_LIMITS.maxShortText) }] } };
}
