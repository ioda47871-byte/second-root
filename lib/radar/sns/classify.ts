import { SNS_ALLOWED_HOSTS, SNS_LIMITS, type AuthorKind, type DemandKind, type ExcludeReason, type SnsAssessment, type SnsPlatform, type SnsPost, type SnsProfile } from "./model";

// Rule-based demand assessment. Runs on the server per request; nothing is
// stored and no post text is sent to an external AI service.

const LAUNCH = /(グランドオープン|オープンしました|オープンします|OPEN|開業|開店|移転(しました|します|オープン)?|リニューアルオープン|新サービス|新メニュー|はじめました|始めました)/;
const BUSINESS = /(株式会社|合同会社|有限会社|当店|弊社|当社|営業時間|定休日|ご予約|予約受付|店舗|サロン|カフェ|工房|事務所|クリニック|教室|オーナー)/;
// Multi-character phrases only: single kanji such as 夫 also occur inside
// ordinary words (大丈夫) and would mislabel businesses as individuals.
const INDIVIDUAL = /(私の|僕の|うちの車|個人的に|趣味で|自分の車|愛車|うちの子|息子が|娘が|主人が|旦那が|嫁が)/;

/** Strips control/format characters and caps length, for display only. */
export function cleanText(input: unknown): string {
  if (typeof input !== "string") return "";
  return input.replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === "\n" ? "\n" : " ")).slice(0, SNS_LIMITS.textMax);
}

/** Accepts only https permalinks on the platform's own hosts. */
export function safePermalink(platform: SnsPlatform, input: unknown): string | null {
  if (typeof input !== "string" || input.length > 300) return null;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (!SNS_ALLOWED_HOSTS[platform].includes(url.hostname.toLowerCase())) return null;
  url.search = "";
  url.hash = "";
  return url.toString();
}

function firstMatch(patterns: readonly RegExp[], text: string): string | null {
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return m[0];
  }
  return null;
}

function authorKind(text: string, name: string | null): AuthorKind {
  const hay = `${name ?? ""}\n${text}`;
  const biz = BUSINESS.test(hay);
  const ind = INDIVIDUAL.test(text);
  if (biz && !ind) return "business";
  if (ind && !biz) return "individual";
  return "unknown";
}

export function assessPost(post: SnsPost, profile: SnsProfile): SnsAssessment {
  const text = post.text;
  const facts: string[] = [];
  const inferences: string[] = [];

  // Partner recruitment is checked first: its wording ("…制作…パートナーを募集")
  // would otherwise also match the broader request patterns.
  const partner = firstMatch(profile.partnerPatterns, text);
  const explicit = partner ? null : firstMatch(profile.explicitPatterns, text);
  const launch = explicit || partner ? null : (text.match(LAUNCH)?.[0] ?? null);
  let demand: DemandKind = "none";
  if (partner) {
    demand = "partner_recruit";
    facts.push(`投稿に募集の記載：「${partner}」`);
  } else if (explicit) {
    demand = "explicit_request";
    facts.push(`投稿に依頼・相談の記載：「${explicit}」`);
  } else if (launch) {
    demand = "launch_signal";
    facts.push(`投稿に開業・移転・新サービスの記載：「${launch}」`);
    inferences.push("Web制作・更新の需要があるかは推定（投稿は依頼ではない）");
  }

  const author = authorKind(text, post.authorName);
  if (author === "business") inferences.push("事業者の投稿と推定（店舗・会社を示す語がある）");
  if (author === "unknown") inferences.push("事業者か個人か判別できない");

  const region = profile.regionTerms.find((t) => text.includes(t) || (post.authorName ?? "").includes(t)) ?? null;
  if (region) facts.push(`地域の記載：「${region}」`);

  let excluded: ExcludeReason | null = null;
  if (safePermalink(post.platform, post.permalink) === null) excluded = "unsafe_url";
  else if (firstMatch(profile.competitorPatterns, text)) excluded = "competitor";
  else if (demand === "none") excluded = "not_demand";
  else if (author === "individual") excluded = "individual";
  else if (!region) excluded = "region";

  const score = Math.min(
    100,
    (demand === "explicit_request" ? 60 : demand === "partner_recruit" ? 50 : demand === "launch_signal" ? 30 : 0) +
      (author === "business" ? 20 : 0) +
      (region ? 20 : 0),
  );
  // A candidate needs a demand, a business author (unknown is held back), a
  // matching region and no exclusion. Individuals are never candidates.
  const candidate = excluded === null && author === "business";
  return { demand, author, regionMatch: region !== null, score: excluded ? 0 : score, facts, inferences, excluded, candidate };
}
