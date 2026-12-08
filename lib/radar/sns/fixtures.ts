import { cleanText } from "./classify";
import type { SnsPlatform, SnsPost } from "./model";

// Fictional demo posts. Every account name ends with （架空） and every link
// uses an id that starts with DEMO; none of these posts or accounts exist.

type DemoPost = Omit<SnsPost, "demo"> & { presets: readonly string[] };

const d = (platform: SnsPlatform, id: string, author: string, text: string, postedAt: string, presets: readonly string[]): DemoPost => ({
  platform,
  id,
  permalink:
    platform === "threads"
      ? `https://www.threads.com/@demo_account/post/${id}`
      : platform === "x"
        ? `https://x.com/i/web/status/${id}`
        : `https://www.instagram.com/p/${id}/`,
  text,
  postedAt,
  authorName: author,
  presets,
});

export const DEMO_POSTS: readonly DemoPost[] = [
  d("threads", "DEMO-T001", "カフェ こもれび（架空）", "名古屋市千種区のカフェです。来春の移転に合わせてホームページを作りたいので、制作をお願いできる方を探しています。営業時間外ならお電話でも大丈夫です。", "2026-12-07T10:00:00+09:00", ["sr-request"]),
  d("threads", "DEMO-T002", "まるや工房（架空）", "一宮で革小物の工房をしています。ホームページのリニューアルを相談できる制作会社を探しています。DMで連絡ください。", "2026-12-06T18:30:00+09:00", ["sr-request", "sr-renewal"]),
  d("threads", "DEMO-T003", "（架空の個人）", "私の趣味ブログ用にホームページ作りたいんだけど、作ってくれる人いませんか？名古屋です。", "2026-12-06T21:00:00+09:00", ["sr-request"]),
  d("threads", "DEMO-T004", "サンプル制作室（架空）", "ホームページ制作承ります！格安HP 3万円〜。名古屋・愛知対応。", "2026-12-05T09:00:00+09:00", ["sr-request", "sr-renewal"]),
  d("threads", "DEMO-T005", "株式会社サンプル印刷（架空）", "【協力会社募集】Webサイト制作・コーディングの外注パートナーを募集しています。愛知県内で打ち合わせできる方。", "2026-12-04T12:00:00+09:00", ["sr-partner"]),
  d("threads", "DEMO-T006", "ベーカリー はなまる（架空）", "12月15日、名古屋市北区にグランドオープンします！ご予約はInstagramのDMから。", "2026-12-03T08:00:00+09:00", ["sr-open"]),
  d("threads", "DEMO-T007", "ヘアサロン ルミ（架空）", "福岡市のサロンです。ホームページのリニューアルを相談できる方を探しています。", "2026-12-02T15:00:00+09:00", ["sr-renewal"]),
  d("threads", "DEMO-T008", "株式会社サンプル企画（架空）", "【募集終了】Web制作の協力会社の募集は締め切りました。たくさんのご応募ありがとうございました。名古屋市。", "2026-12-01T10:00:00+09:00", ["sr-partner"]),
  d("threads", "DEMO-T009", "（架空の個人）", "名古屋の友人のカフェがホームページを作りたいので、作ってくれる方を探しているそうです。", "2026-12-01T12:00:00+09:00", ["sr-request"]),
  d("threads", "DEMO-T010", "サロン サンプル（架空）", "大阪と名古屋に店舗があるサロンです。ホームページのリニューアルを相談できる制作会社を探しています。", "2026-11-30T12:00:00+09:00", ["sr-renewal"]),
  d("threads", "DEMO-T011", "美容室 サンプル（架空）", "一宮市の美容室です。ホームページを作りたいので、制作をお願いできる方を探しています。連絡は demo@example.com か 0586-00-0000 へ。", "2026-11-30T09:00:00+09:00", ["sr-request"]),
  d("x", "DEMO-X006", "株式会社サンプル求人（架空）", "【スタッフ募集】Webサイト制作のアルバイトを募集しています。名古屋市。時給1200円〜。協力会社も募集中。", "2026-12-02T09:00:00+09:00", ["sr-partner"]),
  d("x", "DEMO-X007", "（架空の個人）", "RT @demo: 名古屋の店舗です。ホームページを作りたいので制作をお願いできる方を探しています。", "2026-12-02T10:00:00+09:00", ["sr-request"]),
  d("x", "DEMO-X001", "整体院 ひだまり（架空）", "春日井市の整体院です。予約ページ付きのホームページを作成してくれる業者を探しています。ご紹介いただけると助かります。", "2026-12-07T11:00:00+09:00", ["sr-request"]),
  d("x", "DEMO-X002", "（架空の個人）", "名古屋で車のラッピングどこがいいかな。自分の車をやりたい。", "2026-12-06T20:00:00+09:00", ["bw-request"]),
  d("x", "DEMO-X003", "合同会社サンプル物流（架空）", "社用車10台のラッピングを依頼できる業者を探しています。名古屋市港区。お見積りお願いします。", "2026-12-05T10:00:00+09:00", ["bw-request"]),
  d("x", "DEMO-X004", "株式会社サンプル販促（架空）", "施工協力業者を募集しています。カーラッピング・フィルム施工ができる愛知県の事業者様。", "2026-12-04T09:30:00+09:00", ["bw-partner"]),
  d("x", "DEMO-X005", "ネイル サンプル（架空）", "今日はいい天気ですね。来週もよろしくお願いします。名古屋の店舗より。", "2026-12-03T13:00:00+09:00", ["sr-request", "sr-open"]),
  d("instagram", "DEMO-I001", "焼き菓子 ことり（架空）", "一宮市に焼き菓子のお店をオープンしました。営業時間は11時から。", "2026-12-06T09:00:00+09:00", ["sr-open"]),
  d("instagram", "DEMO-I002", "サンプル施工店（架空）", "プロテクションフィルム施工します。名古屋の専門店です。", "2026-12-05T17:00:00+09:00", ["bw-tag"]),
];

export function demoSearch(platform: SnsPlatform, presetId: string, limit: number): SnsPost[] {
  return DEMO_POSTS.filter((p) => p.platform === platform && p.presets.includes(presetId))
    .slice(0, limit)
    .map(({ presets: _presets, ...p }) => ({ ...p, text: cleanText(p.text), demo: true }));
}
