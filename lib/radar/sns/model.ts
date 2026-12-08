// Business Radar SNS search (Threads first, X second, Instagram auxiliary).
// Initial design (owner decision 2026-12-09): nothing from SNS is persisted.
// Results live only in server memory for one request and in the admin's
// browser tab until it is closed. Only anonymous counts are kept, and only in
// that tab. Real API access stays off unless RADAR_SNS_LIVE=1 and a token are
// set on the server; the default is fictional demo data.

export const SNS_PLATFORMS = ["threads", "x", "instagram"] as const;
export type SnsPlatform = (typeof SNS_PLATFORMS)[number];

export const SNS_PLATFORM_LABELS: Record<SnsPlatform, string> = {
  threads: "Threads",
  x: "X",
  instagram: "Instagram（補助）",
};

/** One post as shown on screen. Never stored. */
export type SnsPost = {
  platform: SnsPlatform;
  id: string;
  permalink: string;
  text: string;
  postedAt: string | null;
  /** Display only: the account's shown name, if the API returned it. */
  authorName: string | null;
  demo: boolean;
};

export const DEMAND_KINDS = ["explicit_request", "partner_recruit", "launch_signal", "none"] as const;
export type DemandKind = (typeof DEMAND_KINDS)[number];

export const DEMAND_LABELS: Record<DemandKind, string> = {
  explicit_request: "明示的な依頼・相談",
  partner_recruit: "協力先の募集",
  launch_signal: "開業・移転・新サービス（推定）",
  none: "需要なし",
};

export const EXCLUDE_REASONS = [
  "individual",
  "unknown_author",
  "third_party",
  "region",
  "not_demand",
  "potential_only",
  "closed_or_negative",
  "job_ad",
  "quoted",
  "competitor",
  "unsafe_url",
] as const;
export type ExcludeReason = (typeof EXCLUDE_REASONS)[number];

export const EXCLUDE_LABELS: Record<ExcludeReason, string> = {
  individual: "個人の投稿（対象外）",
  unknown_author: "事業者か判別できない",
  third_party: "第三者の話・紹介",
  region: "地域が対象外・不明",
  not_demand: "需要が読み取れない",
  potential_only: "潜在需要（初期の範囲外）",
  closed_or_negative: "募集終了・不要・営業お断り",
  job_ad: "求人",
  quoted: "引用・転載",
  competitor: "同業者の宣伝",
  unsafe_url: "リンクが不正",
};

export type AuthorKind = "business" | "individual" | "unknown";

export type SnsAssessment = {
  demand: DemandKind;
  author: AuthorKind;
  regionMatch: boolean;
  score: number;
  /** Facts: what the post itself says (matched phrases). */
  facts: string[];
  /** Inferences: what we estimate from it. Always labelled as such. */
  inferences: string[];
  excluded: ExcludeReason | null;
  candidate: boolean;
};

export type SnsQueryPreset = {
  id: string;
  label: string;
  platforms: readonly SnsPlatform[];
  mode: "keyword" | "tag";
  q: string;
  /** Initial approved live scope: explicit requests and official recruitment only. */
  liveAllowed: boolean;
};

export type SnsProfileId = "second-root" | "bonitoworks";

export type SnsProfile = {
  id: SnsProfileId;
  label: string;
  /** Only Second Root's own sales may use live data; client profiles are demo-only. */
  liveAllowed: boolean;
  regionTerms: readonly string[];
  explicitPatterns: readonly RegExp[];
  partnerPatterns: readonly RegExp[];
  competitorPatterns: readonly RegExp[];
  presets: readonly SnsQueryPreset[];
  firstApproach: Record<Exclude<DemandKind, "none">, string>;
  draft: Record<Exclude<DemandKind, "none">, string>;
};

export const SNS_LIMITS = {
  /** Results per search (X max_results minimum is 10). */
  perRun: 10,
  /** Searches per server instance per day (cost guard for X). */
  dailyRuns: 10,
  textMax: 500,
  timeoutMs: 8000,
} as const;

const AICHI = ["愛知", "名古屋", "一宮", "春日井", "豊田", "岡崎", "稲沢", "江南", "小牧", "尾張", "三河", "長久手", "日進", "豊橋", "北名古屋", "清須"] as const;

export const SNS_PROFILES: Record<SnsProfileId, SnsProfile> = {
  "second-root": {
    id: "second-root",
    label: "Second Root（小規模店舗のWeb制作）",
    liveAllowed: true,
    regionTerms: AICHI,
    explicitPatterns: [
      /(ホームページ|HP|ウェブサイト|Webサイト|サイト).{0,15}(作りたい|作って|つくって|作成|制作|リニューアル|直したい|更新).{0,20}(探して|募集|お願い|できる方|いませんか|紹介|相談|依頼)/,
      /(Web|ウェブ|ホームページ|HP)?(制作会社|制作者|デザイナー|業者).{0,10}(探して|紹介して|募集|いませんか)/,
    ],
    partnerPatterns: [/(協力会社|外注|パートナー|業務委託).{0,8}(募集|探して).{0,30}(Web|ウェブ|ホームページ|コーディング|サイト)/, /(Web|ウェブ|ホームページ|コーディング|サイト).{0,30}(協力会社|外注|パートナー|業務委託).{0,8}(募集|探して)/],
    competitorPatterns: [/(制作|作成)(承ります|します|いたします)/, /ホームページ制作(会社|事務所)です/, /(格安|激安).{0,6}(ホームページ|HP)/],
    presets: [
      { id: "sr-request", label: "ホームページ制作の依頼", platforms: ["threads", "x"], mode: "keyword", q: "ホームページ 作りたい 探しています", liveAllowed: true },
      { id: "sr-renewal", label: "サイトの更新・リニューアル", platforms: ["threads", "x"], mode: "keyword", q: "ホームページ リニューアル 相談", liveAllowed: true },
      { id: "sr-partner", label: "Web制作の協力会社募集", platforms: ["threads", "x"], mode: "keyword", q: "Web制作 協力会社 募集", liveAllowed: true },
      { id: "sr-open", label: "開業・移転の告知（架空データのみ）", platforms: ["threads", "x", "instagram"], mode: "tag", q: "名古屋オープン", liveAllowed: false },
    ],
    firstApproach: {
      explicit_request: "投稿が求めている連絡方法（返信・DM歓迎の記載など）に従う。記載がなければ、事業者の公式サイトの問い合わせ窓口を本人が確認してから連絡する。",
      partner_recruit: "募集の投稿・公式サイトに書かれた応募方法と条件を確認し、条件を満たす場合だけ応募する。",
      launch_signal: "需要は推定。まず事業者の公式サイトの有無を確認し、公式の問い合わせ窓口がある場合だけ、短い案内を送るか見送るかを本人が決める。",
    },
    draft: {
      explicit_request:
        "［店舗名・会社名］ご担当者様\n\nホームページの制作についての投稿を拝見しました。名古屋周辺で小規模なお店・事業者のホームページを制作している Second Root の［担当者名］です。\n\n1〜5ページ程度のサイトを、スマートフォン対応・Instagram への導線付きでお作りしています。［投稿に書かれていた希望に一文で触れる］\n\nよろしければ、ご希望を15分ほど伺えますでしょうか。",
      partner_recruit:
        "［会社名］ご担当者様\n\n協力会社の募集を拝見しました。小規模店舗向けのホームページ制作と更新を行っている Second Root の［担当者名］です。\n\n［募集の条件と、それへの対応を本人が確認して記入］\n\n応募に必要な資料があれば教えてください。",
      launch_signal:
        "［店舗名］ご担当者様\n\n［開業・移転・新サービス］のお知らせを拝見しました。名古屋周辺で小さなお店のホームページを作っている Second Root の［担当者名］です。\n\n［公式サイトの状況を本人が確認して一文で記入］\n\nご興味があれば、15分ほどお話を伺えますでしょうか。不要でしたら、このままお捨て置きください。",
    },
  },
  bonitoworks: {
    id: "bonitoworks",
    label: "BonitoWorks（車のフィルム施工）※将来の顧客向け・架空データのみ",
    liveAllowed: false,
    regionTerms: AICHI,
    explicitPatterns: [/(プロテクションフィルム|PPF|カーラッピング|ラッピング|カーフィルム).{0,20}(施工|依頼|お願い).{0,20}(探して|募集|できる|業者|お店)/],
    partnerPatterns: [/(協力業者|施工協力|外注|パートナー).{0,8}(募集|探して).{0,30}(フィルム|ラッピング|施工|コーティング)/, /(フィルム|ラッピング|施工|コーティング).{0,30}(協力業者|施工協力|外注|パートナー).{0,8}(募集|探して)/],
    competitorPatterns: [/(施工|ラッピング)(承ります|します|いたします)/, /(施工店|専門店)です/],
    presets: [
      { id: "bw-partner", label: "施工協力の募集（法人）", platforms: ["threads", "x"], mode: "keyword", q: "ラッピング 施工協力 募集", liveAllowed: false },
      { id: "bw-request", label: "事業者のフィルム施工の依頼", platforms: ["threads", "x"], mode: "keyword", q: "社用車 ラッピング 業者 探しています", liveAllowed: false },
      { id: "bw-tag", label: "ハッシュタグ（補助）", platforms: ["instagram", "threads"], mode: "tag", q: "プロテクションフィルム", liveAllowed: false },
    ],
    firstApproach: {
      explicit_request: "事業者の依頼に限る。投稿が求めている連絡方法、または公式サイトの窓口から連絡する。",
      partner_recruit: "募集の応募方法と条件（地域・資格・単価）を確認し、条件を満たす場合だけ応募する。",
      launch_signal: "需要は推定。公式の窓口がある法人だけを対象に、連絡するか本人が決める。",
    },
    draft: {
      explicit_request: "［会社名］ご担当者様\n\n［依頼の内容］についての投稿を拝見しました。BonitoWorks の［担当者名］です。［対応できる内容を本人が記入］",
      partner_recruit: "［会社名］ご担当者様\n\n施工協力の募集を拝見しました。BonitoWorks の［担当者名］です。［条件への対応を本人が記入］",
      launch_signal: "［会社名］ご担当者様\n\n［お知らせの内容］を拝見しました。BonitoWorks の［担当者名］です。［提案を本人が記入］",
    },
  },
};

export const SNS_ALLOWED_HOSTS: Record<SnsPlatform, readonly string[]> = {
  threads: ["www.threads.com", "threads.com", "www.threads.net", "threads.net"],
  x: ["x.com", "twitter.com", "mobile.twitter.com"],
  instagram: ["www.instagram.com", "instagram.com"],
};
