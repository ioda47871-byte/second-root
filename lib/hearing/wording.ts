/**
 * Wording that customer-facing text (the material-request message, and every `ask` in the banks) must never contain:
 * amounts, price incentives, promises and deadlines. The owner decides price and terms; a material request promises
 * nothing. A guard (word lists), not a proof: the owner reads every message before it is sent.
 */
const KANJI_NUM = "[〇一二三四五六七八九十百千万億]";
const NUM = "[0-9０-９]";

export const FORBIDDEN_CUSTOMER_WORDING: { code: string; re: RegExp }[] = [
  { code: "AMOUNT", re: new RegExp(`${NUM}[0-9０-９,，.．]*\\s*(円|万|千円)|${KANJI_NUM}+\\s*(円|万円)|[¥￥]`) },
  { code: "PRICE_INCENTIVE", re: /無料|無償|タダ|割引|値引|半額|特別価格|キャンペーン|お値打ち|お得|格安|サービスします/ },
  { code: "PROMISE", re: /必ず|確実に|間違いなく|保証します|保証いたします|お約束|約束します|責任を持って/ },
  { code: "DEADLINE", re: new RegExp(`までに|以内|期限|今月中|今週中|今日中|年内|月末に|中旬|すぐに|一週間後|最短|納期|(${NUM}|${KANJI_NUM})+\\s*(日|週間|か月|ヶ月)\\s*(で|まで)`) },
];

export function forbiddenWording(text: string): string[] {
  return FORBIDDEN_CUSTOMER_WORDING.filter((f) => f.re.test(text)).map((f) => f.code);
}
