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
} from "./model";

// Import of a research result (JSON pasted by the owner from the AI/browser
// session that did the one-off research). Everything in it is untrusted data:
// it is never executed, never fetched, and text that looks like instructions
// or personal contact data is flagged so the candidate is held for review.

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

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function cleanText(v: unknown, max: number): string {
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

function newId(index: number, now: Date): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `r${now.getTime().toString(36)}${index.toString(36)}${rand}`;
}

/**
 * Parse one candidate. Required: target, sourceUrl (safe http/https), type,
 * targetKind, title. Everything unclear becomes "unknown", never "verified".
 */
export function parseCandidate(raw: unknown, index: number, now: Date): { candidate: Candidate | null; reasons: string[] } {
  const reasons: string[] = [];
  if (!isRecord(raw)) return { candidate: null, reasons: ["候補がオブジェクトではありません"] };

  const targetKind = oneOf(raw.targetKind, TARGET_KINDS);
  const type = oneOf(raw.type, LEAD_TYPES);
  const target = cleanText(raw.target, RADAR_LIMITS.maxShortText);
  const title = cleanText(raw.title, RADAR_LIMITS.maxShortText);
  const source = parseSafeHttpUrl(raw.sourceUrl);
  if (!targetKind) reasons.push("targetKind が company / public_request ではありません");
  if (!type) reasons.push("type が explicit_request / partnership / potential ではありません");
  if (!target) reasons.push("target（相手の名称）がありません");
  if (!title) reasons.push("title がありません");
  if (!source) reasons.push("sourceUrl が安全な http/https の URL ではありません");
  if (reasons.length > 0 || !targetKind || !type || !source) return { candidate: null, reasons };

  const flags: string[] = [];
  const contactRaw = raw.contactUrl === null || raw.contactUrl === undefined || raw.contactUrl === "" ? null : raw.contactUrl;
  const contact = contactRaw === null ? null : parseSafeHttpUrl(contactRaw);
  if (contactRaw !== null && !contact) flags.push("contactUrl が安全な URL ではないため外しました");

  let contactMethod = oneOf(raw.contactMethod, CONTACT_METHODS) ?? "unknown";
  if (targetKind === "public_request" && !PUBLIC_REQUEST_METHODS.includes(contactMethod)) {
    flags.push("公開の依頼は、依頼者が指定した公開の経路（サイトのメッセージ・公募の手続き）以外では連絡しません");
    contactMethod = "unknown";
  }

  const check = (v: unknown): CheckState => oneOf(v, CHECK_STATES) ?? "unknown";
  const reasonsRaw = isRecord(raw.reasons) ? raw.reasons : {};

  const text = (key: string, max: number) => {
    const cleaned = cleanText(raw[key], max);
    const { text: masked, found } = maskContactData(cleaned);
    if (found) flags.push(`${key} に連絡先らしい文字列があったため伏せました`);
    if (INJECTION.test(cleaned)) flags.push(`${key} に指示のような文があります（データとして扱い、実行しません）`);
    return masked;
  };

  let recruitStatus = oneOf(raw.recruitStatus, RECRUIT_STATUSES) ?? "unknown";
  const sourceDate = parseDate(raw.sourceDate);
  if (recruitStatus === "new" && !sourceDate) {
    flags.push("投稿日が分からないため「新着」にしません");
    recruitStatus = "unknown";
  }
  if (raw.sourceDate !== undefined && raw.sourceDate !== null && raw.sourceDate !== "" && !sourceDate) flags.push("sourceDate の形式が正しくありません");

  const candidate: Candidate = {
    id: newId(index, now),
    targetKind,
    target: maskContactData(target).text,
    type,
    recruitStatus,
    title: text("title", RADAR_LIMITS.maxShortText),
    region: text("region", RADAR_LIMITS.maxShortText),
    service: text("service", RADAR_LIMITS.maxShortText),
    evidence: text("evidence", RADAR_LIMITS.maxText),
    hypothesis: text("hypothesis", RADAR_LIMITS.maxText),
    sourceUrl: source.toString(),
    sourceDate,
    checkedDate: parseDate(raw.checkedDate),
    expiresOn: parseDate(raw.expiresOn),
    contactUrl: contact ? contact.toString() : null,
    contactMethod,
    usePermission: check(raw.usePermission),
    fit: check(raw.fit),
    contactPermission: check(raw.contactPermission),
    reasons: {
      usePermission: cleanText(reasonsRaw.usePermission, RADAR_LIMITS.maxShortText),
      fit: cleanText(reasonsRaw.fit, RADAR_LIMITS.maxShortText),
      contactPermission: cleanText(reasonsRaw.contactPermission, RADAR_LIMITS.maxShortText),
    },
    unknowns: text("unknowns", RADAR_LIMITS.maxText),
    draft: text("draft", RADAR_LIMITS.maxDraft),
    // An imported result is never pre-approved, whatever the JSON says.
    approval: null,
    history: [{ state: "unreviewed", at: now.toISOString(), note: "取り込み" }],
    importedAt: now.toISOString(),
    importFlags: flags,
  };
  if (target !== candidate.target) flags.push("target に連絡先らしい文字列があったため伏せました");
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
