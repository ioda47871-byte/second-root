// Business Radar (internal MVP): shared types and limits.
// Spec: Crosswalk business-radar/20261208/internal-mvp-spec-v1.md (#z6s89a).
//
// This is a research workspace kept apart from the existing sales pipeline
// (lib/sales). Nothing here sends anything, fetches anything, or touches the
// sales enums; it only records what the owner imported and decided.

export const RADAR_SCHEMA_VERSION = 1 as const;

/** Who the lead is. A private person may only appear as a public request. */
export const TARGET_KINDS = ["company", "public_request"] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

/** What kind of opportunity: never mix a real order with a guess. */
export const LEAD_TYPES = ["explicit_request", "partnership", "potential"] as const;
export type LeadType = (typeof LEAD_TYPES)[number];

/** Recruiting status as published. An undated "ongoing" ad is never "new". */
export const RECRUIT_STATUSES = ["new", "ongoing", "closed", "unknown"] as const;
export type RecruitStatus = (typeof RECRUIT_STATUSES)[number];

export const CHECK_STATES = ["verified", "unknown", "blocked"] as const;
export type CheckState = (typeof CHECK_STATES)[number];

/** How to reach the target. Only the target's own published routes count. */
export const CONTACT_METHODS = [
  "official_form",
  "official_email",
  "official_phone",
  "platform_message",
  "public_procurement",
  "visit",
  "unknown",
] as const;
export type ContactMethod = (typeof CONTACT_METHODS)[number];

/** Routes allowed for a public request (the route the requester named). */
export const PUBLIC_REQUEST_METHODS: readonly ContactMethod[] = ["platform_message", "public_procurement"];

/** Manual history. Nothing here is ever sent by the app. */
export const HISTORY_STATES = [
  "unreviewed",
  "prepared",
  "contacted_manually",
  "replied",
  "meeting",
  "won",
  "lost",
  "skipped",
  "dnc",
] as const;
export type HistoryState = (typeof HISTORY_STATES)[number];

export const HISTORY_LABELS: Record<HistoryState, string> = {
  unreviewed: "未審査",
  prepared: "連絡準備済み",
  contacted_manually: "本人が手動で連絡済み",
  replied: "返信あり",
  meeting: "商談",
  won: "成約",
  lost: "失注",
  skipped: "見送り",
  dnc: "営業不要（DNC）",
};

export const LEAD_TYPE_LABELS: Record<LeadType, string> = {
  explicit_request: "明示の発注・依頼",
  partnership: "提携・協力先の募集",
  potential: "潜在的な需要（推定）",
};

export const RECRUIT_LABELS: Record<RecruitStatus, string> = {
  new: "新着",
  ongoing: "常時募集",
  closed: "終了",
  unknown: "期限・時期不明",
};

/** Test values from the spec; adjustable, never a guarantee of freshness. */
export const RADAR_LIMITS = {
  maxPerImport: 10,
  maxImportBytes: 200_000,
  maxStoreBytes: 2_000_000,
  freshCheckDays: 7,
  explicitNoExpiryDays: 14,
  maxText: 2_000,
  maxShortText: 200,
  maxDraft: 1_500,
  /** More stored candidates than this are not restored (localStorage MVP). */
  maxCandidates: 500,
  /** Existing exclusion rows read for matching; more than this = incomplete → fail closed. */
  maxExclusions: 5_000,
  /** Longest stored DNC key (a source key carries a URL of up to 2,048 characters). */
  maxDncKey: 2_200,
  /** The exclusion list must have been read within this many minutes to approve or copy. */
  dncFreshMinutes: 30,
} as const;

/** The owner's own business: what we sell, where, and to whom. */
export type RadarProfile = {
  name: string;
  offer: string;
  regions: string;
  remoteOk: boolean;
  priceAndCapacity: string;
  wantedCustomers: string;
  wantedPartners: string;
};

export type Candidate = {
  id: string;
  targetKind: TargetKind;
  target: string;
  type: LeadType;
  recruitStatus: RecruitStatus;
  title: string;
  region: string;
  service: string;
  /** Facts confirmed at the source. */
  evidence: string;
  /** The guess: why they may need us. Kept apart from evidence. */
  hypothesis: string;
  sourceUrl: string;
  sourceDate: string | null;
  checkedDate: string | null;
  /** True only when the owner set checkedDate after opening the source (an imported date is the AI's). */
  checkedByOwner: boolean;
  expiresOn: string | null;
  contactUrl: string | null;
  contactMethod: ContactMethod;
  /**
   * Human confirmation (the owner, after opening the source). Only these count
   * for review. Imports never set "verified": an AI "blocked" is carried over,
   * anything else starts as "unknown".
   */
  usePermission: CheckState;
  fit: CheckState;
  contactPermission: CheckState;
  /** The owner's reason for each human check (required for verified / blocked). */
  reasons: { usePermission: string; fit: string; contactPermission: string };
  /** Profile key the owner's fit check was made against; a profile change voids it. */
  fitProfileKey: string | null;
  /** What the research AI claimed. Shown for reference only, never trusted. */
  aiClaims: { usePermission: CheckState; fit: CheckState; contactPermission: CheckState; reasons: { usePermission: string; fit: string; contactPermission: string } };
  unknowns: string;
  draft: string;
  /** Owner approval is bound to the exact draft + route; any edit voids it. */
  approval: { at: string; fingerprint: string } | null;
  history: { state: HistoryState; at: string; note: string }[];
  importedAt: string;
  /** Problems found on import (masked contact data, suspicious text, ...). */
  importFlags: string[];
};

export type DncEntry = { key: string; label: string; addedAt: string };

export type RunLog = {
  at: string;
  imported: number;
  rejected: number;
  newCount: number;
  ready: number;
  hold: number;
  duplicate: number;
  minutesResearch: number | null;
  minutesReview: number | null;
  costYen: number | null;
};

export type RadarWorkspace = {
  version: typeof RADAR_SCHEMA_VERSION;
  profile: RadarProfile;
  candidates: Candidate[];
  dnc: DncEntry[];
  runs: RunLog[];
};

export const SECOND_ROOT_PROFILE: RadarProfile = {
  name: "Second Root",
  offer: "小規模店舗・中小企業向けのホームページ制作・更新（買い切りの制作と、更新の相談）",
  regions: "愛知県（名古屋市・一宮市など）。遠隔での打ち合わせも可",
  remoteOk: true,
  priceAndCapacity: "価格・対応範囲は現行の料金表と契約に従う（ここでは推測しない）",
  wantedCustomers: "公式に制作を依頼している事業者、新設・移転した法人、サイトに課題がある店舗",
  wantedPartners: "広告・印刷・制作会社などで、Web制作の協力先を公式に募集している会社",
};

export function emptyWorkspace(): RadarWorkspace {
  return { version: RADAR_SCHEMA_VERSION, profile: { ...SECOND_ROOT_PROFILE }, candidates: [], dnc: [], runs: [] };
}
