import { normalizeName } from "@/lib/sales/normalize";
import { websiteKey } from "@/lib/sales/url";
import { RADAR_LIMITS, type Candidate, type DncEntry } from "./model";

// Review gate. "ready" only when every check is verified, the source is fresh
// and unexpired, there is a route and a draft, and the target is neither a
// duplicate nor on a do-not-contact list. Everything else says why not.
// The owner still approves each candidate; "ready" is not an approval.

export type ReviewStatus = "ready" | "hold" | "stale" | "expired" | "duplicate" | "blocked";

export type Review = {
  status: ReviewStatus;
  reasons: string[];
  /** The earliest date that matters (expiry), for sorting. */
  deadline: string | null;
  isNew: boolean;
};

export const REVIEW_LABELS: Record<ReviewStatus, string> = {
  ready: "連絡準備できる（本人の承認が必要）",
  hold: "保留（未確認の項目あり）",
  stale: "確認が古い（現況を確認し直す）",
  expired: "期限切れ",
  duplicate: "重複",
  blocked: "不可",
};

const OFFICIAL_SITE_METHODS = new Set(["official_form", "official_email", "official_phone"]);

export function daysBetween(fromIso: string, today: string): number {
  return Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

/** Keys used against the DNC list and other candidates (same keys as lib/sales). */
export function candidateKeys(c: Pick<Candidate, "target" | "contactUrl" | "contactMethod" | "sourceUrl" | "targetKind">): string[] {
  const keys: string[] = [];
  // A public request is identified by its posting, not by the requester's name.
  if (c.targetKind === "company") {
    const name = normalizeName(c.target);
    if (name) keys.push(`name:${name}`);
  }
  if (c.contactUrl && OFFICIAL_SITE_METHODS.has(c.contactMethod)) {
    const site = websiteKey(c.contactUrl);
    if (site) keys.push(`site:${site}`);
  }
  keys.push(`source:${c.sourceUrl.split("#")[0]}`);
  return keys;
}

/** DNC keys built from the existing sales exclusion list (lib/admin/exclusions). */
export function dncKeysFromExclusions(rows: { normalizedName: string | null; websiteDomain: string | null }[]): string[] {
  const keys: string[] = [];
  for (const r of rows) {
    if (r.normalizedName) keys.push(`name:${r.normalizedName}`);
    if (r.websiteDomain) keys.push(`site:${r.websiteDomain}`);
  }
  return keys;
}

export function reviewCandidate(
  c: Candidate,
  ctx: { today: string; others: Candidate[]; dnc: DncEntry[]; externalDncKeys?: readonly string[] },
): Review {
  const reasons: string[] = [];
  let status: ReviewStatus = "ready";
  const worse = (s: ReviewStatus) => {
    const order: ReviewStatus[] = ["ready", "hold", "stale", "expired", "duplicate", "blocked"];
    if (order.indexOf(s) > order.indexOf(status)) status = s;
  };

  const keys = candidateKeys(c);
  const dncKeys = new Set([...ctx.dnc.map((d) => d.key), ...(ctx.externalDncKeys ?? [])]);
  if (keys.some((k) => dncKeys.has(k)) || c.history.some((h) => h.state === "dnc")) {
    worse("blocked");
    reasons.push("営業不要（DNC）に登録されています");
  }

  for (const [field, label] of [
    ["usePermission", "情報の利用・商用利用の条件"],
    ["fit", "自社との適合"],
    ["contactPermission", "連絡してよいか（窓口の用途・営業お断りの表示）"],
  ] as const) {
    const state = c[field];
    if (state === "blocked") {
      worse("blocked");
      reasons.push(`${label}：不可${c.reasons[field] ? `（${c.reasons[field]}）` : ""}`);
    } else if (state === "unknown") {
      worse("hold");
      reasons.push(`${label}：未確認`);
    }
  }

  if (c.recruitStatus === "closed") {
    worse("expired");
    reasons.push("募集は終了しています");
  }
  if (c.expiresOn && c.expiresOn < ctx.today) {
    worse("expired");
    reasons.push(`期限（${c.expiresOn}）を過ぎています`);
  }

  if (!c.checkedDate) {
    worse("stale");
    reasons.push("確認日がありません");
  } else if (c.checkedDate > ctx.today) {
    worse("stale");
    reasons.push("確認日が未来の日付です");
  } else {
    const age = daysBetween(c.checkedDate, ctx.today);
    if (age > RADAR_LIMITS.freshCheckDays) {
      worse("stale");
      reasons.push(`確認から ${age} 日たっています（${RADAR_LIMITS.freshCheckDays} 日まで）`);
    }
    if (c.type === "explicit_request" && !c.expiresOn && c.sourceDate && daysBetween(c.sourceDate, ctx.today) > RADAR_LIMITS.explicitNoExpiryDays) {
      worse("stale");
      reasons.push(`期限のない依頼で、掲載から ${RADAR_LIMITS.explicitNoExpiryDays} 日を超えています（募集が続いているか確認する）`);
    }
  }

  if (c.contactMethod === "unknown") {
    worse("hold");
    reasons.push("連絡の経路が決まっていません");
  } else if (c.contactMethod !== "visit" && !c.contactUrl) {
    worse("hold");
    reasons.push("連絡先のページ（公式の窓口・募集ページ）の URL がありません");
  }
  if (!c.draft.trim()) {
    worse("hold");
    reasons.push("初回の提案文がありません");
  }
  if (c.importFlags.length > 0) {
    worse("hold");
    reasons.push(...c.importFlags.map((f) => `取り込み時の注意：${f}`));
  }

  // The earlier one (by import time, then list order) is kept; later ones are duplicates.
  const myIndex = ctx.others.findIndex((o) => o.id === c.id);
  const dup = ctx.others.find((o, i) => {
    if (o.id === c.id) return false;
    const earlier = o.importedAt < c.importedAt || (o.importedAt === c.importedAt && (myIndex === -1 || i < myIndex));
    return earlier && candidateKeys(o).some((k) => keys.includes(k));
  });
  if (dup) {
    worse("duplicate");
    reasons.push(`先に取り込んだ「${dup.target}」と同じ相手・募集の可能性があります`);
  }

  const isNew = c.recruitStatus === "new" && c.sourceDate !== null && daysBetween(c.sourceDate, ctx.today) <= RADAR_LIMITS.freshCheckDays;
  return { status, reasons, deadline: c.expiresOn, isNew };
}

/** The exact text + route the owner approves; any change voids the approval. */
export function approvalFingerprint(c: Pick<Candidate, "draft" | "contactUrl" | "contactMethod" | "target">): string {
  const s = JSON.stringify([c.target, c.contactMethod, c.contactUrl ?? "", c.draft]);
  // FNV-1a, enough to detect an edit (not a security boundary).
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function isApprovalValid(c: Candidate): boolean {
  return c.approval !== null && c.approval.fingerprint === approvalFingerprint(c);
}
