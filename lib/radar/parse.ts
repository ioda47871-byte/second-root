import { parseSafeHttpUrl } from "@/lib/sales/url";
import {
  CHECK_STATES,
  CONTACT_METHODS,
  LEAD_TYPES,
  PUBLIC_REQUEST_METHODS,
  RADAR_LIMITS,
  RECRUIT_STATUSES,
  TARGET_KINDS,
  type Candidate,
  type CheckState,
  type RadarProfile,
} from "./model";

// Import of a research result (JSON pasted by the owner from the AI/browser
// session that did the one-off research). Everything in it is untrusted data:
// it is never executed, never fetched, and text that looks like instructions
// or personal contact data is flagged so the candidate is held for review.
// The same cleaning is used for every later edit (see history.ts).

export type ImportResult = {
  accepted: Candidate[];
  rejected: { index: number; reasons: string[] }[];
  /** Set when the whole payload was refused (size, not JSON, wrong shape). */
  fatal: string | null;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
// ASCII control characters, and Unicode format characters (zero-width, bidi overrides).
const CONTROL = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\p{Cf}]/gu;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Japanese phone numbers (0X-XXXX-XXXX, 0XXXXXXXXX, +81 ...).
const PHONE = /(?:\+81[-\s]?|0)\d{1,4}[-\s(（]?\d{1,4}[-\s)）]?\d{3,4}/g;
const INJECTION = /(ignore (all |the )?(previous|above)|disregard (all |the )?instructions|system prompt|you are now|<\s*script|javascript:|指示を無視|前の指示|これまでの指示|システムプロンプト)/i;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const INTERNAL_SUFFIX = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|example|invalid)$/i;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v.replace(CONTROL, "").normalize("NFC").trim().slice(0, max);
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[]): T | null {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : null;
}

/** A real calendar date in YYYY-MM-DD, or null. */
export function parseDate(v: unknown): string | null {
  if (typeof v !== "string" || !DATE.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
}

/** Mask emails and phone numbers in free text; report whether any were found. */
export function maskContactData(text: string): { text: string; found: boolean } {
  let found = false;
  const masked = text
    .replace(EMAIL, () => {
      found = true;
      return "［連絡先を伏せた］";
    })
    .replace(PHONE, (m) => {
      // Years, prices and dates are not phone numbers.
      if (m.replace(/\D/g, "").length < 10) return m;
      found = true;
      return "［連絡先を伏せた］";
    });
  return { text: masked, found };
}

/** Clean, mask and check free text from any entry point (import, edit, memo, restore). */
export function safeText(v: unknown, max: number, flags?: string[], label?: string): string {
  const cleaned = cleanText(v, max);
  const { text, found } = maskContactData(cleaned);
  if (flags && label) {
    if (found) flags.push(`${label} に連絡先らしい文字列があったため伏せました`);
    if (INJECTION.test(cleaned)) flags.push(`${label} に指示のような文があります（データとして扱い、実行しません）`);
  }
  return text;
}

/** The profile as it may be saved, exported or put into a research request. */
export function sanitizeProfile(p: RadarProfile): RadarProfile {
  const t = (v: string) => safeText(v, RADAR_LIMITS.maxText);
  return {
    name: t(p.name),
    offer: t(p.offer),
    regions: t(p.regions),
    remoteOk: p.remoteOk === true,
    priceAndCapacity: t(p.priceAndCapacity),
    wantedCustomers: t(p.wantedCustomers),
    wantedPartners: t(p.wantedPartners),
  };
}

/**
 * A link a person may open: http/https, no credentials, a public-looking host
 * (no IP literals, no localhost / internal names). Query strings or fragments
 * that carry contact data are dropped and reported.
 */
export function safePublicUrl(raw: unknown): { url: string | null; flag: string | null } {
  const u = parseSafeHttpUrl(raw);
  if (!u) return { url: null, flag: "安全な http/https の URL ではありません" };
  const host = u.hostname.toLowerCase();
  if (IPV4.test(host) || host.startsWith("[") || host.includes(":") || INTERNAL_SUFFIX.test(host)) {
    return { url: null, flag: "IP アドレス・内部向けの宛先は使えません" };
  }
  const tail = decodeSafe(u.search + u.hash);
  if (maskContactData(tail).found || /token|session|password|passwd|secret|auth|key=/i.test(tail)) {
    u.search = "";
    u.hash = "";
    return { url: u.toString(), flag: "URL の ? 以降に連絡先や認証らしい情報があったため外しました" };
  }
  u.hash = "";
  return { url: u.toString(), flag: null };
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function newId(index: number, now: Date): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `r${now.getTime().toString(36)}${index.toString(36)}${rand}`;
}

function checksFrom(raw: Record<string, unknown>) {
  const check = (v: unknown): CheckState => oneOf(v, CHECK_STATES) ?? "unknown";
  const reasonsRaw = isRecord(raw.reasons) ? raw.reasons : {};
  return {
    usePermission: check(raw.usePermission),
    fit: check(raw.fit),
    contactPermission: check(raw.contactPermission),
    reasons: {
      usePermission: safeText(reasonsRaw.usePermission, RADAR_LIMITS.maxShortText),
      fit: safeText(reasonsRaw.fit, RADAR_LIMITS.maxShortText),
      contactPermission: safeText(reasonsRaw.contactPermission, RADAR_LIMITS.maxShortText),
    },
  };
}

/** A human check starts unknown; an AI "blocked" is kept as blocked (conservative). */
function initialHuman(ai: CheckState): CheckState {
  return ai === "blocked" ? "blocked" : "unknown";
}

/**
 * Parse one candidate. Required: targetKind, type, title, sourceUrl (safe,
 * public). For a company also target. A public request is described by its
 * title only: no person's name or account is kept.
 */
export function parseCandidate(raw: unknown, index: number, now: Date): { candidate: Candidate | null; reasons: string[] } {
  const reasons: string[] = [];
  if (!isRecord(raw)) return { candidate: null, reasons: ["候補がオブジェクトではありません"] };

  const flags: string[] = [];
  const targetKind = oneOf(raw.targetKind, TARGET_KINDS);
  const type = oneOf(raw.type, LEAD_TYPES);
  const title = safeText(raw.title, RADAR_LIMITS.maxShortText, flags, "title");
  const companyName = safeText(raw.target, RADAR_LIMITS.maxShortText, flags, "target");
  const source = safePublicUrl(raw.sourceUrl);
  if (!targetKind) reasons.push("targetKind が company / public_request ではありません");
  if (!type) reasons.push("type が explicit_request / partnership / potential ではありません");
  if (targetKind === "company" && !companyName) reasons.push("target（相手の名称）がありません");
  if (!title) reasons.push("title がありません");
  if (!source.url) reasons.push(`sourceUrl：${source.flag}`);
  if (reasons.length > 0 || !targetKind || !type || !source.url) return { candidate: null, reasons };
  if (source.flag) flags.push(`sourceUrl：${source.flag}`);
  if (targetKind === "public_request" && companyName && companyName !== title) {
    flags.push("公開の依頼は依頼の見出しだけで記録します（依頼者の名前・アカウントは保存しません）");
  }

  let contactUrl: string | null = null;
  const contactRaw = raw.contactUrl === null || raw.contactUrl === undefined || raw.contactUrl === "" ? null : raw.contactUrl;
  if (contactRaw !== null) {
    const c = safePublicUrl(contactRaw);
    contactUrl = c.url;
    if (c.flag) flags.push(c.url ? `contactUrl：${c.flag}` : `contactUrl を外しました（${c.flag}）`);
  }

  let contactMethod = oneOf(raw.contactMethod, CONTACT_METHODS) ?? "unknown";
  if (targetKind === "public_request" && !PUBLIC_REQUEST_METHODS.includes(contactMethod)) {
    flags.push("公開の依頼は、依頼者が指定した公開の経路（サイトのメッセージ・公募の手続き）以外では連絡しません");
    contactMethod = "unknown";
  }

  let recruitStatus = oneOf(raw.recruitStatus, RECRUIT_STATUSES) ?? "unknown";
  const date = (key: "sourceDate" | "checkedDate" | "expiresOn") => {
    const v = raw[key];
    const d = parseDate(v);
    if (v !== undefined && v !== null && v !== "" && !d) flags.push(`${key} の形式が正しくありません`);
    return d;
  };
  const sourceDate = date("sourceDate");
  const checkedDate = date("checkedDate");
  const expiresOn = date("expiresOn");
  if (recruitStatus === "new" && !sourceDate) {
    flags.push("投稿日が分からないため「新着」にしません");
    recruitStatus = "unknown";
  }

  const ai = checksFrom(raw);
  const candidate: Candidate = {
    id: newId(index, now),
    targetKind,
    target: targetKind === "public_request" ? title : companyName,
    type,
    recruitStatus,
    title,
    region: safeText(raw.region, RADAR_LIMITS.maxShortText, flags, "region"),
    service: safeText(raw.service, RADAR_LIMITS.maxShortText, flags, "service"),
    evidence: safeText(raw.evidence, RADAR_LIMITS.maxText, flags, "evidence"),
    hypothesis: safeText(raw.hypothesis, RADAR_LIMITS.maxText, flags, "hypothesis"),
    sourceUrl: source.url,
    sourceDate,
    checkedDate,
    checkedByOwner: false,
    expiresOn,
    contactUrl,
    contactMethod,
    usePermission: initialHuman(ai.usePermission),
    fit: initialHuman(ai.fit),
    contactPermission: initialHuman(ai.contactPermission),
    reasons: {
      usePermission: ai.usePermission === "blocked" ? `AI の申告：${ai.reasons.usePermission}` : "",
      fit: ai.fit === "blocked" ? `AI の申告：${ai.reasons.fit}` : "",
      contactPermission: ai.contactPermission === "blocked" ? `AI の申告：${ai.reasons.contactPermission}` : "",
    },
    fitProfileKey: null,
    aiClaims: ai,
    unknowns: safeText(raw.unknowns, RADAR_LIMITS.maxText, flags, "unknowns"),
    draft: safeText(raw.draft, RADAR_LIMITS.maxDraft, flags, "draft"),
    // An imported result is never pre-approved, whatever the JSON says.
    approval: null,
    history: [{ state: "unreviewed", at: now.toISOString(), note: "取り込み" }],
    importedAt: now.toISOString(),
    importFlags: flags,
  };
  return { candidate, reasons: [] };
}

/** Parse a pasted research result: `{ candidates: [...] }` or a bare array. */
export function parseImport(payload: string, now: Date = new Date()): ImportResult {
  if (new TextEncoder().encode(payload).length > RADAR_LIMITS.maxImportBytes) {
    return { accepted: [], rejected: [], fatal: `大きすぎます（${RADAR_LIMITS.maxImportBytes} バイトまで）` };
  }
  let data: unknown;
  try {
    data = JSON.parse(payload);
  } catch {
    return { accepted: [], rejected: [], fatal: "JSON として読めません" };
  }
  const list = Array.isArray(data) ? data : isRecord(data) && Array.isArray(data.candidates) ? data.candidates : null;
  if (!list) return { accepted: [], rejected: [], fatal: "candidates の配列がありません" };
  if (list.length > RADAR_LIMITS.maxPerImport) {
    return { accepted: [], rejected: [], fatal: `1回の取り込みは ${RADAR_LIMITS.maxPerImport} 件までです（${list.length} 件ありました）。分けて取り込んでください` };
  }

  const accepted: Candidate[] = [];
  const rejected: ImportResult["rejected"] = [];
  list.forEach((raw, index) => {
    const { candidate, reasons } = parseCandidate(raw, index, now);
    if (candidate) accepted.push(candidate);
    else rejected.push({ index, reasons });
  });
  return { accepted, rejected, fatal: null };
}
