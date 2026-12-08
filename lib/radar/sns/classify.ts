import { SNS_ALLOWED_HOSTS, SNS_LIMITS, type AuthorKind, type DemandKind, type ExcludeReason, type SnsAssessment, type SnsPlatform, type SnsPost, type SnsProfile } from "./model";

// Rule-based demand assessment. Runs on the server per request; nothing is
// stored and no post text is sent to an external AI service. A candidate is
// only "to be checked": the admin must open the original post and confirm it
// is a business's own explicit request or official recruitment before any
// approach or draft is shown.

const LAUNCH = /(グランドオープン|オープンしました|オープンします|OPEN|開業|開店|移転(しました|します|オープン)?|リニューアルオープン|新サービス|新メニュー|はじめました|始めました)/;
const BUSINESS = /(株式会社|合同会社|有限会社|当店|弊社|当社|営業時間|定休日|ご予約|予約受付|店舗|サロン|カフェ|工房|事務所|クリニック|教室|オーナー|整体院|治療院|美容室|美容院|医院)/;
// Multi-character phrases only: single kanji such as 夫 also occur inside
// ordinary words (大丈夫) and would mislabel businesses as individuals.
const INDIVIDUAL = /(私の|僕の|うちの車|個人的に|趣味で|自分の車|愛車|うちの子|息子が|娘が|主人が|旦那が|嫁が)/;
const THIRD_PARTY = /(そうです|らしい|らしく|みたいです|知り合い|友人|友達|さんが探して|さんのお店|紹介します|教えてもらった)/;
const CLOSED_OR_NEGATIVE = /(募集(は)?終了|締め切りました|締切りました|決まりました|見つかりました|募集していません|探していません|不要です|間に合っています|営業(は)?お断り|営業(は)?ご遠慮|DM営業|セールスお断り)/;
const JOB_AD = /(求人|採用情報|アルバイト|パート募集|正社員|スタッフ募集|時給|月給)/;
const QUOTED = /(^RT @|^RT:|^>|引用リポスト|転載)/;
const OTHER_REGIONS = ["北海道", "青森", "岩手", "宮城", "秋田", "山形", "福島", "茨城", "栃木", "群馬", "埼玉", "千葉", "東京", "神奈川", "横浜", "新潟", "富山", "石川", "福井", "山梨", "長野", "静岡", "浜松", "三重", "滋賀", "京都", "大阪", "兵庫", "神戸", "奈良", "和歌山", "鳥取", "島根", "岡山", "広島", "山口", "徳島", "香川", "愛媛", "高知", "福岡", "佐賀", "長崎", "熊本", "大分", "宮崎", "鹿児島", "沖縄"] as const;

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const PHONE = /(\+81[-\s]?)?0\d{1,4}[-\s(]?\d{1,4}[-\s)]?\d{3,4}/g;

/** Display text: control/format characters removed, emails and phone numbers masked, length capped (marked). */
export function cleanText(input: unknown): string {
  if (typeof input !== "string") return "";
  const text = input
    .replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === "\n" ? "\n" : " "))
    .replace(EMAIL, "［メール］")
    .replace(PHONE, "［電話番号］");
  return text.length > SNS_LIMITS.textMax ? `${text.slice(0, SNS_LIMITS.textMax)}…（以下省略）` : text;
}

/** ISO date-time or null. */
export function cleanDate(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 40) return null;
  const t = Date.parse(input);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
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
  if (author === "business") inferences.push("事業者の投稿と推定（店舗・会社を示す語がある）。事業者かどうかは原典で確認が必要");
  if (author === "unknown") inferences.push("事業者か個人か判別できない");

  const region = profile.regionTerms.find((t) => text.includes(t) || (post.authorName ?? "").includes(t)) ?? null;
  const other = OTHER_REGIONS.find((t) => text.includes(t)) ?? null;
  if (region) facts.push(`地域の記載：「${region}」`);
  if (other) facts.push(`対象外の地域の記載：「${other}」`);

  let excluded: ExcludeReason | null = null;
  if (safePermalink(post.platform, post.permalink) === null) excluded = "unsafe_url";
  else if (QUOTED.test(text)) excluded = "quoted";
  else if (CLOSED_OR_NEGATIVE.test(text)) excluded = "closed_or_negative";
  else if (firstMatch(profile.competitorPatterns, text)) excluded = "competitor";
  else if (JOB_AD.test(text)) excluded = "job_ad";
  else if (demand === "none") excluded = "not_demand";
  else if (THIRD_PARTY.test(text)) excluded = "third_party";
  else if (author === "individual") excluded = "individual";
  else if (author === "unknown") excluded = "unknown_author";
  else if (!region || other) excluded = "region";
  else if (demand === "launch_signal") excluded = "potential_only";

  const score =
    excluded === null
      ? Math.min(100, (demand === "explicit_request" ? 60 : 50) + 20 + 20)
      : 0;
  return { demand, author, regionMatch: region !== null && other === null, score, facts, inferences, excluded, candidate: excluded === null };
}
