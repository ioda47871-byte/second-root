/**
 * Hands the answers taken in person to the customer chat (SR6, the customer's own phone), so nothing is typed twice.
 * Pure. SR6 runs on the same question engine; its question ids are rn.* (common), bakery.* / cafe.* / general.*.
 *
 *   - Only an answer that means the SAME in both is converted. Anything close-but-different goes to `ask_again` with why.
 *   - This module confirms nothing. On the SR6 side the answers must be entered as `derived` with a basis (対面で聞いた答え),
 *     so the customer sees them in the summary and the confirmation makes them 確定. Entered as the operator's note they
 *     stay 提案 even after the customer confirms (tried on SR6 v6.11.5's core).
 *   - 未定, hidden and revived answers are never handed over.
 */
import { clashOf, questionById, questionStates } from "./engine";
import type { AnswerValue, Bank, HearingRecord } from "./schema";

export const PREFILL_SCHEMA = "sr_intake_prefill_v1";
/** Our trade → SR6's trade pack. SR6 has no 焼菓子店 pack yet: its general pack is used. */
export const INTAKE_TRADE: Record<string, "bakery" | "cafe" | "general"> = { bakery: "bakery", cafe: "cafe", sweets: "general" };

export type PrefillAnswer = { question_id: string; value: string | string[]; from: string[]; status: "confirmed" | "producer_proposal" | "unconfirmed"; dropped?: string[] };
export type Prefill = {
  schema: typeof PREFILL_SCHEMA;
  case_id: string;
  fictional: boolean;
  hearing_revision: number;
  intake_trade: "bakery" | "cafe" | "general";
  answers: PrefillAnswer[];
  ask_again: { question_id: string; why: string }[];
  /** Answers SR6 has no question for: they stay in the production spec (spec.md). */
  stays_in_spec: string[];
};

type Get = (name: string) => AnswerValue | undefined;
type Out = { value: string | string[]; dropped?: string[] } | { ask: string };
/** `from`: our question names (without the trade prefix unless common.*). */
export type MapRow = { to: string; from: string[]; trades?: string[]; how: string; /** Looked at to decide, but not handed over (it stays in the spec). */ looks_at?: string[]; convert: (get: Get) => Out };

const list = (v: AnswerValue | undefined): string[] => (Array.isArray(v) ? v : typeof v === "string" ? [v] : []);
const NOT_ASKED = "まだ聞けていない";
const pick = (v: AnswerValue | undefined, table: Record<string, string>): Out => {
  const chosen = list(v);
  if (!chosen.length) return { ask: NOT_ASKED };
  const value = [...new Set(chosen.flatMap((x) => (table[x] ? [table[x]] : [])))];
  const dropped = chosen.filter((x) => !table[x]);
  return value.length ? { value, ...(dropped.length ? { dropped } : {}) } : { ask: `同じ意味の選択肢が無い（${chosen.join("・")}）` };
};
const one = (v: AnswerValue | undefined, table: Record<string, string>, why: string): Out => (v === undefined || v === null ? { ask: NOT_ASKED } : typeof v === "string" && table[v] ? { value: table[v] } : { ask: why });
const same = (...values: string[]) => Object.fromEntries(values.map((v) => [v, v]));

export const INTAKE_MAP: MapRow[] = [
  {
    to: "rn.contact_method",
    from: ["common.contact_channels"],
    how: "電話・フォーム・LINE・メールは同じ。「来店のみ」は渡さない",
    convert: (g) => pick(g("common.contact_channels"), { tel: "phone", form: "form", line: "line", email: "email" }),
  },
  {
    to: "rn.booking",
    from: ["booking"],
    how: "電話（と店頭）だけ → 電話、外の予約サービスだけ → 外部、受けていない、サイトの中で予約したい。まざった答え（受けていない＋サイトで受けたい、を含む）は聞き直す",
    convert: (g) => {
      const v = list(g("booking"));
      if (!v.length) return { ask: NOT_ASKED };
      if (v.includes("none_needed") && v.length > 1) return { ask: "「受けていない」と、ホームページの中で予約を受けたい希望の両方がある。範囲に書いていない事なので、どうするかを先に聞く" };
      if (v.includes("want_system")) return { value: "want_system", ...(v.length > 1 ? { dropped: v.filter((x) => x !== "want_system") } : {}) };
      if (v.length === 1 && ["external", "none_needed"].includes(v[0])) return { value: v[0] };
      if (v.includes("phone") && v.every((x) => x === "phone" || x === "in_shop")) return { value: "phone_only", ...(v.length > 1 ? { dropped: ["in_shop"] } : {}) };
      return { ask: "SR6 は受け方を1つだけ選ぶ。いくつかある受け方（LINE・Instagram など）は1つにできない" };
    },
  },
  { to: "rn.price_display", from: ["price_display"], how: "「載せない」だけ同じ。載せる場合は「今と同じ／新しくする」を SR6 で聞く", convert: (g) => one(g("price_display"), { hide: "hide" }, "載せることは決まり。今のサイトの値段のままか、新しくするかは聞いていない") },
  { to: "rn.news", from: ["change_news", "common.existing_site"], how: "今ホームページが無く、お知らせを変えたい → ほしい。ほかは聞き直す", convert: (g) => (["daily", "weekly", "sometimes"].includes(String(g("change_news"))) && ["none", "sns_only"].includes(String(g("common.existing_site"))) ? { value: "want" } : { ask: "今の欄を残すか・なくすかは聞いていない" }) },
  { to: "rn.updater", from: ["common.updater"], how: "お店が自分で → 自分で、制作側に頼む → 頼みたい。「両方」は聞き直す", convert: (g) => one(g("common.updater"), { shop: "self", producer: "ask" }, "「両方」は SR6 に無い") },
  {
    to: "rn.update_items",
    from: ["cms_one", "common.updater"],
    looks_at: ["change_closed", "change_news", "change_items", "change_prices", "price_display"],
    how: "1種類に選んだ物だけを渡す（品 → メニュー・商品、お休み・お知らせ → 営業時間・休み＋お知らせ）。「載せない」物は渡さない",
    convert: (g) => {
      if (g("common.updater") !== "shop") return { ask: "お店が自分で直す、と決まったときだけの質問" };
      const v = g("cms_one");
      const shown = (q: string) => g(q) !== "not_shown";
      if (v === "notices") {
        const value = [...(shown("change_closed") ? ["hours"] : []), ...(shown("change_news") ? ["news"] : [])];
        return value.length ? { value } : { ask: "お休み・お知らせを選んだが、どちらも載せない、という答え" };
      }
      if (v === "items" && !shown("change_items")) return { ask: "品の案内を選んだが、品は載せない、という答え" };
      // 値段: an earlier version's choice
      if (v === "prices" && (!shown("change_prices") || g("price_display") === "hide")) return { ask: "値段を選んだが、値段は載せない、という答え" };
      return pick(v, { items: "menu", prices: "menu" });
    },
  },
  { to: "rn.domain", from: ["common.keep_from_site"], how: "残したい物に「アドレス」がある → そのまま使う", convert: (g) => (list(g("common.keep_from_site")).includes("domain") ? { value: "keep" } : { ask: "今のアドレスを使い続けるかを聞いていない（今ホームページが無い店では要らない質問）" }) },
  { to: "rn.domain_owner", from: ["common.site_admin"], how: "お店／制作会社など／分からない は同じ", convert: (g) => one(g("common.site_admin"), { shop: "self", vendor: "previous_vendor", unknown: "unknown" }, NOT_ASKED) },
  { to: "rn.logo", from: ["common.logo"], how: "無い → 無い、データがある → 送る。紙だけは聞き直す", convert: (g) => one(g("common.logo"), { none: "none", has_data: "send_new" }, "看板・紙だけ。作り直すかどうかは別の相談") },
  {
    to: "rn.wish_free",
    from: ["only_here", "avoid", "common.site_problems"],
    how: "お客様の言葉をそのまま並べる（言い換えない）",
    convert: (g) => {
      const parts = ([["このお店だけの物・こと", "only_here"], ["載せたくないこと", "avoid"], ["今困っていること", "common.site_problems"]] as const).flatMap(([t, k]) => (typeof g(k) === "string" ? [`${t}: ${g(k)}`] : []));
      const text = parts.join("\n");
      if (!text) return { ask: NOT_ASKED };
      return text.length <= 1000 ? { value: text } : { ask: "1000字を超えるので、そのままでは渡せない（制作指示書で読む）" };
    },
  },
  { to: "bakery.items", from: ["items"], trades: ["bakery"], how: "同じ名前・同じ値。惣菜パン・季節・そのほかは SR6 に無い", convert: (g) => pick(g("items"), same("bread", "sweet", "sandwich", "baked", "gift")) },
  { to: "bakery.daily_change", from: ["change_items"], trades: ["bakery"], how: "毎日・毎週 → 変わる、ほとんど変わらない → だいたい同じ。「ときどき」「載せない」は聞き直す", convert: (g) => one(g("change_items"), { daily: "changes", weekly: "changes", never: "fixed" }, g("change_items") === "sometimes" ? "「ときどき変わる」は、SR6 の「変わる」「だいたい同じ」のどちらとも言えない" : "載せない、という答え") },
  { to: "bakery.allergy", from: ["allergy"], trades: ["bakery"], how: "同じ名前・同じ値。「何も書かない」は聞き直す", convert: (g) => one(g("allergy"), same("show", "store_only"), "「何も書かない」は SR6 に無い") },
  { to: "cafe.menu_types", from: ["menu_types"], trades: ["cafe"], how: "同じ名前・同じ値。豆・季節・そのほかは SR6 に無い", convert: (g) => pick(g("menu_types"), same("drink", "food", "dessert", "lunch")) },
  { to: "cafe.takeout", from: ["takeout"], trades: ["cafe"], how: "同じ名前・同じ値", convert: (g) => one(g("takeout"), same("yes", "some", "no"), NOT_ASKED) },
  { to: "cafe.seats", from: ["seat_topics"], trades: ["cafe"], how: "渡さない。こちらは「載せる話題」、SR6 は「できること」", convert: () => ({ ask: "こちらで聞いたのは載せる話題だけ。子ども連れ・ペットなどが「できる」とは限らない" }) },
  { to: "general.offer_kind", from: ["items"], trades: ["sweets"], how: "載せるお菓子がある → 品物を作る・売る", convert: (g) => (list(g("items")).length ? { value: "goods" } : { ask: NOT_ASKED }) },
  { to: "general.price_list", from: ["price_display"], trades: ["sweets"], how: "ぜんぶ・おもな品だけ は同じ値。「載せない」は聞き直す（店頭で案内するかは別）", convert: (g) => one(g("price_display"), same("all", "main"), "載せないことは決まり。店頭・電話で案内するかは聞いていない") },
];

/** SR6 questions we never ask in person; the customer answers them on the phone. */
export const INTAKE_ONLY: { to: string; why: string; trades?: string[] }[] = [
  { to: "general.unique", why: "この店だけの物を載せるかどうか（言葉は rn.wish_free で渡る）", trades: ["sweets"] },
  { to: "general.order_way", why: "注文の受け方（SR6 の選び方がちがう）", trades: ["sweets"] },
  { to: "rn.purpose", why: "ホームページを新しくしたい理由（作り直しの店だけの質問）" },
  { to: "rn.keep_pages", why: "今のサイトのページ構成をどうするか" },
  { to: "rn.page_count_wish", why: "ページ数の希望（対面では聞かず、用事から決める）" },
  { to: "rn.design_taste", why: "見た目の雰囲気" },
  { to: "rn.mail_on_domain", why: "お店のアドレスのメール" },
  { to: "rn.photos", why: "写真を今のまま使うか、替えるか（写真そのものは SR6 で受け取る）" },
];

export function buildPrefill(bank: Bank, record: HearingRecord): Prefill {
  const intake_trade = INTAKE_TRADE[bank.trade];
  if (!intake_trade) throw new Error(`INTAKE_TRADE_UNKNOWN: ${bank.trade}`);
  const full = (n: string) => (n.startsWith("common.") ? n : `${bank.trade}.${n}`);
  const usable = new Map(questionStates(bank, record).filter((s) => s.visible && !s.revived && s.answer && s.answer.value !== null).map((s) => [s.question.id, s.answer!]));
  const clashes = (n: string) => usable.has(full(n)) && clashOf(questionById(bank, full(n))!, usable.get(full(n))!.value) !== null;
  const get: Get = (n) => usable.get(full(n))?.value;
  const answers: PrefillAnswer[] = [];
  const ask_again: Prefill["ask_again"] = [];
  const handed = new Set<string>();
  for (const row of INTAKE_MAP) {
    if (row.trades && !row.trades.includes(bank.trade)) continue;
    const r: Out = row.from.some(clashes) ? { ask: "一緒には選べない印が付いている（制作指示書の「先に決める事」）。聞き直す" } : row.convert(get);
    if ("ask" in r) {
      ask_again.push({ question_id: row.to, why: r.ask });
      continue;
    }
    const from = row.from.map(full).filter((id) => usable.has(id));
    const st = from.map((id) => usable.get(id)!.status);
    const status = st.every((x) => x === "confirmed") ? "confirmed" : st.includes("unconfirmed") ? "unconfirmed" : "producer_proposal";
    answers.push({ question_id: row.to, value: r.value, from, status, ...(r.dropped?.length ? { dropped: r.dropped } : {}) });
    from.forEach((id) => handed.add(id));
  }
  ask_again.push(...INTAKE_ONLY.filter((x) => !x.trades || x.trades.includes(bank.trade)).map((x) => ({ question_id: x.to, why: x.why })));
  return { schema: PREFILL_SCHEMA, case_id: record.case_id, fictional: record.fictional, hearing_revision: record.revision, intake_trade, answers, ask_again, stays_in_spec: [...usable.keys()].filter((id) => !handed.has(id)) };
}
