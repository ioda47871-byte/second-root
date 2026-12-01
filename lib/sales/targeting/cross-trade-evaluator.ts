// Server or test only (node:crypto). Do not import from client components.
import { createHash } from "node:crypto";
import { decideChannel, type ChannelDecision } from "../channel";
import { checkTarget } from "../eligibility";
import { checkInsight } from "../insights";

// Cross-trade candidate evaluation (Issue #422 SR-SALES-001 / 008 / 009;
// design: docs/design/sales-targeting-cross-trade.md).
//
// ADVISORY ONLY. Pure functions, no I/O, no database, not wired into ingest,
// prepare, persist, the admin screen or any prompt. The production rules
// (lib/sales/eligibility.ts, lib/sales/channel.ts, the sales_prospects check
// constraints) stay the only authority on who may be contacted; this module
// only *reports* whether the current production ingest would accept a
// candidate, so the gap between "a good cross-trade candidate" and "what the
// system can take today" is visible.
//
// Strict separation (SR-SALES-008):
//   - Only facts read on a public page (provenance "public_source", with the
//     page URL) are scored.
//   - What an introducer said or what the owner saw in person is kept as
//     unscored context (it belongs in the private ledger, not in scoring).
//   - Hypotheses are never scored. Hypotheses about income, sales, money,
//     motivation, busyness or willingness are refused outright: those cannot
//     be known from public information and must not reach a message.

export const TRADES = ["bakery", "baked_goods", "cafe", "restaurant", "salon", "builder", "automotive", "other"] as const;
export type Trade = (typeof TRADES)[number];

export const ORIGINS = ["discovery", "manual", "referral"] as const;
export type Origin = (typeof ORIGINS)[number];

export const PUBLIC_SOURCE_TYPES = [
  "official_site",
  "official_contact",
  "official_profile",
  "instagram_profile",
  "map_listing",
  "other",
] as const;
export type PublicSourceType = (typeof PUBLIC_SOURCE_TYPES)[number];

export type Provenance =
  | { kind: "public_source"; url: string; sourceType: PublicSourceType; observedAt: string }
  | { kind: "introducer" }
  | { kind: "owner_direct" };

/** Problems of an existing own site that can be observed on the site itself. */
export const SITE_PROBLEMS = [
  "no_https",
  "not_mobile_friendly",
  "stale_information",
  "missing_basic_info",
  "no_inquiry_path",
  "broken_pages",
  "builder_ads_or_placeholder",
  "inconsistent_with_social",
] as const;
export type SiteProblem = (typeof SITE_PROBLEMS)[number];

export const SITE_PROBLEM_LABEL: Record<SiteProblem, string> = {
  no_https: "HTTPS でない",
  not_mobile_friendly: "スマホで読みにくい（viewport なし・横スクロール等）",
  stale_information: "情報が古い（営業時間・お知らせ・価格の更新が止まっている）",
  missing_basic_info: "基本情報（営業時間・定休日・所在地・アクセス）が欠けている",
  no_inquiry_path: "問い合わせの導線が無い・分かりにくい",
  broken_pages: "リンク切れ・エラーの頁がある",
  builder_ads_or_placeholder: "無料ビルダーの広告・仮の文言が残っている",
  inconsistent_with_social: "SNS と内容が食い違う（営業時間・所在地等）",
};

type FactValue = {
  operating_since_year: number;
  fixed_address: boolean;
  regular_hours_published: boolean;
  last_public_activity: string;
  team_size_stated: number;
  owner_operated_stated: boolean;
  single_location: boolean;
  chain_or_franchise: boolean;
  sales_contact_refused: boolean;
  business_closed: boolean;
  website_status: "present" | "not_found" | "unknown";
  website_independent_checks: number;
  site_problem: SiteProblem;
  referral_or_partner_stated: boolean;
  portfolio_on_social_only: boolean;
  first_party_email: boolean;
  instagram_profile: boolean;
};
export type FactKind = keyof FactValue;
export const FACT_KINDS = [
  "operating_since_year",
  "fixed_address",
  "regular_hours_published",
  "last_public_activity",
  "team_size_stated",
  "owner_operated_stated",
  "single_location",
  "chain_or_franchise",
  "sales_contact_refused",
  "business_closed",
  "website_status",
  "website_independent_checks",
  "site_problem",
  "referral_or_partner_stated",
  "portfolio_on_social_only",
  "first_party_email",
  "instagram_profile",
] as const satisfies readonly FactKind[];

export type Fact = { [K in FactKind]: { id: string; kind: K; value: FactValue[K]; provenance: Provenance } }[FactKind];

export const HYPOTHESIS_TOPICS = ["site_improvement", "information_structure", "trust_use", "other"] as const;
export type HypothesisTopic = (typeof HYPOTHESIS_TOPICS)[number];
export type Hypothesis = { id: string; topic: HypothesisTopic; text: string };

export type CandidateInput = {
  key: string;
  trade: Trade;
  origin: Origin;
  facts: Fact[];
  hypotheses?: Hypothesis[];
  /** Only for the production-compatibility report. */
  production?: { address: string; category: string };
  /** The evaluation date (ISO), so results are reproducible. */
  asOf: string;
};

export type Criterion = "established" | "small_team" | "web_gap" | "trust_need";
export const CRITERION_MAX: Record<Criterion, number> = { established: 30, small_team: 20, web_gap: 35, trust_need: 15 };

export type ScoreLine = { criterion: Criterion; points: number; reason: string; factIds: string[] };
export type Exclusion = "chain_or_franchise" | "sales_contact_refused" | "business_closed";
export type HoldReason = "website_unknown" | "website_not_rechecked" | "no_public_business_evidence" | "non_public_exclusion_signal";
export type Verdict = "exclude" | "hold" | "priority" | "consider" | "low";
export type Warning =
  | { code: "INVALID_FACT"; id: string }
  | { code: "UNSCORED_NON_PUBLIC_FACT"; id: string }
  | { code: "FORBIDDEN_INFERENCE"; id: string }
  | { code: "HYPOTHESIS_REFUSED"; id: string; reason: string };

export type ProductionCompatibility = {
  accepted: boolean;
  reasons: string[];
};

export type Evaluation = {
  key: string;
  trade: Trade;
  origin: Origin;
  verdict: Verdict;
  score: number;
  byCriterion: Record<Criterion, number>;
  lines: ScoreLine[];
  exclusions: Exclusion[];
  /** Why the verdict is "hold" (empty otherwise). */
  holdReasons: HoldReason[];
  /** Facts that, once confirmed on a public page, would change the result. */
  toVerify: FactKind[];
  siteProblems: SiteProblem[];
  /** Introducer / owner-seen facts: shown, never scored. */
  unscoredContext: string[];
  /** Hypotheses kept as hypotheses (never scored). */
  hypotheses: Hypothesis[];
  approach: string[];
  production: ProductionCompatibility;
  warnings: Warning[];
};

// Income, sales, money, ability to pay, motivation, busyness, willingness,
// IT skill: never inferred. Keyword matching is best-effort (it cannot catch every wording);
// a person reviews every hypothesis before it is used anywhere.
const FORBIDDEN_INFERENCE =
  // Narrowed where an ordinary word shares the stem: 稼働, 面倒見, affordable, 苦手な方 (a menu for beginners),
  // お忙しい方 (an invitation), カードで払える / 予算あり (facts about payment), パソコン教室 / 使えるようになる.
  /(収入|年収|所得|売上|売り上げ|利益|儲|稼(?!働)|お金|赤字|黒字|資金|経営難|経営状況|資産|借金|客が少な|意欲|やる気|熱意|モチベーション|関心が?な|興味が?な|(?<!お)忙し|多忙|暇|余裕が?な|手が回らな|時間がな|面倒(?!見)|苦手(?!な方)|疎い|不慣れ|ITに弱|支払い?能力|(費用|代金|料金|お金)を?払え(る|な|そう)|払える(余裕|だけ)|払えなさ|予算が(な|少|乏|足り)|予算(が|は)?(なさ|少な|乏し)|予算(が|は)?あ(り|る)そう|リテラシー|デジタルに弱|パソコンが?(苦手|使えな|不得意)|income|afford(?!able)|ability to pay|literacy|tech-savvy|revenue|profit|money|\bsales\b|\bearn|motivat|not interested|bad at|lazy|busy)/i;

/**
 * The refused-topic check on its own (income, sales, profit, money, motivation, busyness, skill), so other private
 * records (lib/sales-research) refuse the same inferences. Best-effort keyword matching after NFKC; a person still
 * reads every text.
 */
export function isForbiddenInference(text: string): boolean {
  return FORBIDDEN_INFERENCE.test(text.normalize("NFKC"));
}

const ESTABLISHED_YEARS_STRONG = 3;
const RECENT_ACTIVITY_DAYS = 60;
const SMALL_TEAM_MAX = 5;
const PRIORITY_AT = 60;
const CONSIDER_AT = 35;

function isValidFact(f: Fact): boolean {
  if (!f || typeof f.id !== "string" || f.id.length === 0 || !(FACT_KINDS as readonly string[]).includes(f.kind)) return false;
  const p = f.provenance;
  if (!p || !["public_source", "introducer", "owner_direct"].includes(p.kind)) return false;
  if (p.kind === "public_source") {
    if (!/^https?:\/\/[^\s/?#]+/.test(p.url) || !(PUBLIC_SOURCE_TYPES as readonly string[]).includes(p.sourceType)) return false;
    if (Number.isNaN(Date.parse(p.observedAt))) return false;
  }
  const v = f.value as unknown;
  switch (f.kind) {
    case "operating_since_year":
      return Number.isInteger(v) && (v as number) >= 1800 && (v as number) <= 2100;
    case "team_size_stated":
    case "website_independent_checks":
      return Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10_000;
    case "last_public_activity":
      return typeof v === "string" && !Number.isNaN(Date.parse(v));
    case "website_status":
      return v === "present" || v === "not_found" || v === "unknown";
    case "site_problem":
      return (SITE_PROBLEMS as readonly string[]).includes(v as string);
    default:
      return typeof v === "boolean";
  }
}

function describe(f: Fact): string {
  return `${f.kind}=${String(f.value)}`;
}

/**
 * Evaluates one candidate. Deterministic: the same input (including asOf)
 * always gives the same result. Never throws on bad facts or hypotheses: they
 * are dropped with a warning.
 */
export function evaluateCandidate(input: CandidateInput): Evaluation {
  const warnings: Warning[] = [];
  const unscoredContext: string[] = [];
  const pub: Fact[] = [];
  const nonPub: Fact[] = [];
  for (const f of input.facts) {
    if (!isValidFact(f)) {
      warnings.push({ code: "INVALID_FACT", id: typeof f?.id === "string" ? f.id : "?" });
      continue;
    }
    if (f.provenance.kind === "public_source") pub.push(f);
    else {
      nonPub.push(f);
      warnings.push({ code: "UNSCORED_NON_PUBLIC_FACT", id: f.id });
      unscoredContext.push(`${f.provenance.kind === "introducer" ? "紹介者の話" : "オーナーの直接確認"}: ${describe(f)}`);
    }
  }

  const all = <K extends FactKind>(kind: K) => pub.filter((f): f is Extract<Fact, { kind: K }> => f.kind === kind);
  const first = <K extends FactKind>(kind: K) => all(kind)[0];
  const isTrue = (kind: FactKind) => pub.find((f) => f.kind === kind && f.value === true);

  const lines: ScoreLine[] = [];
  const add = (criterion: Criterion, points: number, reason: string, facts: Fact[]) => {
    if (points > 0) lines.push({ criterion, points, reason, factIds: facts.map((f) => f.id) });
  };
  const toVerify = new Set<FactKind>();
  const asOf = Date.parse(input.asOf);

  // Exclusions (a public statement is enough; nothing is excluded on a guess).
  const exclusions: Exclusion[] = [];
  for (const kind of ["chain_or_franchise", "sales_contact_refused", "business_closed"] as const) {
    if (isTrue(kind)) exclusions.push(kind);
  }

  // A. The business itself is running (SR-SALES-008 「本業が成立」, observed only).
  const since = first("operating_since_year");
  if (since && !Number.isNaN(asOf)) {
    // Calendar-year difference (a stated opening year has no month): a shop
    // that opened in December 2023 counts as 3 years on 2026-01-01.
    const years = new Date(asOf).getUTCFullYear() - since.value;
    if (years >= ESTABLISHED_YEARS_STRONG) add("established", 15, `公開情報で営業${years}年以上`, [since]);
    else if (years >= 1) add("established", 8, `公開情報で営業${years}年`, [since]);
  } else toVerify.add("operating_since_year");
  const addr = isTrue("fixed_address");
  if (addr) add("established", 5, "所在地が公開されている", [addr]);
  else toVerify.add("fixed_address");
  const hours = isTrue("regular_hours_published");
  if (hours) add("established", 5, "営業時間・定休日が公開されている", [hours]);
  const activity = first("last_public_activity");
  if (activity && !Number.isNaN(asOf)) {
    const days = Math.floor((asOf - Date.parse(activity.value)) / 86_400_000);
    if (days >= 0 && days <= RECENT_ACTIVITY_DAYS) add("established", 5, `直近${RECENT_ACTIVITY_DAYS}日以内に公開の発信がある`, [activity]);
  } else toVerify.add("last_public_activity");

  // B. Small team (stated, never guessed from photos or reviews).
  const team = first("team_size_stated");
  const ownerOp = isTrue("owner_operated_stated");
  if (team && team.value >= 1 && team.value <= SMALL_TEAM_MAX) add("small_team", 12, `公開情報で${team.value}名体制`, [team]);
  else if (ownerOp) add("small_team", 12, "店主・個人で運営と公開されている", [ownerOp]);
  else if (!team) toVerify.add("team_size_stated");
  const single = isTrue("single_location");
  if (single) add("small_team", 8, "1店舗のみ（支店なし）", [single]);

  // C. Web gap: no own site, or an own site with observed problems.
  const status = first("website_status");
  const checks = first("website_independent_checks");
  const problems = [...new Set(all("site_problem").map((f) => f.value))];
  if (!status || status.value === "unknown") toVerify.add("website_status");
  else if (status.value === "not_found") {
    if (checks && checks.value >= 2) add("web_gap", 30, `独立した検索${checks.value}回で公式サイトが見つからない`, [status, checks]);
    else toVerify.add("website_independent_checks");
  } else {
    const problemFacts = all("site_problem");
    const pts = Math.min(30, problems.length * 8);
    if (pts > 0) add("web_gap", pts, `既存サイトの課題: ${problems.map((p) => SITE_PROBLEM_LABEL[p]).join("／")}`, problemFacts);
  }
  if (status?.value === "present" && problems.length >= 2) {
    // A weak site that the shop already pays for is a concrete, showable gap.
    add("web_gap", 5, "既存サイトに複数の課題（比較資料にできる）", all("site_problem"));
  }

  // D. Trust / referral use (SR-SALES-009), only from what the shop publishes.
  const referral = isTrue("referral_or_partner_stated");
  if (referral) add("trust_need", 8, "紹介・取引先との関係を公開している（説明・実績提示の頁が役立つ可能性）", [referral]);
  const portfolio = isTrue("portfolio_on_social_only");
  if (portfolio) add("trust_need", 7, "実績・作品が SNS に散在し、まとまった置き場が無い", [portfolio]);

  const byCriterion = { established: 0, small_team: 0, web_gap: 0, trust_need: 0 } as Record<Criterion, number>;
  for (const l of lines) byCriterion[l.criterion] += l.points;
  for (const c of Object.keys(byCriterion) as Criterion[]) byCriterion[c] = Math.min(byCriterion[c], CRITERION_MAX[c]);
  const score = Object.values(byCriterion).reduce((a, b) => a + b, 0);

  // Hypotheses: kept apart, never scored; income / motivation refused.
  const hypotheses: Hypothesis[] = [];
  for (const h of input.hypotheses ?? []) {
    if (!h || typeof h.id !== "string" || typeof h.text !== "string" || !(HYPOTHESIS_TOPICS as readonly string[]).includes(h.topic)) {
      warnings.push({ code: "HYPOTHESIS_REFUSED", id: typeof h?.id === "string" ? h.id : "?", reason: "invalid" });
      continue;
    }
    if (isForbiddenInference(h.text)) {
      warnings.push({ code: "FORBIDDEN_INFERENCE", id: h.id });
      continue;
    }
    const checked = checkInsight(h.text);
    if (!checked.ok || checked.body === null) {
      warnings.push({ code: "HYPOTHESIS_REFUSED", id: h.id, reason: checked.ok ? "empty" : checked.reason });
      continue;
    }
    hypotheses.push({ ...h, text: checked.body });
  }

  // Verdict.
  const holdReasons: HoldReason[] = [];
  if (!status || status.value === "unknown") holdReasons.push("website_unknown");
  else if (status.value === "not_found" && (!checks || checks.value < 2)) holdReasons.push("website_not_rechecked");
  if (byCriterion.established === 0) holdReasons.push("no_public_business_evidence");
  // An exclusion heard from an introducer or seen by the owner is never
  // scored, but contact waits until it is checked.
  if (nonPub.some((f) => (f.kind === "sales_contact_refused" || f.kind === "business_closed") && f.value === true)) {
    holdReasons.push("non_public_exclusion_signal");
  }
  let verdict: Verdict;
  if (exclusions.length > 0) verdict = "exclude";
  else if (holdReasons.length > 0) verdict = "hold";
  else if (score >= PRIORITY_AT) verdict = "priority";
  else if (score >= CONSIDER_AT) verdict = "consider";
  else verdict = "low";

  return {
    key: input.key,
    trade: input.trade,
    origin: input.origin,
    verdict,
    score,
    byCriterion,
    lines,
    exclusions,
    holdReasons: exclusions.length > 0 ? [] : holdReasons,
    toVerify: FACT_KINDS.filter((k) => toVerify.has(k)),
    siteProblems: SITE_PROBLEMS.filter((p) => problems.includes(p)),
    unscoredContext,
    hypotheses,
    approach: approachFor(input.origin, status?.value ?? "unknown", problems.length),
    production: productionCompatibility(input, pub),
    warnings,
  };
}

/** SR-SALES-001: one demo at most, always next to real reference sites of the same trade. */
function approachFor(origin: Origin, website: "present" | "not_found" | "unknown", problemCount: number): string[] {
  const out = ["デモは1案まで。同業の実在の優良サイト2〜3件を比較材料として並べる（文章・画像・コード・固有の表現は複製しない）"];
  if (website === "present" && problemCount > 0) out.push("既存サイトの課題（公開頁で確認したもの）を一覧にして、改善後の情報構造と並べる");
  if (website === "not_found") out.push("同業サイトの頁構成・問い合わせ導線を比べ、この店に合う情報構造を先に示す");
  if (origin === "referral") out.push("紹介経路: 紹介者を通じて連絡する。コールド DM・メールの規則とは別に扱う（紹介者の話は採点しない）");
  if (origin === "manual") out.push("手動で見つけた候補: 公開情報で事実を確かめてから同じ評価にかける");
  return out;
}

// Fictional placeholders, used only to ask the real channel rule a question;
// they never leave this function.
const PLACEHOLDER = {
  email: "contact@candidate.example.com",
  emailSource: "https://candidate.example.com/contact",
  instagram: "https://www.instagram.com/candidate_placeholder/",
};

function productionCompatibility(input: CandidateInput, pub: Fact[]): ProductionCompatibility {
  const reasons: string[] = [];
  if (input.origin !== "discovery") reasons.push("no_manual_entry_path");
  if (!input.production) reasons.push("no_address_or_category_given");
  else {
    const t = checkTarget(input.production);
    if (!t.ok) reasons.push(t.reason);
  }
  const statusFact = pub.find((f) => f.kind === "website_status");
  const checksFact = pub.find((f) => f.kind === "website_independent_checks");
  const hasEmail = pub.some((f) => f.kind === "first_party_email" && f.value === true);
  const hasIg = pub.some((f) => f.kind === "instagram_profile" && f.value === true);
  const decision: ChannelDecision = decideChannel({
    websiteStatus: (statusFact?.value as "present" | "not_found" | "unknown" | undefined) ?? "unknown",
    websiteChecks: (checksFact?.value as number | undefined) ?? 0,
    instagramUrl: hasIg ? PLACEHOLDER.instagram : null,
    publicEmail: hasEmail ? PLACEHOLDER.email : null,
    emailSourceUrl: hasEmail ? PLACEHOLDER.emailSource : null,
    emailSourceType: hasEmail ? "official_contact" : null,
  });
  if (!decision.ok) reasons.push(decision.reason);
  return { accepted: reasons.length === 0, reasons };
}

/**
 * Demo vs no-demo comparison arm (design doc §6). Decided from the candidate
 * key and a per-study salt only — never from the score — and fixed when the
 * candidate is registered, so the arm cannot be chosen after seeing the shop.
 * SHA-256 over "salt:key"; the top bit of the first byte picks the arm, so a
 * new salt re-draws every arm independently and anagram keys do not share one.
 */
export function assignComparisonArm(key: string, salt: string): "with_demo" | "without_demo" {
  const digest = createHash("sha256").update(`${salt}:${key}`, "utf8").digest();
  return (digest[0] & 0x80) === 0 ? "with_demo" : "without_demo";
}
