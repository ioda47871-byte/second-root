/**
 * Bakery / sweets (焼菓子・菓子) / cafe questions and rules. One module for three trades: they share the shape of the
 * facts (what is on the shelf today, days off, prices, allergens) and differ in the customers' errands and a few questions.
 * Source: docs/design/info-structure-research/food.md §9 (what changes) and §12 (questions). The published terms the
 * sheet touches (制作事例の掲載, CMS 1 種類, 都度見積もり) are quoted from components/home/Pricing.tsx, nothing added.
 *
 * No page skeleton on purpose (pack.brief): the customers' errands and what the shop changes come first, and the
 * producer derives the pages. Every text here is generic; shop facts come only from the customer's answers.
 * Names shared with the customer chat (SR6: bakery.items / cafe.menu_types / allergy / booking / price_display ...) keep the
 * same option values, so an answer given in person is not asked again (lib/hearing/intake-map.ts).
 * DATA ONLY: validated by lib/hearing/engine.ts validatePack when registered (banks/index.ts).
 */
import type { BankPack, BriefDef, Condition, Question, Rule } from "../schema";

type Opt = NonNullable<Question["options"]>[number];
type Trade = {
  trade: "bakery" | "sweets" | "cafe";
  label: string;
  ledger_trade: "bakery" | "baked_goods" | "cafe";
  /** What the shop calls the things it sells (used in question wording only). */
  goods: string;
  /** The question id for "which goods" — the same name as the customer chat uses. */
  items_id: string;
  groups: Opt[];
  errands: { value: string; label: string; done_when: string; needs: string[] }[];
  first: Question[];
  later: Question[];
  rules: Rule[];
  /** Choices that only make sense when the shop takes orders ahead (question name, option, conflict key). */
  /** True when the trade's other way of taking orders (発送) is closed too. */
  other_orders?: Condition;
  needs_order: { q: string; value: string; key: string; what: string }[];
};

const OFTEN = ["daily", "weekly"];
const CHANGES = ["daily", "weekly", "sometimes"];
const FREQUENCY: Opt[] = [
  { value: "daily", label: "毎日" },
  { value: "weekly", label: "毎週" },
  { value: "sometimes", label: "ときどき" },
  { value: "never", label: "ほとんど変わらない" },
  { value: "not_shown", label: "載せない" },
];

function foodPack(t: Trade): BankPack {
  const id = (name: string) => `${t.trade}.${name}`;
  const change = (name: string, row: string, extra: Partial<Question> = {}): Question => ({
    id: id(name),
    phase: "first_meeting",
    area: "update",
    topic: "cms",
    kind: "single",
    prompt: `「${row}」は、どのくらい変わりますか`,
    group: "changes",
    row,
    must: true,
    options: FREQUENCY,
    ...extra,
  });
  const questions: Question[] = [
    // ---- 目的: 客の用事と、この店だけの物（いちばん先に聞く） ----
    {
      id: id("asked_words"),
      phase: "first_meeting",
      area: "purpose",
      topic: "customer_wish",
      reserved: true,
      must: true,
      kind: "text",
      lines: 3,
      prompt: "お客さまから、電話や店先でよく聞かれることは何ですか",
      help: "先に自由に話してもらい、次の質問で順番を付ける。業種の決まり文句で埋めない。",
    },
    {
      id: id("errands"),
      phase: "first_meeting",
      area: "purpose",
      topic: "customer_wish",
      reserved: true,
      must: true,
      kind: "multi",
      ranked: true,
      max: 5,
      prompt: "お客さまがホームページを見る用事を、多そうな順に5つまで選んでください（□に 1〜5 の数字）",
      help: "記録するときは、多い順に並べて入れる（並びが順位になる）。",
      options: t.errands.map(({ value, label }) => ({ value, label })),
    },
    {
      id: id("only_here"),
      phase: "first_meeting",
      area: "purpose",
      topic: "customer_wish",
      reserved: true,
      must: true,
      kind: "text",
      lines: 3,
      prompt: "常連さんが「ここがいい」と言ってくれるのは、どんなところですか。このお店だけの物やことは何ですか",
      help: "お客様の言葉のまま書く。立派な言い方に直さない。物・人・場所・音・においなど、目に見える物が出るまで聞く。",
    },
    {
      id: id("avoid"),
      phase: "first_meeting",
      area: "purpose",
      topic: "customer_wish",
      reserved: true,
      must: true,
      kind: "text",
      lines: 2,
      prompt: "ホームページに載せたくないこと、「こうはしたくない」ということはありますか",
      help: "「特に無い」も答えとして書く。",
    },
    {
      id: id("purpose"),
      phase: "first_meeting",
      area: "purpose",
      topic: "customer_wish",
      reserved: true,
      must: true,
      kind: "multi",
      prompt: "ホームページで、いちばんかなえたいことは何ですか（いくつでも）",
      options: [
        { value: "new_customers", label: "はじめてのお客さまに来てほしい" },
        { value: "fewer_wasted_trips", label: "「来たのに休み・売り切れ」を減らしたい" },
        { value: "fewer_calls", label: "同じことを聞かれる電話を減らしたい" },
        { value: "more_orders", label: "予約や注文を増やしたい" },
        { value: "tell_story", label: "作り方や店の考えを知ってほしい" },
        { value: "recruit", label: "働く人を探したい" },
        { value: "other", label: "そのほか" },
      ],
    },
    // ---- 情報構造 ----
    {
      id: id(t.items_id),
      phase: "first_meeting",
      area: "structure",
      topic: "menu_or_services",
      must: true,
      kind: "multi",
      prompt: `載せたい${t.goods}はどれですか（いくつでも）`,
      options: [...t.groups, { value: "other", label: "そのほか" }],
    },
    {
      id: id("item_count"),
      phase: "first_meeting",
      area: "structure",
      topic: "menu_or_services",
      must: true,
      kind: "single",
      prompt: `ふだん並ぶ${t.goods}は、ぜんぶで何種類くらいですか`,
      options: [
        { value: "up_to_10", label: "10くらいまで" },
        { value: "up_to_30", label: "11〜30くらい" },
        { value: "over_30", label: "30より多い" },
        { value: "varies", label: "日によってちがう" },
      ],
    },
    ...t.first,
    {
      id: id("booking"),
      phase: "first_meeting",
      area: "structure",
      topic: "other",
      must: true,
      kind: "multi",
      prompt: "予約や取り置きは、どうやって受けていますか",
      help: "外部の予約サービスは「入口のリンク」まで。ホームページの中で自動で受け付ける仕組みは、公開頁の範囲に書いていない。",
      options: [
        { value: "phone", label: "電話" },
        { value: "in_shop", label: "お店で直接" },
        { value: "line", label: "LINE" },
        { value: "instagram", label: "Instagramなどのメッセージ" },
        { value: "external", label: "外の予約サービス" },
        { value: "none_needed", label: "受けていない", alone: true, goes_with: ["want_system"] },
        { value: "want_system", label: "ホームページの中で予約できるようにしたい" },
      ],
    },
    // ---- 掲載方針 ----
    {
      id: id("price_display"),
      phase: "first_meeting",
      area: "publishing",
      topic: "menu_or_services",
      must: true,
      kind: "single",
      prompt: "値段は載せますか",
      help: "見せ方だけを聞く。金額そのものは、後でお店の値段の表から受け取る。",
      options: [
        { value: "all", label: "ぜんぶの品に載せる" },
        { value: "main", label: "おもな品だけ" },
        { value: "hide", label: "載せない" },
      ],
    },
    {
      id: id("tax"),
      phase: "first_meeting",
      area: "publishing",
      topic: "menu_or_services",
      must: true,
      kind: "single",
      when: { q: id("price_display"), in: ["all", "main"] },
      when_text: "値段を載せるお店だけ",
      prompt: "お店の値札は、どちらですか",
      options: [
        { value: "tax_included", label: "税込みだけ" },
        { value: "both", label: "税込みと税抜きの両方" },
        { value: "excluded_now", label: "今は税抜きだけ" },
      ],
    },
    {
      id: id("allergy"),
      phase: "first_meeting",
      area: "publishing",
      topic: "content",
      must: true,
      kind: "single",
      prompt: "アレルギーのことは、どう載せますか",
      help: "制作側は、材料から推測して書かない。お店が確かめた物だけを載せる。",
      options: [
        { value: "show", label: "載せる（品ごと。お店で確かめた表をもらう）" },
        { value: "store_only", label: "載せずに「お店に聞いてください」と書く" },
        { value: "not_mention", label: "何も書かない" },
      ],
    },
    {
      id: id("allergy_checker"),
      phase: "first_meeting",
      area: "publishing",
      topic: "content",
      must: true,
      kind: "text",
      lines: 1,
      when: { q: id("allergy"), is: "show" },
      when_text: "アレルギーを載せるお店だけ",
      prompt: "アレルギーの表を確かめる人と、材料が変わったときに直す人はどなたですか",
    },
    {
      id: id("payment"),
      phase: "first_meeting",
      area: "publishing",
      topic: "content",
      must: true,
      kind: "multi",
      prompt: "使える支払い方法のうち、載せるものはどれですか",
      options: [
        { value: "cash", label: "現金" },
        { value: "card", label: "クレジットカード" },
        { value: "qr", label: "スマホ決済（QRコード）" },
        { value: "e_money", label: "電子マネー・交通系" },
        { value: "cash_only", label: "現金だけ（カードは使えないと書く）", alone: true, goes_with: ["cash"] },
        { value: "not_mention", label: "支払いのことは載せない", alone: true },
      ],
    },
    {
      id: id("parking"),
      phase: "first_meeting",
      area: "publishing",
      topic: "hours_access",
      must: true,
      kind: "single",
      prompt: "車で来る方には、どう案内しますか",
      options: [
        { value: "own", label: "お店の駐車場がある" },
        { value: "nearby", label: "近くの有料駐車場を案内する" },
        { value: "none", label: "駐車場は無いと書く" },
        { value: "not_mention", label: "車のことは載せない" },
      ],
    },
    {
      id: id("photo_have"),
      phase: "first_meeting",
      area: "publishing",
      topic: "photos",
      must: true,
      kind: "multi",
      prompt: "ホームページに使える写真はありますか（いくつでも）",
      help: "ほかの人が撮った写真は、撮った人の許可が分かるまで使わない。撮影は料金に含まれない（撮影の相談はオーナーが別に）。",
      options: [
        { value: "own", label: "お店の人が撮った写真がある" },
        { value: "pro", label: "写真屋さん・知り合いに撮ってもらった写真がある" },
        { value: "customers", label: "お客さまや取材の人が撮った写真がある" },
        { value: "will_take", label: "これからお店で撮る" },
        { value: "none", label: "無い", alone: true, goes_with: ["will_take"] },
      ],
    },
    {
      id: id("photo_ok"),
      phase: "first_meeting",
      area: "publishing",
      topic: "photos",
      must: true,
      kind: "multi",
      prompt: "写真に写ってよいものはどれですか（いくつでも）",
      options: [
        { value: "goods", label: t.goods },
        { value: "outside", label: "お店の外" },
        { value: "inside", label: "お店の中" },
        { value: "making", label: "作っているところ・道具" },
        { value: "hands", label: "働く人の手や後ろ姿" },
        { value: "faces", label: "働く人の顔（本人がよいと言った人だけ）" },
        { value: "none", label: "どれも無い（写真は載せない）", alone: true },
      ],
    },
    {
      id: id("case_consent"),
      phase: "first_meeting",
      area: "publishing",
      topic: "other",
      reserved: true,
      must: true,
      kind: "single",
      prompt: "できあがったら、制作の例として、Second Root のサイトでお店の名前・画像・ホームページのアドレスなどを紹介してもよいですか",
      help: "実績協力プランの条件（公開頁: 店名・画像・完成サイトのURLなどの掲載への同意）。お客様の声と制作過程の紹介は任意で、別の話。ここの答えは同意書の代わりにならない。正式な同意は契約の書面で。",
      options: [
        { value: "ok", label: "よい" },
        { value: "talk", label: "くわしく聞いてから決めたい" },
        { value: "no", label: "よくない" },
      ],
    },
    // ---- 更新範囲: 店が変える物 ----
    change("change_soldout", "売り切れ"),
    change("change_closed", "お休み・臨時の休み"),
    change("change_items", `品（季節の${t.goods}・新しい${t.goods}）`),
    change("change_prices", "値段"),
    change("change_news", "お知らせ"),
    {
      id: id("soldout_how"),
      phase: "first_meeting",
      area: "update",
      topic: "cms",
      must: true,
      kind: "single",
      when: { q: id("change_soldout"), in: CHANGES },
      when_text: "売り切れを載せるお店だけ",
      prompt: "売り切れは、どう伝えたいですか",
      help: "品ごとの売り切れは、忙しい時に 1 品ずつ直す手間がかかる。だれが、いつ、何を持って直すかまで聞く。",
      options: [
        { value: "per_item", label: "品ごとに「売り切れ」と出す" },
        { value: "whole_day", label: "その日の分が終わったことだけ出す" },
        { value: "note_only", label: "「なくなりしだい終わり」と書いておくだけ" },
      ],
    },
    {
      id: id("cms_one"),
      phase: "first_meeting",
      area: "update",
      topic: "cms",
      must: true,
      kind: "single",
      when: { q: "common.updater", in: ["shop", "both"] },
      when_text: "お店が自分で直す場合だけ",
      prompt: "お店で直せるものを1種類だけ選ぶなら、どちらが助かりますか",
      help: "実績協力プランは「1種類の情報を更新できるCMS付き」（公開頁）。品の案内は、名前・値段・写真・売り切れまでで1種類、お休みとお知らせはまとめて1種類と数える（品のまとめ方はオーナー決定 2026-12-29）。",
      options: [
        { value: "items", label: `${t.goods}の案内（名前・値段・写真・売り切れ）` },
        { value: "notices", label: "お休み・お知らせ" },
        // offered until 2026-12-27.1; both are now part of `items` (オーナー決定 2026-12-29)
        { value: "soldout", label: "売り切れ", retired: true },
        { value: "prices", label: "値段", retired: true },
      ],
    },
    // ---- あとでよい（初回に時間が余ったら） ----
    {
      id: id("told_where"),
      phase: "first_meeting",
      area: "structure",
      topic: "content",
      kind: "multi",
      prompt: "今、お休みや新しい品は、どこで知らせていますか",
      help: "ホームページとの食い違いを防ぐため。どれを正しい物の元にするかを後で決める。",
      options: [
        { value: "instagram", label: "Instagram" },
        { value: "google", label: "Googleマップのお店の情報" },
        { value: "line", label: "LINE" },
        { value: "poster", label: "店先の貼り紙" },
        { value: "other_sns", label: "ほかのSNS" },
        { value: "nowhere", label: "特に知らせていない", alone: true },
      ],
    },
    {
      id: id("illustration"),
      phase: "first_meeting",
      area: "publishing",
      topic: "photos",
      kind: "single",
      prompt: "写真が足りないところに、絵を使ってもよいですか",
      help: "絵や作った画像を、お店の本物の品・店内に見せない。",
      options: [
        { value: "ok", label: "絵だと分かるなら、よい" },
        { value: "no", label: "写真だけにしたい" },
      ],
    },
    // ---- 後日の回収 ----
    {
      id: id("shop_facts"),
      phase: "later_collection",
      area: "facts",
      topic: "hours_access",
      must: true,
      kind: "text",
      lines: 3,
      prompt: "お店の正しい名前と読み方・住所・電話番号",
      ask: "お店の正しいお名前と読み方・ご住所・お電話番号",
    },
    {
      id: id("goods_list"),
      phase: "later_collection",
      area: "materials",
      topic: "menu_or_services",
      must: true,
      kind: "text",
      lines: 3,
      prompt: `載せる${t.goods}の名前・値段・ひとことの説明（今ある表やメニューの写真でもよい）`,
      ask: `載せる${t.goods}のお名前・お値段・ひとことの説明が分かるもの（今お使いの表やメニューの写真でも構いません）`,
    },
    {
      id: id("allergy_table"),
      phase: "later_collection",
      area: "materials",
      topic: "content",
      must: true,
      kind: "text",
      lines: 2,
      when: { q: id("allergy"), is: "show" },
      when_text: "アレルギーを載せるお店だけ",
      prompt: "お店で確かめたアレルギーの表と、同じ場所で使っている材料のこと",
      help: "どの材料を表に入れるかは、お店が今の表示の決まりに合わせて決める。空欄を「入っていない」と読まない。",
      ask: "お店で確かめたアレルギーの表と、同じ作業場で使っている材料（表に無い品は「確認中」とお知らせください）",
    },
    {
      id: id("reserve_rules"),
      phase: "later_collection",
      area: "facts",
      topic: "content",
      must: true,
      kind: "text",
      lines: 2,
      when: { q: id("booking"), has_any: ["phone", "in_shop", "line", "instagram", "external"] },
      when_text: "予約を受けるお店だけ",
      prompt: "予約・取り置きの決まり（何を、何日前から、受け取り方、取り消すとき）",
      ask: "ご予約・お取り置きの決まり（何を、何日前から、お受け取りの方法、お取り消しのとき）",
    },
    {
      id: id("parking_detail"),
      phase: "later_collection",
      area: "facts",
      topic: "hours_access",
      must: true,
      kind: "text",
      lines: 2,
      when: { q: id("parking"), in: ["own", "nearby"] },
      when_text: "車の案内を載せるお店だけ",
      prompt: "駐車場の場所と台数、停めないでほしい所",
      ask: "駐車場の場所と台数、停めないでほしい所",
    },
    {
      id: id("photo_rights"),
      phase: "later_collection",
      area: "materials",
      topic: "photos",
      must: true,
      kind: "text",
      lines: 2,
      when: { q: id("photo_have"), has_any: ["pro", "customers"] },
      when_text: "ほかの人が撮った写真があるお店だけ",
      prompt: "ほかの人が撮った写真は、だれが撮ったか、ホームページに使ってよいと言ってもらえたか",
      ask: "お店の方以外が撮った写真について、撮った方のお名前と、ホームページに使ってよいとのご了承の有無",
    },
    ...t.later,
    {
      id: id("season_days_off"),
      phase: "later_collection",
      area: "facts",
      topic: "hours_access",
      kind: "text",
      lines: 1,
      prompt: "年末年始・お盆など、決まっている長いお休み",
      ask: "年末年始・お盆など、決まっている長いお休み",
    },
    {
      id: id("sns_accounts"),
      phase: "later_collection",
      area: "facts",
      topic: "other",
      kind: "text",
      lines: 1,
      prompt: "ホームページからつなぎたい SNS のアカウント名",
      ask: "ホームページからつなぎたい SNS のアカウント名",
    },
  ];

  const c = (q: string) => id(q);
  // what really changes in each of the two kinds the shop can choose from (cms_one)
  const soldoutChanges: Condition = { all: [{ q: c("change_soldout"), in: CHANGES }, { not: { q: c("soldout_how"), is: "note_only" } }] };
  const pricesChange: Condition = { all: [{ q: c("change_prices"), in: CHANGES }, { not: { q: c("price_display"), is: "hide" } }] };
  const itemsType: Condition = { any: [soldoutChanges, { q: c("change_items"), in: CHANGES }, pricesChange] };
  const allAnswered = (...names: string[]): Condition[] => names.map((n) => ({ q: c(n), answered: true }));
  const WAYS = ["phone", "in_shop", "line", "instagram", "external"];
  const noBooking: Condition = { all: [{ q: c("booking"), has: "none_needed" }, { not: { q: c("booking"), has_any: WAYS } }] };
  const contactWithout = (v: string): Condition => ({ all: [{ q: "common.contact_channels", answered: true }, { not: { q: "common.contact_channels", has: v } }] });
  const noticeType = { any: [{ q: c("change_closed"), in: CHANGES }, { q: c("change_news"), in: CHANGES }] };
  const shopUpdates = { q: "common.updater", in: ["shop", "both"] };
  const asksSoldout = t.errands.some((e) => e.value === "soldout");
  const earlierChoiceWrong: Condition[] = [
    // an earlier version's choice stood for that one thing alone
    { all: [{ q: c("cms_one"), is: "soldout" }, { q: c("change_soldout"), answered: true }, { not: soldoutChanges }] },
    { all: [{ q: c("cms_one"), is: "prices" }, { q: c("change_prices"), answered: true }, { not: pricesChange }] },
  ];
  const rules: Rule[] = [
    {
      id: "food_base",
      add: {
        features: [
          { key: "one_source", text: "営業時間・休み・電話・住所は 1 か所に置き、出る所すべてへ流す（画像の中に書かない）" },
          { key: "open_state", text: "決まった休み・閉店後・年末年始を、営業時間から正しく計算する。分からない時は「開いている」と言い切らない" },
          { key: "seo_baseline", text: "検索の初期設定（seo-standard.md。公開前は indexing off）。店の種類・時間・住所は、確定した事実だけを入れる" },
          { key: "no_js", text: "JavaScript が動かなくても、営業時間・休み・場所・電話・品が読める" },
        ],
        tasks: [
          { key: "errands_first", text: "絵を描く前に、§0.4 の用事 1 つずつに「何回押して・何画面で・何が分かれば終わりか」を書き込む" },
          { key: "confirm_hearing", text: "ヒアリングの結果をお客様と読み合わせ、決まった項目をオーナーが「確定」で記録する" },
          { key: "facts_compare", text: "営業時間・休み・電話を、店先・Google・SNS と見比べ、違いがあればお店に聞く（制作側で選ばない）" },
          { key: "materials_rights", text: "素材の依頼 → 受領 → 権利・同意の確認を案件台帳の素材の表で追う" },
          { key: "errand_test", text: "できた物で、作った人と別の人が、用事を PC とスマートフォンで試し、押した回数と迷いを数える" },
          { key: "pre_publish_check", text: "公開前の検査（事実の照合・アレルギーと値段の照合・リンク・SP 表示・SEO）" },
          { key: "delivery", text: "お客様名義での納品の手順（cms-delivery-standard.md）。契約・範囲はオーナーが決める" },
        ],
        not_to_make: [
          { key: "no_invented_facts", text: "お店から聞いていない事実（創業年・受賞・産地・人気の順・お客様の声・数字）" },
          { key: "no_auto_order", text: "ホームページの中の決済・会員・自動の予約受付。公開頁の範囲に書いていない。必要ならオーナーが別に相談する" },
          { key: "no_item_pages", text: "品を 1 つずつ別の頁にした物（中身が十分な品だけ、理由を書いて作る。food.md §6）" },
        ],
      },
    },
    // ---- 使ってよい写真 ----
    {
      id: "photo_listed",
      when: { all: [{ q: c("photo_ok"), answered: true }, { not: { q: c("photo_ok"), has: "none" } }] },
      add: {
        photo_use: [
          { key: "allowed_subjects", text: `写ってよいもの: {labels:${c("photo_ok")}}。ここに無いものが写った写真は使わない` },
          { key: "sources", text: `写真の元: {labels:${c("photo_have")}}` },
        ],
      },
    },
    { id: "photo_none", when: { q: c("photo_ok"), has: "none" }, add: { photo_use: [{ key: "no_photos_allowed", text: "写真は使わない（写ってよいものは無い、という答え）" }], not_to_make: [{ key: "no_photos_at_all", text: "お店・品・人の写真を載せる所。本物に見える作った画像も置かない" }] } },
    { id: "photo_goods", when: { q: c("photo_ok"), has: "goods" }, add: { photos: [{ key: "goods", text: `${t.goods}の写真（品の名前と一緒に受け取る。別の品の写真で代えない）`, ask: `${t.goods}の写真（どの品か分かるように、お名前を添えてください）` }] } },
    { id: "photo_outside", when: { q: c("photo_ok"), has: "outside" }, add: { photos: [{ key: "outside", text: "お店の外の写真（はじめての人が見つけられる向き。通る人・車の番号が写らない物）", ask: "お店の外の写真（入口や看板が分かるもの）" }] } },
    { id: "photo_inside", when: { q: c("photo_ok"), has: "inside" }, add: { photos: [{ key: "inside", text: "お店の中の写真（お客さまの顔が写らない物）", ask: "お店の中の写真（お客さまのお顔が写っていないもの）" }] } },
    { id: "photo_making", when: { q: c("photo_ok"), has: "making" }, add: { photos: [{ key: "making", text: "作っているところ・道具の写真", ask: "作っているところや道具の写真" }] } },
    {
      id: "photo_faces",
      when: { q: c("photo_ok"), has: "faces" },
      add: {
        photo_use: [{ key: "faces_consent", text: "働く人の顔は、写る本人の同意の記録がある写真だけ" }],
        photos: [{ key: "faces", text: "働く人の写真（写る本人の同意を記録）", ask: "働く方の写真（写るご本人に掲載の了承をいただけたもの）" }],
      },
    },
    {
      id: "photo_no_faces",
      when: { all: [{ q: c("photo_ok"), answered: true }, { not: { q: c("photo_ok"), has: "faces" } }] },
      add: { not_to_make: [{ key: "no_faces", text: "働く人の顔が分かる写真・似せた人物の画像" }] },
    },
    {
      id: "photo_others",
      when: { q: c("photo_have"), has_any: ["pro", "customers"] },
      add: { photo_use: [{ key: "others_photos", text: "お店の人以外が撮った写真は、撮った人の許可が記録されるまで使わない（SNS から取らない）" }] },
    },
    { id: "illustration_no", when: { q: c("illustration"), is: "no" }, add: { not_to_make: [{ key: "no_illustration", text: "写真の代わりの絵・作った画像（写真だけにしたいという答え）" }] } },
    { id: "illustration_ok", when: { q: c("illustration"), is: "ok" }, add: { photo_use: [{ key: "illustration", text: "絵は、絵だと分かる形で使ってよい。お店の本物の品・店内に見せない" }] } },
    // ---- 店が変える物 ----
    {
      id: "soldout",
      when: { q: c("change_soldout"), in: CHANGES },
      add: { changes: [{ key: "soldout", text: `売り切れ: {labels:${c("change_soldout")}}。伝え方＝{labels:${c("soldout_how")}}。出した翌日にどう戻るか（自動か手か）を決める` }] },
    },
    { id: "closed", when: { q: c("change_closed"), in: [...CHANGES, "never"] }, add: { features: [{ key: "closed_days", text: "臨時の休みも、開いているかどうかの計算に入れる" }], changes: [{ key: "closed", text: `お休み: {labels:${c("change_closed")}}。決まった休みと臨時の休みを分け、過ぎた日は自動で消す` }] } },
    { id: "closed_note", when: { q: c("change_closed"), is: "not_shown" }, add: { not_to_make: [{ key: "no_closed_notice", text: "お休み・臨時の休みの知らせ（載せないという答え）。決まった休みを営業時間と一緒に書くかは、読み合わせで確かめる" }] } },
    { id: "items", when: { q: c("change_items"), in: [...CHANGES, "never"] }, add: { changes: [{ key: "items", text: `品: {labels:${c("change_items")}}（ふだんの種類: {labels:${c("item_count")}}）。終わった品の消し方と、写真が無い品の姿を決める` }] } },
    { id: "prices", when: { all: [{ q: c("change_prices"), in: [...CHANGES, "never"] }, { q: c("price_display"), in: ["all", "main"] }] }, add: { changes: [{ key: "prices", text: `値段: {labels:${c("change_prices")}}。1 か所を直せば、出る所が全部変わる` }] } },
    { id: "news", when: { q: c("change_news"), in: [...CHANGES, "never"] }, add: { changes: [{ key: "news", text: `お知らせ: {labels:${c("change_news")}}。日付を付け、古い物が残って見えない決まりを作る。0 件の時の姿も決める` }] } },
    { id: "soldout_note", when: { q: c("change_soldout"), is: "not_shown" }, add: { not_to_make: [{ key: "no_soldout", text: "売り切れの表示（載せないという答え）" }] } },
    { id: "news_note", when: { q: c("change_news"), is: "not_shown" }, add: { not_to_make: [{ key: "no_news", text: "お知らせの欄（載せないという答え）" }] } },
    {
      id: "cms_shop",
      when: shopUpdates,
      add: {
        features: [{ key: "cms", text: "お店が自分で直せる画面（1 種類の情報）。スマートフォンで、忙しい時でも直せる手数にする" }],
        cms: [{ key: "one_type", text: `お店が直す 1 種類の候補: {labels:${c("cms_one")}}。品は、名前・値段・写真・売り切れまでで 1 種類（オーナー決定 2026-12-29）` }],
        tasks: [{ key: "cms_handover", text: "直し方の説明と、管理者の設定（cms-delivery-standard.md §1）。使う人・使う機器で一度試してもらう" }],
      },
    },
    // ---- 値段・アレルギー・支払い・車・予約・掲載 ----
    { id: "price_on", when: { q: c("price_display"), in: ["all", "main"] }, add: { features: [{ key: "price_display", text: `値段の表示（{labels:${c("price_display")}}、値札: {labels:${c("tax")}}）。数字はお店の表からだけ入れる` }] } },
    { id: "price_off", when: { q: c("price_display"), is: "hide" }, add: { not_to_make: [{ key: "no_prices", text: "値段の表示（載せないという答え）" }] } },
    {
      id: "allergy_items",
      when: { q: c("allergy"), is: "show" },
      add: {
        features: [{ key: "allergy_items", text: "品ごとのアレルギーの表示。お店の表からだけ入れる。空欄は「確認中」と出し、「入っていない」と見せない。最後に「心配な方はお店へ」と連絡先" }],
        tasks: [{ key: "allergy_check", text: "アレルギーの表を、入れた人と別の人が 1 品ずつ照合し、お店の確かめた人に見てもらう。直す人と、材料が変わった時の手順も渡す" }],
      },
    },
    {
      id: "allergy_ask",
      when: { q: c("allergy"), is: "store_only" },
      add: {
        features: [{ key: "allergy_ask", text: "「アレルギーが心配な方はお店に聞いてください」の案内と、聞ける連絡先・時間" }],
        not_to_make: [{ key: "no_allergy_table", text: "品ごとのアレルギーの表示、「使っていません」「安心」などの言い切り" }],
      },
    },
    { id: "allergy_none", when: { q: c("allergy"), is: "not_mention" }, add: { conflicts: [{ key: "allergy_none", text: "アレルギーのことを何も書かない、という答え。聞かれた時の案内（お店に聞いてください）だけでも載せるかを、もう一度お客様に聞く" }] } },
    { id: "payment_on", when: { q: c("payment"), has_any: ["cash", "card", "qr", "e_money", "cash_only"] }, add: { features: [{ key: "payment", text: `支払い方法の案内（{labels:${c("payment")}}）。ブランド名やマークは、お店から聞いた物だけ` }] } },
    { id: "parking_on", when: { q: c("parking"), in: ["own", "nearby", "none"] }, add: { features: [{ key: "parking", text: `車で来る人への案内（{labels:${c("parking")}}）` }] } },
    { id: "reserve_on", when: { q: c("booking"), has_any: WAYS }, add: { features: [{ key: "reserve", text: `予約・取り置きの案内（受け方: {labels:${c("booking")}}）。外部のサービスはリンクだけ。決まりは文字で書く` }] } },
    { id: "reserve_off", when: { all: [{ q: c("booking"), has: "none_needed" }, { not: { q: c("booking"), has: "want_system" } }] }, add: { not_to_make: [{ key: "no_reserve", text: "予約・取り置きの入口（受けていないという答え）" }] } },
    { id: "consent_ok", when: { q: c("case_consent"), is: "ok" }, add: { tasks: [{ key: "case_consent", text: "制作事例の掲載の同意（店名・画像・URL など）を契約の書面で取る。お客様の声・制作過程の紹介は任意なので分けて聞く" }] } },
    { id: "recruit", when: { q: c("purpose"), has: "recruit" }, add: { tasks: [{ key: "recruit_facts", text: "働く人の募集を載せたい、という答え。募集の中身（仕事・時間・応募の仕方）は紙で聞いていないので、お客様に聞く" }] } },
    // ---- 食い違い・先に決める事（用事・目的の 1 つずつと、それに答える問いの対応表: docs/design/hearing-system.md §6.1） ----
    { id: "x_consent", when: { q: c("case_consent"), in: ["talk", "no"] }, add: { conflicts: [{ key: "case_consent", text: `制作事例の掲載への答えが「{labels:${c("case_consent")}}」。掲載の同意は実績協力プランの条件。断られたら通常のプランを案内する（オーナー決定 2026-12-29）。迷っている時は、載せる項目を説明して返事を待つ` }] } },
    { id: "x_cms_types", when: { all: [shopUpdates, itemsType, noticeType] }, add: { conflicts: [{ key: "cms_more_than_one", text: `お店が変えたい物が、品の案内（名前・値段・写真・売り切れ）と、お休み・お知らせの両方にある。お店が直せる画面は 1 種類なので、どちらにするか（今の答え: {labels:${c("cms_one")}}）と、残りをどう直すかを先に決める` }] } },
    {
      id: "x_soldout_type",
      when: { all: [{ q: c("change_soldout"), in: CHANGES }, { q: c("soldout_how"), in: ["per_item", "whole_day"] }, shopUpdates, { q: c("cms_one"), is: "notices" }] },
      add: { conflicts: [{ key: "soldout_not_in_cms", text: `売り切れを出したいのに、お店が直す 1 種類は「{labels:${c("cms_one")}}」。このままでは売り切れを直せない` }] },
    },
    {
      id: "x_cms_wrong",
      when: {
        all: [
          shopUpdates,
          {
            any: [
              { all: [{ q: c("cms_one"), is: "items" }, ...allAnswered("change_soldout", "change_items", "change_prices"), { not: itemsType }] },
              ...earlierChoiceWrong,
              { all: [{ q: c("cms_one"), is: "notices" }, ...allAnswered("change_closed", "change_news"), { not: noticeType }] },
            ],
          },
        ],
      },
      add: { conflicts: [{ key: "cms_wrong_type", text: `お店が直す 1 種類に「{labels:${c("cms_one")}}」を選んだが、変わる物の表では、その中によく変わる物・ときどき変わる物が無い。どちらを直せるようにするか（または、直す画面が要るか）を聞き直す` }] },
    },
    {
      id: "x_producer_updates",
      when: { all: [{ q: "common.updater", is: "producer" }, { any: ["change_soldout", "change_closed", "change_items", "change_prices", "change_news"].map((n) => ({ q: c(n), in: OFTEN })) }] },
      add: { conflicts: [{ key: "producer_updates_often", text: "毎日・毎週変わる物があるのに、直すのは制作側に頼む、という答え。公開後の修正は都度の見積もりなので、お店で直すか、変わる物を載せないかを決める" }] },
    },
    { id: "x_price", when: { all: [{ q: c("price_display"), is: "hide" }, { any: [{ q: c("change_prices"), in: CHANGES }, { q: c("errands"), has: "goods" }, { q: c("cms_one"), is: "prices" }] }] }, add: { conflicts: [{ key: "price_hidden", text: "値段は載せない、という答えだが、値段を変える・値段を知りたい用事がある。載せない物を先に確かめる" }] } },
    { id: "x_price_not_shown", when: { all: [{ q: c("price_display"), in: ["all", "main"] }, { q: c("change_prices"), is: "not_shown" }] }, add: { conflicts: [{ key: "price_not_shown", text: `値段は「{labels:${c("price_display")}}」という答えだが、変わる物の表では、値段は「載せない」。載せるのかを聞き直す` }] } },
    { id: "x_items_hidden", when: { all: [{ q: c("change_items"), is: "not_shown" }, { any: [{ q: c(t.items_id), answered: true }, { q: c("errands"), has: "goods" }, { q: c("cms_one"), is: "items" }] }] }, add: { conflicts: [{ key: "items_hidden", text: `載せたい${t.goods}を選んでいる（または、${t.goods}を見に来る人がいる）のに、変わる物の表では、品は「載せない」。載せるのか、季節や新しい物だけ載せないのかを聞き直す` }] } },
    { id: "x_open", when: { all: [{ q: c("change_closed"), is: "not_shown" }, { any: [{ q: c("errands"), has: "open_today" }, { q: c("purpose"), has_any: ["fewer_wasted_trips", "fewer_calls"] }] }] }, add: { conflicts: [{ key: "open_errand", text: "今日やっているかを知りたい人がいる（または「来たのに休み」や、同じことを聞かれる電話を減らしたい）のに、お休みは載せない、という答え。決まった休みだけでも載せるか、どこを見れば分かるかを決める" }] } },
    {
      id: "x_access_address",
      when: {
        any: [
          { all: [{ q: c("errands"), has: "access" }, { q: "common.address_public", in: ["city", "private"] }] },
          { all: [{ any: [{ q: c("purpose"), has: "new_customers" }, { q: c("parking"), in: ["own", "nearby"] }] }, { q: "common.address_public", is: "private" }] },
        ],
      },
      add: { conflicts: [{ key: "access_address", text: `お店まで来てもらう答え（場所を調べる用事、はじめてのお客さま、駐車場の案内のどれか）があるのに、住所は「{labels:common.address_public}」（車の案内: {labels:${c("parking")}}）。どうやって着いてもらうか（電話で聞く、目印だけ書く、住所を載せる）を決める` }] },
    },
    {
      id: "x_soldout_errand",
      when: {
        any: [
          ...(asksSoldout ? [{ all: [{ q: c("errands"), has: "soldout" }, { any: [{ q: c("change_soldout"), in: ["never", "not_shown"] }, { q: c("soldout_how"), is: "note_only" }] }] }] : []),
          { all: [{ q: c("purpose"), has: "fewer_wasted_trips" }, { any: [{ q: c("change_soldout"), is: "not_shown" }, { q: c("soldout_how"), is: "note_only" }] }] },
        ],
      },
      add: { conflicts: [{ key: "soldout_errand", text: `${asksSoldout ? "残っているかを知りたい人がいる（または、" : ""}「来たのに売り切れ」を減らしたい${asksSoldout ? "）" : ""}のに、今の答えでは、売り切れたかどうかがホームページで分からない${asksSoldout ? `（焼き上がりの時間: {labels:${c("bake_show")}}）` : ""}。何を見れば分かるようにするか（時間の目安、電話で聞く、取り置き、など）、知らせないままにするかを決める` }] },
    },
    { id: "x_access_parking", when: { all: [{ q: c("errands"), has: "access" }, { q: c("parking"), is: "not_mention" }] }, add: { conflicts: [{ key: "access_parking", text: "車を停める所を調べに来る人がいるのに、車のことは載せない、という答え。「駐車場はありません」だけでも書くかを聞く" }] } },
    { id: "x_tax", when: { q: c("tax"), is: "excluded_now" }, add: { conflicts: [{ key: "tax_excluded", text: "お店の値札が税抜きだけ。ホームページには税込みの値段が要るので、税込みの表をもらう（制作側で計算して載せない）" }] } },
    { id: "x_allergy", when: { all: [{ q: c("errands"), has: "allergy" }, { not: { q: c("allergy"), is: "show" } }] }, add: { conflicts: [{ key: "allergy_errand", text: `アレルギーを調べに来る人がいるのに、品ごとには載せない（今の答え: {labels:${c("allergy")}}）。どこへ・いつ聞けばよいかで用事が終わるようにするか、載せるかを決める` }] } },
    { id: "x_reserve", when: { all: [{ q: c("errands"), has: "reserve" }, noBooking] }, add: { conflicts: [{ key: "reserve_errand", text: "予約したい人が多いのに、予約は受けていない、という答え。受けていないと書くか、受け方を決める" }] } },
    { id: "x_orders", when: { all: [{ q: c("purpose"), has: "more_orders" }, noBooking, { not: { q: c("booking"), has: "want_system" } }, { not: { q: c("errands"), has: "reserve" } }, ...(t.other_orders ? [t.other_orders] : [])] }, add: { conflicts: [{ key: "orders_purpose", text: "予約や注文を増やしたいのに、今はどちらも受けていない、という答え。これから受けるなら受け方を、受けないなら「増やしたい」の中身（来店など）を決める" }] } },
    { id: "x_booking_system", when: { q: c("booking"), has: "want_system" }, add: { conflicts: [{ key: "booking_system", text: "ホームページの中で予約を受けたい、という希望。公開頁の範囲に書いていないので、できる・できないと費用をオーナーが別に答える（今の受け方の案内と、外部のサービスへのリンクは作れる）" }] } },
    { id: "x_reserve_tel", when: { all: [{ q: c("booking"), has: "phone" }, { q: "common.contact_channels", answered: true }, { not: { q: "common.contact_channels", has: "tel" } }] }, add: { conflicts: [{ key: "reserve_tel", text: "予約は電話で受けるのに、連絡の方法に電話が無い。電話を載せてよいかを聞く" }] } },
    { id: "x_reserve_line", when: { all: [{ q: c("booking"), has: "line" }, { any: [{ q: "common.line_account", is: "none" }, contactWithout("line")] }] }, add: { conflicts: [{ key: "reserve_line", text: "予約は LINE で受けるのに、お店の LINE が無い、または連絡の方法に LINE が無い（LINE公式アカウント: {labels:common.line_account}、連絡の方法: {labels:common.contact_channels}）。どの LINE で受けているか、載せてよいかを聞く" }] } },
    { id: "x_contact_line", when: { all: [{ q: "common.contact_channels", has: "line" }, { q: "common.line_account", is: "none" }] }, add: { conflicts: [{ key: "contact_line", text: "連絡の方法に LINE があるのに、LINE公式アカウントは「ない（使わない）」。作るのか、LINE を外すのかを聞く" }] } },
    { id: "x_told_line", when: { all: [{ q: c("told_where"), has: "line" }, { q: "common.line_account", is: "none" }] }, add: { conflicts: [{ key: "told_line", text: "今のお知らせは LINE で出しているのに、LINE公式アカウントは「ない（使わない）」。どの LINE か、ホームページからつなぐかを決める" }] } },
    { id: "x_told_sns", when: { all: [{ any: [{ q: c("told_where"), has_any: ["instagram", "other_sns"] }, { q: c("booking"), has: "instagram" }] }, { q: "common.existing_site", is: "none" }] }, add: { conflicts: [{ key: "told_sns", text: "お知らせや予約に Instagram などの SNS を使っているのに、ホームページも SNS も「ない」という答え。お店のアカウントがあるかを確かめ、ホームページからつなぐかを決める" }] } },
    { id: "x_no_photos", when: { all: [{ q: c("photo_have"), has: "none" }, { not: { q: c("photo_have"), has_any: ["own", "pro", "customers", "will_take"] } }] }, add: { conflicts: [{ key: "no_photos", text: "使える写真が無く、撮る予定も無い。だれが撮るか、写真なしで作るかを先に決める（撮影は料金に含まれない）" }] } },
    { id: "x_photo_ok_none", when: { all: [{ q: c("photo_ok"), has: "none" }, { q: c("photo_have"), has_any: ["own", "pro", "customers", "will_take"] }] }, add: { conflicts: [{ key: "photo_ok_none", text: `写真の用意は「{labels:${c("photo_have")}}」なのに、写ってよいものは「どれも無い」、という答え。写真を載せないのか、載せてよい物があるのかを聞き直す` }] } },
    { id: "x_illustration", when: { all: [{ q: c("illustration"), is: "no" }, { q: c("photo_have"), has: "none" }, { not: { q: c("photo_have"), has: "will_take" } }] }, add: { conflicts: [{ key: "no_photo_no_picture", text: "写真は無いが、絵も使いたくない、という答え。文字だけで作るか、撮るかを決める" }] } },
    { id: "x_season", when: { all: [{ q: c(t.items_id), has: "seasonal" }, { q: c("change_items"), is: "never" }] }, add: { conflicts: [{ key: "season_not_changed", text: "季節の品を載せたいのに、品はほとんど変わらない、という答え。季節が終わった品をだれが消すかを決める" }] } },
    ...t.rules,
    // asked for something that needs an order in advance, while no order is taken
    ...t.needs_order.map((n): Rule => ({ id: `x_${n.key}`, when: { all: [{ q: c(n.q), has: n.value }, noBooking] }, add: { conflicts: [{ key: n.key, text: `${n.what}のに、予約は「受けていない」という答え。どうやってたのんでもらうか、載せないかを聞き直す` }] } })),
  ];

  const brief: BriefDef = {
    errands_q: id("errands"),
    errands: t.errands.map((e) => ({ value: e.value, done_when: e.done_when, needs: e.needs.map((n) => (n.startsWith("common.") ? n : id(n))) })),
    quotes: [id("only_here"), id("asked_words"), id("avoid"), "common.target", "common.site_problems"],
    frame: [
      "頁の数・分け方・並び・見せ方は、ここでは決めていない。用事（§0.4）と、この店だけの物（§0.3）から制作担当が決める。ほかの店の形を写して始めない。",
      "範囲は公開頁のとおり（実績協力プランの場合）: 1〜5ページ程度（ご相談で決定）、1種類の情報を更新できるCMS付き、修正は2回まで。どのプランかと正式な範囲は契約の書面が優先。",
      "この指示書は約束ではない。料金・日程・範囲をここから読み取ってお客様に伝えない。",
    ],
  };
  return {
    schema: "sr_hearing_bank_v1",
    trade: t.trade,
    label: t.label,
    ledger_trade: t.ledger_trade,
    version: "2026-12-29.1",
    questions: questions,
    rules,
    sitemap: [],
    common: {
      // asked in the trade's own words above, or not a food shop's matter (実績・スタッフ紹介・写真の見積もり)
      omit_questions: ["common.purpose", "common.staff_faces", "common.customer_voice", "common.price_display", "common.tax_notation", "common.line_use", "common.line_setup", "common.update_items", "common.update_frequency"],
      omit_rules: ["base", "price_shown", "price_factors", "staff_photos", "voices", "cms", "cms_news", "cms_prices", "cms_faq"],
      // no fixed skeleton
      omit_sitemap: ["top", "shop", "contact", "news"],
      must: ["common.target", "common.existing_site", "common.contact_channels", "common.address_public", "common.updater", "common.hours"],
    },
    brief,
  };
}

const OPEN = { value: "open_today", label: "今日やっているか・何時までか", done_when: "今日開いているか、閉まる時刻、次の休みが分かる", needs: ["common.hours", "change_closed"] };
const ACCESS = { value: "access", label: "場所・行き方・車を停める所", done_when: "地図を開け、車・歩きのどちらでも着ける。停める所の有無が分かる", needs: ["shop_facts", "common.address_public", "parking", "parking_detail"] };
const ALLERGY = { value: "allergy", label: "アレルギー・使っている材料", done_when: "食べられるか、またはお店のどこへ聞けばよいかが分かる", needs: ["allergy", "allergy_checker", "allergy_table"] };
const OTHER = { value: "other", label: "そのほか（上の「よく聞かれること」に書く）", done_when: "お客様の言葉（§0.3 のよく聞かれること）を読んで、制作担当がお客様と決める", needs: ["asked_words"] };

export const BAKERY_PACK = foodPack({
  trade: "bakery",
  label: "パン屋",
  ledger_trade: "bakery",
  needs_order: [{ q: "errands", value: "bulk", key: "bulk_errand", what: "手みやげ・まとめ買いをたのみたい人がいる" }],
  goods: "パン",
  items_id: "items",
  groups: [
    { value: "bread", label: "食事パン（食パン・ハードなど）" },
    { value: "sweet", label: "菓子パン" },
    { value: "sandwich", label: "サンドイッチ" },
    { value: "savory", label: "惣菜パン" },
    { value: "baked", label: "焼き菓子" },
    { value: "gift", label: "贈り物・詰め合わせ" },
    { value: "seasonal", label: "季節のパン" },
  ],
  errands: [
    OPEN,
    { value: "soldout", label: "まだ残っているか・何時に行けば買えるか", done_when: "今から行って買えそうかを自分で決められる", needs: ["change_soldout", "soldout_how", "bake_show", "bake_times"] },
    { value: "goods", label: "どんなパンがあるか・いくらか", done_when: "食べたい物が見つかり、値段の出し方が分かる", needs: ["items", "goods_list", "price_display", "tax"] },
    { value: "reserve", label: "取り置き・予約をしたい", done_when: "受け方と決まりが分かり、連絡を始められる", needs: ["booking", "reserve_rules", "common.contact_channels"] },
    ACCESS,
    ALLERGY,
    { value: "bulk", label: "手みやげ・まとめて買いたい", done_when: "たのめるか、いつまでに言えばよいかが分かる", needs: ["reserve_rules", "goods_list"] },
    OTHER,
  ],
  first: [
    {
      id: "bakery.bake_show",
      phase: "first_meeting",
      area: "structure",
      topic: "content",
      must: true,
      kind: "single",
      prompt: "焼き上がりの時間は載せますか",
      options: [
        { value: "per_item", label: "パンごとの時間を載せる" },
        { value: "rough", label: "「朝いちばん」「昼すぎ」くらいの目安を載せる" },
        { value: "no", label: "載せない" },
      ],
    },
  ],
  later: [
    {
      id: "bakery.bake_times",
      phase: "later_collection",
      area: "facts",
      topic: "content",
      must: true,
      kind: "text",
      lines: 2,
      when: { q: "bakery.bake_show", in: ["per_item", "rough"] },
      when_text: "焼き上がりを載せるお店だけ",
      prompt: "焼き上がりの時間（パンの名前と、だいたいの時間）",
      ask: "焼き上がりの時間（パンのお名前と、だいたいの時間）",
    },
    {
      id: "bakery.keeping",
      phase: "later_collection",
      area: "facts",
      topic: "content",
      kind: "text",
      lines: 1,
      prompt: "おいしく食べる保存のしかた・温め方（お店でいつも伝えていること）",
      ask: "保存のしかた・温め方（いつもお客さまにお伝えしていること）",
    },
  ],
  rules: [
    { id: "bake_on", when: { q: "bakery.bake_show", in: ["per_item", "rough"] }, add: { features: [{ key: "bake_times", text: "焼き上がりの案内（{labels:bakery.bake_show}）。目安だと分かるように書く" }] } },
    { id: "bake_off", when: { q: "bakery.bake_show", is: "no" }, add: { not_to_make: [{ key: "no_bake_times", text: "焼き上がりの時間（載せないという答え）" }] } },
  ],
});

export const SWEETS_PACK = foodPack({
  trade: "sweets",
  label: "焼菓子店・菓子店",
  ledger_trade: "baked_goods",
  other_orders: { q: "sweets.shipping", is: "no" },
  needs_order: [{ q: "items", value: "order_made", key: "order_made", what: "「注文で作るお菓子」を載せたい" }],
  goods: "お菓子",
  items_id: "items",
  groups: [
    { value: "baked", label: "焼き菓子" },
    { value: "fresh", label: "生のケーキ" },
    { value: "assort", label: "詰め合わせ・箱" },
    { value: "order_made", label: "注文で作るお菓子" },
    { value: "seasonal", label: "季節のお菓子" },
    { value: "drink", label: "飲み物" },
  ],
  errands: [
    OPEN,
    { value: "goods", label: "どんなお菓子があるか・いくらか", done_when: "欲しい物が見つかり、値段の出し方が分かる", needs: ["items", "goods_list", "price_display", "tax"] },
    { value: "gift", label: "手みやげ・贈り物を選びたい", done_when: "予算と人数に合う物、箱やのし、日持ちが分かる", needs: ["gift", "goods_list", "keep_days"] },
    { value: "reserve", label: "予約・誕生日などの注文をしたい", done_when: "たのめる物・いつまでに言うか・受け方が分かり、連絡を始められる", needs: ["booking", "reserve_rules", "common.contact_channels"] },
    { value: "shipping", label: "送ってもらいたい", done_when: "送れるか、どこからたのむかが分かる", needs: ["shipping", "shipping_rules"] },
    { value: "keep", label: "日持ち・保存のしかた", done_when: "渡す日まで持つかが分かる", needs: ["keep_days"] },
    ACCESS,
    ALLERGY,
    OTHER,
  ],
  first: [
    {
      id: "sweets.gift",
      phase: "first_meeting",
      area: "structure",
      topic: "menu_or_services",
      must: true,
      kind: "multi",
      prompt: "贈り物のことで、載せるものはどれですか",
      options: [
        { value: "box", label: "箱・詰め合わせ" },
        { value: "noshi", label: "のし" },
        { value: "bag", label: "手さげ袋・包み紙" },
        { value: "message", label: "名入れ・メッセージ" },
        { value: "none", label: "贈り物のことは載せない", alone: true },
      ],
    },
    {
      id: "sweets.shipping",
      phase: "first_meeting",
      area: "structure",
      topic: "other",
      must: true,
      kind: "single",
      prompt: "お菓子を送ること（発送・通販）はしていますか",
      help: "ホームページの中で売る仕組み（決済つき）は、公開頁の範囲に書いていない。その場で「できます」と言わない。",
      options: [
        { value: "own_order", label: "電話やお店で受けて送る" },
        { value: "service", label: "外部の通販サイトがある" },
        { value: "want_shop", label: "ホームページの中で売りたい" },
        { value: "no", label: "していない" },
      ],
    },
  ],
  later: [
    {
      id: "sweets.keep_days",
      phase: "later_collection",
      area: "facts",
      topic: "content",
      must: true,
      kind: "text",
      lines: 2,
      prompt: "お菓子ごとの日持ちと、保存のしかた（お店の表示のとおり）",
      ask: "お菓子ごとの日持ちと保存のしかた（お店の表示のとおり）",
    },
    {
      id: "sweets.shipping_rules",
      phase: "later_collection",
      area: "facts",
      topic: "content",
      must: true,
      kind: "text",
      lines: 2,
      when: { q: "sweets.shipping", in: ["own_order", "service"] },
      when_text: "発送をするお店だけ",
      prompt: "発送のこと（送れるお菓子・送れる地域・送料の決まり・通販サイトのアドレス）",
      ask: "発送について、送れるお菓子・地域・送料の決まり・通販サイトのアドレス",
    },
  ],
  rules: [
    { id: "gift_on", when: { q: "sweets.gift", has_any: ["box", "noshi", "bag", "message"] }, add: { features: [{ key: "gift", text: "贈り物の案内（{labels:sweets.gift}）" }] } },
    { id: "ship_on", when: { q: "sweets.shipping", in: ["own_order", "service"] }, add: { features: [{ key: "shipping", text: "発送の案内（{labels:sweets.shipping}）。外部の通販はリンクだけ" }] } },
    { id: "ship_off", when: { q: "sweets.shipping", is: "no" }, add: { not_to_make: [{ key: "no_shipping", text: "発送・通販の案内（していないという答え。「送れません」と書くかはお客様に聞く）" }] } },
    { id: "x_shop", when: { q: "sweets.shipping", is: "want_shop" }, add: { conflicts: [{ key: "want_shop", text: "ホームページの中で売りたい、という希望。公開頁の範囲に書いていないので、できる・できないと費用をオーナーが別に答える。通販にはお店側の表示（特定商取引法）も要る" }] } },
    { id: "x_ship_errand", when: { all: [{ q: "sweets.errands", has: "shipping" }, { q: "sweets.shipping", is: "no" }] }, add: { conflicts: [{ key: "ship_errand", text: "送ってほしい人が多いのに、発送はしていない、という答え。「送れません」と書いて用事を終わらせるかを決める" }] } },
    { id: "x_gift_errand", when: { all: [{ q: "sweets.errands", has: "gift" }, { q: "sweets.gift", has: "none" }] }, add: { conflicts: [{ key: "gift_errand", text: "贈り物を選びたい人が多いのに、贈り物のことは載せない、という答え。もう一度聞く" }] } },
  ],
});

export const CAFE_PACK = foodPack({
  trade: "cafe",
  label: "カフェ・喫茶店",
  ledger_trade: "cafe",
  needs_order: [{ q: "seat_topics", value: "charter", key: "seat_charter", what: "席のことで「貸し切り」を載せたい" }],
  goods: "メニュー",
  items_id: "menu_types",
  groups: [
    { value: "drink", label: "飲み物" },
    { value: "food", label: "食事" },
    { value: "lunch", label: "ランチ" },
    { value: "dessert", label: "デザート" },
    { value: "beans", label: "豆・お店の物の販売" },
    { value: "seasonal", label: "季節のメニュー" },
  ],
  errands: [
    { ...OPEN, label: "今日やっているか・何時まで注文できるか", done_when: "今日開いているか、最後の注文の時刻、次の休みが分かる" },
    { value: "goods", label: "何が食べられるか・飲めるか・いくらか", done_when: "食べたい物が見つかり、値段の出し方と、出している時間帯が分かる", needs: ["menu_types", "goods_list", "price_display", "tax"] },
    { value: "seats", label: "座れるか・どんな席か", done_when: "自分の人数と過ごし方で入れそうかが分かる", needs: ["seat_topics", "seats_detail"] },
    { value: "together", label: "子ども・ペットと一緒に入れるか", done_when: "入れるかどうかと、条件が分かる", needs: ["seat_topics", "seats_detail"] },
    { value: "reserve", label: "席の予約・貸し切りをしたい", done_when: "受け方と決まりが分かり、連絡を始められる", needs: ["booking", "reserve_rules", "common.contact_channels"] },
    { value: "takeout", label: "持ち帰りたい", done_when: "持ち帰れる物と、たのみ方が分かる", needs: ["takeout", "goods_list"] },
    ACCESS,
    ALLERGY,
    OTHER,
  ],
  first: [
    {
      id: "cafe.takeout",
      phase: "first_meeting",
      area: "structure",
      topic: "menu_or_services",
      must: true,
      kind: "single",
      prompt: "持ち帰りはできますか",
      options: [
        { value: "yes", label: "できる" },
        { value: "some", label: "一部だけできる" },
        { value: "no", label: "できない" },
      ],
    },
    {
      id: "cafe.seat_topics",
      phase: "first_meeting",
      area: "structure",
      topic: "content",
      must: true,
      kind: "multi",
      prompt: "席のことで、載せるものはどれですか（できる・できないの両方を書けます）",
      options: [
        { value: "number", label: "席の数" },
        { value: "alone", label: "一人で入れるか" },
        { value: "kids", label: "子ども・ベビーカー" },
        { value: "pets", label: "ペット" },
        { value: "wifi", label: "仕事・勉強、電源、Wi-Fi" },
        { value: "nosmoke", label: "たばこ" },
        { value: "charter", label: "貸し切り" },
        { value: "none", label: "席のことは載せない", alone: true },
      ],
    },
  ],
  later: [
    {
      id: "cafe.time_slots",
      phase: "later_collection",
      area: "facts",
      topic: "hours_access",
      must: true,
      kind: "text",
      lines: 2,
      prompt: "最後の注文の時間と、朝・昼など時間で変わるメニュー（無ければ「無い」）",
      ask: "最後のご注文の時間と、朝・昼など時間で変わるメニュー（無い場合はそのままお知らせください）",
    },
    {
      id: "cafe.seats_detail",
      phase: "later_collection",
      area: "facts",
      topic: "content",
      must: true,
      kind: "text",
      lines: 2,
      when: { q: "cafe.seat_topics", has_any: ["number", "alone", "kids", "pets", "wifi", "nosmoke", "charter"] },
      when_text: "席のことを載せるお店だけ",
      prompt: "選んだ席のことの中身（席の数、できること・できないこと・お願いしたいこと）",
      ask: "お席について、席の数と、できること・できないこと・お願いしたいこと",
    },
  ],
  rules: [
    { id: "seats_on", when: { q: "cafe.seat_topics", has_any: ["number", "alone", "kids", "pets", "wifi", "nosmoke", "charter"] }, add: { features: [{ key: "seats", text: "席の案内（{labels:cafe.seat_topics}）。できないことも、やわらかく文字で書く" }] } },
    { id: "seats_off", when: { q: "cafe.seat_topics", has: "none" }, add: { not_to_make: [{ key: "no_seats", text: "席の案内・空席の表示（載せないという答え）" }] } },
    { id: "cafe_slots", add: { features: [{ key: "last_order", text: "閉店の時刻と、最後の注文の時刻を分けて出す（届いた事実だけ）" }] } },
    { id: "x_seats", when: { all: [{ q: "cafe.errands", has_any: ["seats", "together"] }, { q: "cafe.seat_topics", has: "none" }] }, add: { conflicts: [{ key: "seats_errand", text: "席や、子ども・ペットのことを知りたい人が多いのに、席のことは載せない、という答え。もう一度聞く" }] } },
    { id: "x_seats_topics", when: { all: [{ q: "cafe.errands", has: "seats" }, { q: "cafe.seat_topics", answered: true }, { not: { q: "cafe.seat_topics", has_any: ["number", "alone", "wifi", "none"] } }] }, add: { conflicts: [{ key: "seats_topics", text: "座れるか・どんな席かを知りたい人がいるのに、席で載せる物（{labels:cafe.seat_topics}）に、席の数・一人で入れるか・仕事や勉強のどれも無い。どこまで載せるかを決める" }] } },
    { id: "x_together_topics", when: { all: [{ q: "cafe.errands", has: "together" }, { q: "cafe.seat_topics", answered: true }, { not: { q: "cafe.seat_topics", has_any: ["kids", "pets", "none"] } }] }, add: { conflicts: [{ key: "together_topics", text: "子ども・ペットと一緒に入れるかを知りたい人がいるのに、席で載せる物（{labels:cafe.seat_topics}）に、子どももペットも無い。できる・できないを載せるか、お店に聞いてもらうかを決める" }] } },
    { id: "takeout_on", when: { q: "cafe.takeout", in: ["yes", "some"] }, add: { features: [{ key: "takeout", text: "持ち帰りの案内（{labels:cafe.takeout}）。できる物が分かるように" }] } },
    { id: "x_takeout", when: { all: [{ q: "cafe.errands", has: "takeout" }, { q: "cafe.takeout", is: "no" }] }, add: { conflicts: [{ key: "takeout_errand", text: "持ち帰りたい人が多いのに、持ち帰りはできない、という答え。「できません」と書いて用事を終わらせるかを決める" }] } },
  ],
});
