import {
  CHECK_STATES,
  CONTACT_METHODS,
  HISTORY_LABELS,
  PUBLIC_REQUEST_METHODS,
  RADAR_LIMITS,
  RECRUIT_STATUSES,
  type Candidate,
  type CheckState,
  type ContactMethod,
  type HistoryState,
  type RecruitStatus,
} from "./model";
import { parseDate, safePublicUrl, safeText } from "./parse";
import { CHECK_LABELS, approvalFingerprint, isApprovalValid, reviewCandidate, type Review, type ReviewContext } from "./review";

// Manual history, owner checks and owner approval. The app never contacts
// anyone: these functions only record what the owner did by hand. Every
// change re-runs the same cleaning as the import, and anything that changes
// what would be sent, to whom, or why it is allowed voids the approval.

export const NEXT: Record<HistoryState, readonly HistoryState[]> = {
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

/** States from which a first contact may still be prepared or copied. */
const PRE_CONTACT: readonly HistoryState[] = ["unreviewed", "prepared"];

export function currentState(c: Candidate): HistoryState {
  return c.history.length > 0 ? c.history[c.history.length - 1].state : "unreviewed";
}

export function allowedNext(c: Candidate): readonly HistoryState[] {
  return NEXT[currentState(c)];
}

export type Outcome = { ok: true; candidate: Candidate } | { ok: false; error: string };

/**
 * The one gate for copying the draft or recording a first contact. Checked at
 * the moment of the action (not only by disabled buttons): current review
 * (today's date, DNC lists, exclusion list read), a valid approval of the
 * saved draft, and a state before first contact.
 */
export function contactGate(c: Candidate, review: Review, opts: { unsaved?: boolean } = {}): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const state = currentState(c);
  if (opts.unsaved) reasons.push("保存していない変更があります（文面・連絡先・確認・候補の情報）。保存するか元に戻してください");
  if (!PRE_CONTACT.includes(state)) reasons.push(`「${HISTORY_LABELS[state]}」の候補には新しく連絡しません`);
  if (review.status !== "ready") reasons.push(...(review.reasons.length > 0 ? review.reasons : [review.status]));
  if (!isApprovalValid(c)) reasons.push("本人の承認がありません（または承認後に文面・経路が変わっています）");
  return { ok: reasons.length === 0, reasons };
}

function backToReview(c: Candidate, next: Candidate, now: Date, note: string): Candidate {
  const state = currentState(c);
  return {
    ...next,
    approval: null,
    history: state === "prepared" ? [...c.history, { state: "unreviewed", at: now.toISOString(), note }] : c.history,
  };
}

/** Owner approval of the exact draft + route. Only a "ready" candidate before first contact. */
export function approve(c: Candidate, review: Review, now: Date, opts: { unsaved?: boolean } = {}): Outcome {
  if (opts.unsaved) return { ok: false, error: "保存していない変更があります。保存してから承認してください" };
  if (review.status !== "ready") return { ok: false, error: `承認できません：${review.reasons[0] ?? review.status}` };
  if (!PRE_CONTACT.includes(currentState(c))) return { ok: false, error: "この状態の候補は承認できません" };
  return { ok: true, candidate: { ...c, approval: { at: now.toISOString(), fingerprint: approvalFingerprint(c) } } };
}

/**
 * Edit the draft or the route. Cleaned like an import. A route change sets
 * "連絡してよいか" back to 未確認 (it was confirmed for the old route), and
 * any change voids the approval (prepared → 未審査).
 */
export function editCandidate(c: Candidate, patch: { draft?: string; contactUrl?: string | null; contactMethod?: ContactMethod }, now: Date): Outcome {
  const next: Candidate = { ...c };
  if (patch.draft !== undefined) next.draft = safeText(patch.draft, RADAR_LIMITS.maxDraft);
  if (patch.contactMethod !== undefined) {
    if (!(CONTACT_METHODS as readonly string[]).includes(patch.contactMethod)) return { ok: false, error: "連絡の経路が正しくありません" };
    if (c.targetKind === "public_request" && patch.contactMethod !== "unknown" && !PUBLIC_REQUEST_METHODS.includes(patch.contactMethod)) {
      return { ok: false, error: "公開の依頼は、依頼者が指定した公開の経路（サイトのメッセージ・公募の手続き）だけです" };
    }
    next.contactMethod = patch.contactMethod;
  }
  if (patch.contactUrl !== undefined) {
    if (patch.contactUrl === null || patch.contactUrl.trim() === "") next.contactUrl = null;
    else {
      const u = safePublicUrl(patch.contactUrl);
      if (!u.url || u.flag) return { ok: false, error: `連絡先の URL を使えません：${u.flag ?? "不正な URL"}` };
      next.contactUrl = u.url;
    }
  }
  const routeChanged = next.contactMethod !== c.contactMethod || next.contactUrl !== c.contactUrl;
  if (routeChanged) {
    next.contactPermission = c.contactPermission === "blocked" ? "blocked" : "unknown";
    next.reasons = { ...c.reasons, contactPermission: c.contactPermission === "blocked" ? c.reasons.contactPermission : "" };
  }
  if (approvalFingerprint(next) === approvalFingerprint(c) && !routeChanged) return { ok: true, candidate: next };
  return { ok: true, candidate: backToReview(c, next, now, routeChanged ? "連絡経路を変えたため再審査" : "承認後に文面を編集したため再審査") };
}

/** The owner's own check after opening the source. verified / blocked need a reason. */
export function setHumanCheck(
  c: Candidate,
  field: "usePermission" | "fit" | "contactPermission",
  state: CheckState,
  reason: string,
  now: Date,
  currentProfileKey: string,
): Outcome {
  if (!(CHECK_STATES as readonly string[]).includes(state)) return { ok: false, error: "確認の状態が正しくありません" };
  const why = safeText(reason, RADAR_LIMITS.maxShortText);
  if (state !== "unknown" && !why) return { ok: false, error: `${CHECK_LABELS[field]}：根拠（何を見て判断したか）を書いてください` };
  const next: Candidate = {
    ...c,
    [field]: state,
    reasons: { ...c.reasons, [field]: state === "unknown" ? "" : why },
    fitProfileKey: field === "fit" ? (state === "verified" ? currentProfileKey : null) : c.fitProfileKey,
  };
  const loosened = state === "verified" && c[field] !== "verified";
  // Tightening (verified → unknown / blocked) voids the approval; confirming does not change the draft.
  if (loosened || (c[field] === state && c.reasons[field] === next.reasons[field])) return { ok: true, candidate: next };
  return { ok: true, candidate: backToReview(c, next, now, `${CHECK_LABELS[field]}の確認を変えたため再審査`) };
}

export type FactsPatch = Partial<{
  checkedDate: string | null;
  sourceDate: string | null;
  expiresOn: string | null;
  recruitStatus: RecruitStatus;
  evidence: string;
  hypothesis: string;
  unknowns: string;
}>;

/** Re-check / update the facts after opening the source again. Any update voids the approval. */
export function updateFacts(c: Candidate, patch: FactsPatch, now: Date): Outcome {
  const next: Candidate = { ...c };
  for (const key of ["checkedDate", "sourceDate", "expiresOn"] as const) {
    const v = patch[key];
    if (v === undefined) continue;
    if (v === null || v === "") next[key] = null;
    else {
      const d = parseDate(v);
      if (!d) return { ok: false, error: `${key} は YYYY-MM-DD の実在する日付で入力してください` };
      next[key] = d;
    }
  }
  if (patch.recruitStatus !== undefined) {
    if (!(RECRUIT_STATUSES as readonly string[]).includes(patch.recruitStatus)) return { ok: false, error: "募集の状況が正しくありません" };
    if (patch.recruitStatus === "new" && !next.sourceDate) return { ok: false, error: "掲載日が分からない募集は「新着」にできません" };
    next.recruitStatus = patch.recruitStatus;
  }
  if (patch.evidence !== undefined) next.evidence = safeText(patch.evidence, RADAR_LIMITS.maxText);
  if (patch.hypothesis !== undefined) next.hypothesis = safeText(patch.hypothesis, RADAR_LIMITS.maxText);
  if (patch.unknowns !== undefined) next.unknowns = safeText(patch.unknowns, RADAR_LIMITS.maxText);
  // A date the owner enters here is the owner's own check of the source.
  if (patch.checkedDate !== undefined) next.checkedByOwner = next.checkedDate !== null;
  // New facts (what, when, until when, whether still open) mean the earlier owner checks no longer apply.
  const factsChanged = (["evidence", "hypothesis", "sourceDate", "expiresOn", "recruitStatus"] as const).some((k) => next[k] !== c[k]);
  if (factsChanged) {
    for (const f of ["usePermission", "fit", "contactPermission"] as const) {
      if (next[f] === "verified") {
        next[f] = "unknown";
        next.reasons = { ...next.reasons, [f]: "" };
      }
    }
    next.fitProfileKey = null;
  }
  return { ok: true, candidate: backToReview(c, next, now, factsChanged ? "候補の情報が変わったため、本人の確認からやり直し" : "出典を再確認したため再審査") };
}

/**
 * Record a manual step. "prepared" and "contacted_manually" go through the
 * contact gate with the current review. Later steps (返信・商談・成約・失注)
 * only record what already happened.
 */
export function transition(c: Candidate, to: HistoryState, now: Date, note: string, ctx: ReviewContext, opts: { unsaved?: boolean } = {}): Outcome {
  const from = currentState(c);
  if (!NEXT[from].includes(to)) return { ok: false, error: `「${HISTORY_LABELS[from]}」から「${HISTORY_LABELS[to]}」には進めません` };
  let memo = safeText(note, RADAR_LIMITS.maxShortText);
  if (to === "prepared") {
    const gate = contactGate(c, reviewCandidate(c, ctx), opts);
    if (!gate.ok) return { ok: false, error: `${HISTORY_LABELS[to]}にできません：${gate.reasons[0]}` };
  }
  if (to === "contacted_manually") {
    // Recording a contact the owner already made by hand. It must be the approved text,
    // but it is a record of the past, not a permission: if the gate is closed now, say so.
    if (opts.unsaved) return { ok: false, error: "保存していない変更があります。保存するか元に戻してから記録してください" };
    if (!isApprovalValid(c)) return { ok: false, error: "承認された文面・経路がありません（承認後に変更されています）。連絡した内容を確かめてください" };
    const gate = contactGate(c, reviewCandidate(c, ctx));
    if (!gate.ok) memo = `事後記録（記録した時点では連絡の条件を満たしていません：${gate.reasons[0]}）${memo ? ` ${memo}` : ""}`.slice(0, RADAR_LIMITS.maxShortText);
  }
  return { ok: true, candidate: { ...c, history: [...c.history, { state: to, at: now.toISOString(), note: memo }] } };
}
