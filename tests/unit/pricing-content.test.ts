import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// SEO-R007-01: 料金欄・FAQの価格表記の整合性を守る回帰テスト。
// コンポーネントを描画せず、公開文言の元データを直接検査する。
const read = (rel: string) =>
  readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), "utf8");

const pricing = read("components/home/Pricing.tsx");
const faq = read("components/home/Faq.tsx");
const processSteps = read("components/home/Process.tsx");
const amounts = [...pricing.matchAll(/amount: "([\d,]+)"/g)].map((m) => m[1]);
const units = [...pricing.matchAll(/unit: "([^"]+)"/g)].map((m) => m[1]);

describe("pricing section", () => {
  it("shows the 実績協力プラン first at 30,000円 tax included", () => {
    const names = [...pricing.matchAll(/name: "([^"]+)"/g)].map((m) => m[1]);
    expect(names).toEqual(["実績協力プラン", "シンプルプラン", "更新プラン"]);
    expect(amounts[0]).toBe("30,000");
    expect(units[0]).toContain("税込");
    expect(pricing).toContain("月額管理費なし");
  });

  it("uses tax-included prices as the main figure for the regular plans", () => {
    expect(amounts.slice(1)).toEqual(["107,800", "217,800"]);
    expect(units.slice(1).every((u) => u.includes("税込"))).toBe(true);
    // 税別額は補足として残す
    expect(pricing).toContain('taxText: "98,000円〜"');
    expect(pricing).toContain('taxText: "198,000円〜"');
    // 税区分ラベルは固定文字ではなくプランごとのデータから出す
    expect(pricing).not.toContain('<span className="pr-tax-ex">税別</span>');
  });

  it("explains why the 実績協力プラン costs 30,000円", () => {
    expect(pricing).toContain("制作事例を増やしている");
  });

  it("says right under the cards that domain costs are extra", () => {
    // カードの「月額管理費なし」だけを見て、公開後の費用が一切ないと読まれないようにする
    const note = pricing.slice(pricing.indexOf('className="pr-grid-note'), pricing.indexOf('className="pr-detail '));
    expect(note.replaceAll("｜", "")).toContain(
      "独自ドメイン代などの実費は別途かかります",
    );
  });

  it("states the 実績協力プラン terms: a CMS for one kind of content, limited number, maintenance extra", () => {
    // オーナー決定 2026-12-23。CMS 付きとだけ書いて、範囲の条件が抜けないようにする
    const text = pricing.replaceAll("｜", "");
    expect(text).toContain('"1種類の情報を更新できるCMS付き"');
    expect(text).toContain("掲載にご協力いただける店舗様に、件数を限ってこの価格でお受けしています。");
    expect(text).toContain("CMSで更新する情報(お知らせ・商品など1種類)は、");
    expect(text).toContain("公開後の保守は別料金です。");
    expect(text).not.toContain("更新機能は");
    expect(faq.replaceAll("｜", "")).toContain("実績協力プランにも、1種類の情報を更新できるCMSが付きます。");
  });

  it("offers no monthly maintenance contract: work after launch is quoted each time", () => {
    // オーナー決定 2026-12-23。無い契約を案内しないようにする
    const texts = [pricing, faq].map((src) => src.replaceAll("｜", ""));
    for (const text of texts) {
      expect(text).toContain("月額の保守契約はありません。");
      expect(text).toContain("必要なときだけ、内容をうかがって都度お見積りします。");
      expect(text).not.toContain("保守・更新プラン");
      expect(text).not.toContain("月額保守");
    }
    // お店の方が CMS で行う日々の更新まで有料と読まれないようにする
    for (const text of texts) {
      expect(text).toContain("CMSの仕組みの更新など");
      expect(text).toContain("CMSでご自身が行う更新に、費用はかかりません。");
      expect(text).not.toContain("CMSの更新など");
    }
    // 「無料」の直後に「別の費用」が続くと何の費用か分かりにくいので、別の費用の説明を先に置く
    expect(texts[0]).toContain(
      "CMSの仕組みの更新などで、制作料金とは別の費用です。CMSでご自身が行う更新に、費用はかかりません。公開日から30日間の不具合の修正は無料です。",
    );
    expect(texts[1]).toContain(
      "都度お見積りします。なお、CMSでご自身が行う更新に、費用はかかりません。",
    );
    // 公開後30日間の無料対応は変えない
    expect(texts[1]).toContain("公開日から30日間は、当方の実装不具合・表示崩れ・合意仕様との相違・誤字を無料で修正します。");
  });

  it("hosting is in the customer's name, with no fee from Second Root and no promise that it stays free", () => {
    // オーナー決定 2026-12-27。公開環境はお客様名義。提供会社の料金は約束できないので「ずっと無料」とは書かない
    const texts = [pricing, faq].map((src) => src.replaceAll("｜", ""));
    for (const text of texts) {
      expect(text).toContain("お客様名義で用意");
      expect(text).toContain("カスタム以外は、提供会社の無料の範囲に収まるように作ります。");
      expect(text).toContain("ホームページを置く場所");
      expect(text).not.toContain("Second Rootの公開環境");
      expect(text).not.toContain("ずっと無料");
    }
    expect(texts[0]).toContain("範囲や料金は、提供会社が変えることがあります");
    // 上限を超えると止まりうることも伝える（docs/design/cms-running-costs.md §2）
    expect(texts[1]).toContain("一時的に止まったり、有料への切り替えが必要になったりすることがあります。");
  });

  it("does not promise an admin screen to the plan without a CMS", () => {
    const texts = [faq, processSteps].map((src) => src.replaceAll("｜", ""));
    for (const text of texts) {
      expect(text).not.toContain("管理画面と完成データ");
    }
    expect(texts[0].match(/完成データ\(CMS付きのプランは管理画面も\)をお渡しします。/g)?.length).toBe(2);
  });

  it("keeps the pricing CTA analytics hook", () => {
    expect(pricing.match(/data-ga="pricing_cta_click"/g)?.length).toBe(2);
  });
});

describe("old price wording is gone", () => {
  for (const [file, src] of [
    ["Pricing.tsx", pricing],
    ["Faq.tsx", faq],
  ] as const) {
    it(`${file} has no old 実績制作 / 50,000 / scarcity wording`, () => {
      for (const word of ["50,000", "55,000", "実績制作", "先着", "残り枠", "15,000円(税別)"]) {
        expect(src, word).not.toContain(word);
      }
    });
  }

  it("FAQ quotes the same prices as the cards", () => {
    expect(faq).toContain("税込30,000円");
    expect(faq).toContain("税込217,800円〜");
  });
});
