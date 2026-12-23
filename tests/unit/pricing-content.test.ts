import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// SEO-R007-01: 料金欄・FAQの価格表記の整合性を守る回帰テスト。
// コンポーネントを描画せず、公開文言の元データを直接検査する。
const read = (rel: string) =>
  readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), "utf8");

const pricing = read("components/home/Pricing.tsx");
const faq = read("components/home/Faq.tsx");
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

  it("says right under the cards that domain costs and hosting from year 2 are extra", () => {
    // カードの「月額管理費なし」だけを見て、公開後の費用が一切ないと読まれないようにする
    const note = pricing.slice(pricing.indexOf('className="pr-grid-note'), pricing.indexOf('className="pr-detail '));
    expect(note.replaceAll("｜", "")).toContain(
      "独自ドメイン代などの実費と、2年目以降に公開環境を継続される場合の費用(年1回)は別途かかります",
    );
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
