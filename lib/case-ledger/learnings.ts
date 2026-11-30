/**
 * Case ledger §7 (docs/design/case-ledger-spec.md): the anonymised learnings that may leave the private store
 * (a public Issue, a design doc). Only `public_summary` of a `publishable` improvement note, and only when it carries
 * no identifying detail. The check is a guard, not a proof: the owner still reads the text before it is posted.
 */
import type { CaseRecord, ImprovementNote } from "./schema";

export type LeakFinding = { code: string; detail: string };

const PATTERNS: Array<[string, RegExp]> = [
  ["URL", /https?:\/\/|www\.|\.(jp|com|net|org|co)\b/i],
  ["EMAIL", /[^\s@]+@[^\s@]+\.[^\s@]+/],
  ["PHONE", /(\+81|0)\d{1,4}[-\s(]?\d{1,4}[-\s)]?\d{3,4}/],
  ["YEN_AMOUNT", /(\d[\d,]*\s*円|[¥]\s*\d|\d+\s*万円)/],
  ["INSTAGRAM_HANDLE", /@[A-Za-z0-9._]{2,30}/],
  ["REAL_CASE_ID", /\bCASE-(POOL-)?\d{6}(-\d{3})?\b/],
  ["POSTAL_OR_ADDRESS", /〒|\d{3}-\d{4}|[都道府県].{0,6}[市区町村]/],
];

/** NFKC (full-width → half-width), lower case, no spaces: "Ｂａｋｅｒｙ 山田" and "bakery山田" match. */
export function normalizeForMatch(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/[\s　]+/g, "");
}

/**
 * The full title and each explicit private term, normalised (2+ characters). Parts of the title are NOT matched on
 * their own: a title such as 「こむぎ堂 ホームページ制作 (架空)」 would otherwise forbid ordinary words like ホームページ.
 * Whatever identifies the case (the shop's name alone, a person, the area) goes in private_terms.
 */
function identifyingTerms(record: Pick<CaseRecord, "title" | "private_terms">): string[] {
  return [...new Set([record.title, ...record.private_terms].map(normalizeForMatch).filter((t) => t.length >= 2))];
}

export function leaksIn(text: string, record: Pick<CaseRecord, "title" | "private_terms">): LeakFinding[] {
  const out: LeakFinding[] = [];
  const nfkc = text.normalize("NFKC");
  for (const [code, re] of PATTERNS) if (re.test(nfkc)) out.push({ code, detail: code });
  const hay = normalizeForMatch(text);
  if (identifyingTerms(record).some((t) => hay.includes(t))) out.push({ code: "PRIVATE_TERM", detail: "the full title or a private term appears" });
  return out;
}

export type PublicLearning = { pseudonym: string; trade: string; area: string; recorded_on: string; summary: string };

/** The publishable learnings of one case. Throws LEARNING_NOT_ANONYMOUS rather than export a leaking summary. */
export function publicLearnings(record: CaseRecord): PublicLearning[] {
  const out: PublicLearning[] = [];
  for (const n of record.improvement_notes as ImprovementNote[]) {
    if (!n.publishable || !n.public_summary) continue;
    const leaks = leaksIn(n.public_summary, record);
    if (leaks.length > 0) throw new Error(`LEARNING_NOT_ANONYMOUS ${n.id} ${leaks.map((l) => l.code).join(",")}`);
    out.push({ pseudonym: record.pseudonym, trade: record.trade, area: n.area, recorded_on: n.recorded_on.slice(0, 7), summary: n.public_summary });
  }
  return out;
}
