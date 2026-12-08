import { normalizeName } from "@/lib/sales/normalize";
import { websiteKey } from "@/lib/sales/url";
import { RADAR_LIMITS, type Candidate, type DncEntry, type RadarProfile } from "./model";

// Review gate. "ready" only when the owner (not the research AI) has
// confirmed every check with a reason, the source is fresh and unexpired,
// the facts needed to judge it are present, there is a route and a draft, the
// existing exclusion list was read completely, and the target is neither a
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

export type ReviewContext = {
  today: string;
  others: Candidate[];
  dnc: DncEntry[];
  externalDncKeys?: readonly string[];
  /** The existing exclusion list could not be read completely: nothing is ready. */
  dncUnavailable?: boolean;
  /** Current profile key; a fit check made against another profile is void. */
  profileKey?: string;
  /** Workspace-wide stop (storage repaired / changed in another tab / not saved): nothing is ready. */
  lockReason?: string | null;
};

export const REVIEW_LABELS: Record<ReviewStatus, string> = {
  ready: "連絡準備できる（本人の承認が必要）",
  hold: "保留（未確認の項目あり）",
  stale: "確認が古い（現況を確認し直す）",
  expired: "期限切れ",
  duplicate: "重複",
  blocked: "不可",
};

export const CHECK_LABELS = {
  usePermission: "情報の利用・商用利用の条件",
  fit: "自社との適合",
  contactPermission: "連絡してよいか（窓口の用途・営業お断りの表示）",
} as const;

const OFFICIAL_SITE_METHODS = new Set(["official_form", "official_email", "official_phone"]);
const TRACKING_PARAM = /^(utm_[a-z]+|fbclid|gclid|yclid|mc_[a-z]+|ref|ref_src)$/i;

export function daysBetween(fromIso: string, today: string): number {
  return Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

/** Same posting, whatever the tracking parameters, case of the host or trailing slash. */
export function sourceKey(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    const params = [...u.searchParams.entries()].filter(([k]) => !TRACKING_PARAM.test(k)).sort(([a], [b]) => a.localeCompare(b));
    u.search = params.length > 0 ? `?${new URLSearchParams(params).toString()}` : "";
    const path = u.pathname.replace(/\/+$/, "") || "/";
    return `source:${u.protocol}//${u.hostname.toLowerCase()}${u.port ? `:${u.port}` : ""}${path}${u.search}`;
  } catch {
    return `source:${url}`;
  }
}

/** Keys used to find duplicates between candidates (strict: same business or same posting). */
export function candidateKeys(c: Pick<Candidate, "target" | "contactUrl" | "contactMethod" | "sourceUrl" | "targetKind">): string[] {
  const keys: string[] = [];
  // A public request is identified by its posting, not by the requester.
  if (c.targetKind === "company") {
    const name = normalizeName(c.target);
    if (name) keys.push(`name:${name}`);
  }
  if (c.contactUrl && OFFICIAL_SITE_METHODS.has(c.contactMethod)) {
    const site = websiteKey(c.contactUrl);
    if (site) keys.push(`site:${site}`);
  }
  keys.push(sourceKey(c.sourceUrl));
  return keys;
}

/**
 * Keys checked against the do-not-contact lists: the duplicate keys plus the
 * site of the contact page and of the source, whatever the method
 * (conservative: a match blocks).
 */
export function dncMatchKeys(c: Pick<Candidate, "target" | "contactUrl" | "contactMethod" | "sourceUrl" | "targetKind">): string[] {
  const keys = new Set(candidateKeys(c));
  if (c.targetKind === "company") {
    for (const u of [c.contactUrl, c.sourceUrl]) {
      const site = u ? websiteKey(u) : null;
      if (site) keys.add(`site:${site}`);
    }
  }
  return [...keys];
}

/** Keys to store when the owner marks a candidate DNC (a public request: its posting only). */
export function dncKeysToStore(c: Candidate): string[] {
  return c.targetKind === "public_request" ? [sourceKey(c.sourceUrl)] : candidateKeys(c).filter((k) => !k.startsWith("source:"));
}

/**
 * DNC keys built from the existing sales exclusion list (lib/admin/exclusions):
 * the stored normalized name and domain, and the label as a name too.
 * Instagram handles, email digests and addresses are not compared here: a
 * Radar candidate carries none of them.
 */
export function dncKeysFromExclusions(rows: { normalizedName: string | null; websiteDomain: string | null; label?: string | null }[]): string[] {
  const keys = new Set<string>();
  for (const r of rows) {
    if (r.normalizedName) keys.add(`name:${r.normalizedName}`);
    const fromLabel = r.label ? normalizeName(r.label) : null;
    if (fromLabel) keys.add(`name:${fromLabel}`);
    if (r.websiteDomain) keys.add(`site:${r.websiteDomain}`);
  }
  return [...keys];
}

/** A short key of the parts of the profile that decide fit. */
export function profileKey(p: Pick<RadarProfile, "offer" | "regions" | "remoteOk" | "priceAndCapacity" | "wantedCustomers" | "wantedPartners">): string {
  return fnv(JSON.stringify([p.offer, p.regions, p.remoteOk, p.priceAndCapacity, p.wantedCustomers, p.wantedPartners]));
}

export function reviewCandidate(c: Candidate, ctx: ReviewContext): Review {
  const reasons: string[] = [];
  let status: ReviewStatus = "ready";
  const worse = (s: ReviewStatus) => {
    const order: ReviewStatus[] = ["ready", "hold", "stale", "expired", "duplicate", "blocked"];
    if (order.indexOf(s) > order.indexOf(status)) status = s;
  };

  if (ctx.lockReason) {
    worse("hold");
    reasons.push(ctx.lockReason);
  }
  if (ctx.dncUnavailable) {
    worse("hold");
    reasons.push("既存の除外リストを全件・最新の状態で確認できていません（読み込み失敗・件数の不一致・読み込みから時間がたった）。ページを再読み込みしてください");
  }
  const dncKeys = new Set([...ctx.dnc.map((d) => d.key), ...(ctx.externalDncKeys ?? [])]);
  if (dncMatchKeys(c).some((k) => dncKeys.has(k)) || c.history.some((h) => h.state === "dnc")) {
    worse("blocked");
    reasons.push("営業不要（DNC）・除外リストに該当します");
  }

  for (const field of ["usePermission", "fit", "contactPermission"] as const) {
    const label = CHECK_LABELS[field];
    const state = c[field];
    if (state === "blocked") {
      worse("blocked");
      reasons.push(`${label}：不可${c.reasons[field] ? `（${c.reasons[field]}）` : ""}`);
    } else if (state === "unknown") {
      worse("hold");
      reasons.push(`${label}：本人が未確認${c.aiClaims[field] === "verified" ? "（AI は確認済みと申告。出典を見て確かめる）" : ""}`);
    } else if (!c.reasons[field].trim()) {
      worse("hold");
      reasons.push(`${label}：確認の根拠が書かれていません`);
    }
  }
  if (c.fit === "verified" && ctx.profileKey && c.fitProfileKey !== ctx.profileKey) {
    worse("hold");
    reasons.push("事業者プロフィールが変わったため、自社との適合を確認し直してください");
  }

  if (!c.evidence.trim()) {
    worse("hold");
    reasons.push("確認した事実（evidence）がありません");
  }
  if (!c.hypothesis.trim()) {
    worse("hold");
    reasons.push("提案の理由（hypothesis）がありません");
  }

  if (c.recruitStatus === "closed") {
    worse("expired");
    reasons.push("募集は終了しています");
  } else if (c.recruitStatus === "unknown" && c.type !== "potential") {
    // A potential need has no recruitment to report; an explicit request or partnership must say its status.
    worse("hold");
    reasons.push("募集の状況（新着・常時・終了）が分かりません");
  }
  // A deadline is a date only: the deadline day itself counts as too late.
  if (c.expiresOn && c.expiresOn <= ctx.today) {
    worse("expired");
    reasons.push(c.expiresOn === ctx.today ? `期限（${c.expiresOn}）が今日です。時刻が分からないため締め切り扱いにします` : `期限（${c.expiresOn}）を過ぎています`);
  }
  if (c.sourceDate && c.sourceDate > ctx.today) {
    worse("stale");
    reasons.push("掲載日が未来の日付です");
  }
  if (c.type === "explicit_request" && !c.sourceDate) {
    worse("hold");
    reasons.push("明示の依頼なのに掲載日が分かりません");
  }

  if (c.checkedDate && !c.checkedByOwner) {
    worse("hold");
    reasons.push(`本人が出典を確認した日が記録されていません（${c.checkedDate} は調査した AI の確認日）。出典を開いて「今日確認した」で記録してください`);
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
  const keys = candidateKeys(c);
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

  const age = c.sourceDate ? daysBetween(c.sourceDate, ctx.today) : -1;
  const isNew = c.recruitStatus === "new" && age >= 0 && age <= RADAR_LIMITS.freshCheckDays;
  return { status, reasons, deadline: c.expiresOn, isNew };
}

function fnv(s: string): string {
  // FNV-1a: detects an edit; NOT a security boundary (anyone can recompute it).
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** The exact text + route the owner approves; any change voids the approval. */
export function approvalFingerprint(c: Pick<Candidate, "draft" | "contactUrl" | "contactMethod" | "target">): string {
  return fnv(JSON.stringify([c.target, c.contactMethod, c.contactUrl ?? "", c.draft]));
}

export function isApprovalValid(c: Candidate): boolean {
  return c.approval !== null && c.approval.fingerprint === approvalFingerprint(c);
}
