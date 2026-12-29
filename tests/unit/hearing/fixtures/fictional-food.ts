/**
 * Three FICTIONAL food-shop hearings (CASEF only). No real shop: names, addresses, numbers and words are invented.
 *   - bakery: complete answers; `confirmed` stands for what the fictional customer decided (recorded by "owner").
 *   - sweets: a good meeting with some 未定 and some things to come later.
 *   - cafe:   scribbled notes with gaps and contradictions, transcribed by Claude (so nothing is 確定).
 */
import type { AnswerInput } from "@/lib/hearing/engine";
import type { Actor } from "@/lib/case-ledger/actor";
import type { AnswerValue } from "@/lib/hearing/schema";

export type FictionalShop = { trade: "bakery" | "sweets" | "cafe"; case_id: string; answers: { by: Actor; input: AnswerInput }[] };

const DAY = "2026-12-27";
const prefix = (trade: string, q: string) => (q.startsWith("common.") ? q : `${trade}.${q}`);
const own = (trade: string, rows: [string, AnswerValue, string?][]) =>
  rows.map(([q, value, note]) => ({
    by: "owner" as Actor,
    input: { question_id: prefix(trade, q), value, note: note ?? null, ...(value === null ? {} : { status: "confirmed" as const, decided_by: "customer" as const, decided_on: DAY }) },
  }));
const scribbled = (trade: string, rows: [string, AnswerValue, string?][]) => rows.map(([q, value, note]) => ({ by: "claude" as Actor, input: { question_id: prefix(trade, q), value, note: note ?? null } }));

export const FICTIONAL_BAKERY: FictionalShop = {
  trade: "bakery",
  case_id: "CASEF-202612-011",
  answers: own("bakery", [
    ["asked_words", "山型はまだありますか\n今日は何時までですか\n車はどこに停めればいいですか"],
    ["errands", ["soldout", "open_today", "access", "goods", "reserve"]],
    ["only_here", "窯の前に古い木の長机があって、焼けた順にそこへ並べる。並んだ順が、その日の焼けた順\n山型は、耳がかたくて、朝より夕方がうまいと言われる"],
    ["avoid", "こだわりとか職人とか、えらそうに書かない。わたしの顔は出さない"],
    ["purpose", ["fewer_wasted_trips", "fewer_calls"]],
    ["common.target", "歩いて来る近所の人。あとは土曜に車で来る人"],
    ["common.existing_site", "sns_only"],
    ["common.site_problems", "休みを書いても、流れて見えなくなる"],
    ["items", ["bread", "sweet", "savory"]],
    ["item_count", "up_to_30"],
    ["bake_show", "rough"],
    ["booking", ["phone", "in_shop"]],
    ["common.contact_channels", ["tel"]],
    ["price_display", "main"],
    ["tax", "tax_included"],
    ["allergy", "store_only"],
    ["payment", ["cash", "qr"]],
    ["parking", "own"],
    ["photo_have", ["own", "will_take"]],
    ["photo_ok", ["goods", "outside", "inside", "making", "hands"]],
    ["case_consent", "ok"],
    ["common.address_public", "full"],
    ["common.updater", "shop"],
    ["change_soldout", "not_shown"],
    ["change_closed", "sometimes"],
    ["change_items", "never"],
    ["change_prices", "never"],
    ["change_news", "sometimes"],
    ["cms_one", "notices"],
    ["illustration", "no"],
    ["shop_facts", "むぎの背（むぎのせ）※架空\n架空県架空市はしら町1-2-3\n000-000-0011"],
    ["common.hours", "8時から17時。日曜と月曜が休み。電話は10時から"],
    ["goods_list", "山型 1斤 420円、あんぱん 190円、塩ぱん 160円、カレーぱん 240円（表の写真を後で送る。税込）"],
    ["reserve_rules", "山型だけ。前の日の15時まで。取りに来られないときは電話"],
    ["parking_detail", "店の横に2台。向かいの家の前は停めない"],
    ["bake_times", "食事パンは9時ごろ、あんぱんは10時ごろ、カレーぱんは11時すぎ。日によってずれる"],
  ]),
};

export const FICTIONAL_SWEETS: FictionalShop = {
  trade: "sweets",
  case_id: "CASEF-202612-012",
  answers: own("sweets", [
    ["asked_words", "日持ちは何日ですか\n二千円くらいで箱に入りますか\n送ってもらえますか"],
    ["errands", ["gift", "keep", "open_today", "shipping", "allergy"]],
    ["only_here", "元は糸屋。糸巻きの引き出しに、焼き菓子を種類ごとに入れている。引き出しを自分で開けて選んでもらう"],
    ["avoid", "特に無い"],
    ["purpose", ["new_customers", "more_orders"]],
    ["common.target", "手みやげを探している人"],
    ["common.existing_site", "none"],
    ["items", ["baked", "assort", "seasonal"]],
    ["item_count", "up_to_30"],
    ["gift", ["box", "noshi"]],
    ["shipping", "own_order"],
    ["booking", ["phone", "in_shop"]],
    ["common.contact_channels", ["tel", "form"]],
    ["price_display", "all"],
    ["tax", "excluded_now"],
    ["allergy", "show"],
    ["allergy_checker", null, "店主か奥さんのどちらか。次に会うときに決める（架空）"],
    ["payment", ["cash", "card"]],
    ["parking", "nearby"],
    ["photo_have", ["own", "pro"]],
    ["photo_ok", ["goods", "inside", "hands", "faces"]],
    ["case_consent", "talk", "家族に聞いてから（架空）"],
    ["common.address_public", "full"],
    ["common.updater", "shop"],
    ["change_soldout", "not_shown"],
    ["change_closed", "sometimes"],
    ["change_items", "sometimes"],
    ["change_prices", "sometimes"],
    ["change_news", "not_shown"],
    ["cms_one", "items"],
    ["shop_facts", "糸ひきだし菓子店（いとひきだしかしてん）※架空\n架空県架空市つむぎ町4-5\n000-000-0012"],
    ["common.hours", "11時から18時。水曜休み。ほかに月に一度、日曜に休む"],
    ["common.logo", "paper_only"],
  ]),
};

/** The notes as written on the paper (fictional). The transcription below keeps the contradictions. */
export const CAFE_SCRIBBLE = `（架空）喫茶 まどの三番 聞き書き　店主・立ち話で12分
・聞かれること → 席あいてる？／犬つれていい？／ランチ何時まで
・用事 1席 2ランチ 3犬 あとは？
・ここだけ: 三番の席。窓が低くて線路が見える。常連は「三番あいてる?」と言って入ってくる
・のせたくない → 犬の席のこと書くと増えるから書かない ※でも用事では3番目
・ホームページ: ない。インスタだけ（店のおばさんの娘がやってる）
・値段 → のせない。毎年4月に変わるから。でも「ランチは880円って書いといて」
・アレルギー … 聞きそびれ
・支払い 現金だけ　PayPayも（最近）
・車: むり。と言いつつ裏に1台
・写真: 娘のインスタのを使って　←娘さん本人に聞いてない
・直すのは「そっちでやって」。日がわりは毎日変わる
・予約は受けない。貸切は電話で
・時間 9時〜夕方。木は休み、たまに金も
・例に出していいか → 名前はいいけど写真は…`;

export const FICTIONAL_CAFE: FictionalShop = {
  trade: "cafe",
  case_id: "CASEF-202612-013",
  answers: scribbled("cafe", [
    ["asked_words", "席あいてる？\n犬つれていい？\nランチ何時まで"],
    ["errands", ["seats", "goods", "together"], "紙には3つだけ。4つ目からは「あとは？」で空き"],
    ["only_here", "三番の席。窓が低くて線路が見える。常連は「三番あいてる?」と言って入ってくる"],
    ["avoid", "犬の席のこと書くと増えるから書かない"],
    ["common.existing_site", "sns_only", "インスタは娘さんが運用"],
    ["menu_types", ["drink", "lunch"]],
    ["takeout", null],
    ["seat_topics", ["none"], "「犬のことは書かない」から。ほかの席のことは聞けていない"],
    ["booking", ["none_needed", "phone"], "予約は受けない。貸し切りは電話で"],
    ["price_display", "hide", "毎年4月に変わるから載せない。でも「ランチは880円と書いて」とも言った"],
    ["payment", ["cash_only", "qr"], "「現金だけ」の後に「PayPayも（最近）」"],
    ["parking", "none", "「裏に1台」とも言った"],
    ["photo_have", ["customers"], "娘さんのインスタの写真。本人に聞いていない"],
    ["case_consent", "talk", "名前はよいが、写真は迷っている"],
    ["common.updater", "producer"],
    ["change_items", "daily", "日がわり"],
    ["change_closed", "weekly", "木曜休み、たまに金曜も"],
    ["change_prices", "sometimes"],
    ["common.hours", "9時〜夕方。木は休み、たまに金も", "閉店の時刻が分からない"],
  ]),
};
export const FICTIONAL_SHOPS = [FICTIONAL_BAKERY, FICTIONAL_SWEETS, FICTIONAL_CAFE];
