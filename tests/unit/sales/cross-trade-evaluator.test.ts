import { describe, expect, it } from "vitest";
import { decideChannel } from "@/lib/sales/channel";
import {
  CRITERION_MAX,
  assignComparisonArm,
  evaluateCandidate,
  isForbiddenInference,
  type CandidateInput,
  type Fact,
  type Provenance,
} from "@/lib/sales/targeting/cross-trade-evaluator";

// Issue #422 SR-SALES-001 / 008 / 009: advisory cross-trade scoring.
// Fictional shops and example.com URLs only.

const AS_OF = "2026-11-30T00:00:00+09:00";
const src = (path = "/"): Provenance => ({
  kind: "public_source",
  url: `https://fictional-shop.example.com${path}`,
  sourceType: "official_profile",
  observedAt: "2026-11-29T10:00:00+09:00",
});
let n = 0;
const fact = <F extends Fact>(f: Omit<F, "id" | "provenance"> & { provenance?: Provenance }): Fact =>
  ({ id: `f${++n}`, provenance: src(), ...f }) as unknown as Fact;

const established: Fact[] = [
  fact({ kind: "operating_since_year", value: 2015 }),
  fact({ kind: "fixed_address", value: true }),
  fact({ kind: "regular_hours_published", value: true }),
  fact({ kind: "last_public_activity", value: "2026-11-20" }),
];
const small: Fact[] = [fact({ kind: "team_size_stated", value: 2 }), fact({ kind: "single_location", value: true })];
const noSite: Fact[] = [
  fact({ kind: "website_status", value: "not_found" }),
  fact({ kind: "website_independent_checks", value: 2 }),
  fact({ kind: "instagram_profile", value: true }),
];

const base = (over: Partial<CandidateInput> = {}): CandidateInput => ({
  key: "c01",
  trade: "builder",
  origin: "discovery",
  facts: [...established, ...small, ...noSite],
  asOf: AS_OF,
  ...over,
});

describe("evaluateCandidate — scoring from public facts only", () => {
  it("an established, small, no-site business is a priority candidate", () => {
    const e = evaluateCandidate(base());
    expect(e.verdict).toBe("priority");
    expect(e.byCriterion).toEqual({ established: 30, small_team: 20, web_gap: 30, trust_need: 0 });
    expect(e.score).toBe(80);
    expect(e.exclusions).toEqual([]);
    expect(e.warnings).toEqual([]);
  });

  it("no criterion ever exceeds its maximum", () => {
    const e = evaluateCandidate(
      base({
        facts: [
          ...established,
          ...small,
          fact({ kind: "owner_operated_stated", value: true }),
          fact({ kind: "website_status", value: "present" }),
          ...["no_https", "not_mobile_friendly", "stale_information", "missing_basic_info", "no_inquiry_path"].map((p) =>
            fact({ kind: "site_problem", value: p as never }),
          ),
          fact({ kind: "referral_or_partner_stated", value: true }),
          fact({ kind: "portfolio_on_social_only", value: true }),
        ],
      }),
    );
    for (const [c, v] of Object.entries(e.byCriterion)) expect(v).toBeLessThanOrEqual(CRITERION_MAX[c as keyof typeof CRITERION_MAX]);
    expect(e.byCriterion.web_gap).toBe(35);
    expect(e.byCriterion.trust_need).toBe(15);
  });

  it("an existing own site is evaluated by its observed problems, not dismissed", () => {
    const weak = evaluateCandidate(
      base({
        facts: [
          ...established,
          ...small,
          fact({ kind: "website_status", value: "present" }),
          fact({ kind: "site_problem", value: "not_mobile_friendly" }),
          fact({ kind: "site_problem", value: "stale_information" }),
        ],
      }),
    );
    expect(weak.byCriterion.web_gap).toBe(21);
    expect(weak.siteProblems).toEqual(["not_mobile_friendly", "stale_information"]);
    expect(weak.verdict).toBe("priority");
    expect(weak.approach.join("\n")).toContain("既存サイトの課題");

    const fine = evaluateCandidate(base({ facts: [...established, ...small, fact({ kind: "website_status", value: "present" })] }));
    expect(fine.byCriterion.web_gap).toBe(0);
    expect(fine.verdict).toBe("consider");
  });

  it("introducer and owner-seen facts are shown but never scored", () => {
    const e = evaluateCandidate(
      base({
        origin: "referral",
        facts: [
          ...noSite,
          fact({ kind: "operating_since_year", value: 2001, provenance: { kind: "introducer" } }),
          fact({ kind: "team_size_stated", value: 1, provenance: { kind: "owner_direct" } }),
        ],
      }),
    );
    expect(e.byCriterion.established).toBe(0);
    expect(e.byCriterion.small_team).toBe(0);
    expect(e.unscoredContext).toHaveLength(2);
    expect(e.warnings.filter((w) => w.code === "UNSCORED_NON_PUBLIC_FACT")).toHaveLength(2);
    expect(e.verdict).toBe("hold"); // nothing public about the business itself yet
    expect(e.toVerify).toContain("operating_since_year");
    expect(e.approach.join("\n")).toContain("紹介者を通じて");
  });

  it("drops facts with an invalid value or an unsafe source", () => {
    const e = evaluateCandidate(
      base({
        facts: [
          ...established,
          ...small,
          ...noSite,
          fact({ kind: "team_size_stated", value: -1 as never }),
          fact({ kind: "fixed_address", value: true, provenance: { kind: "public_source", url: "javascript:alert(1)", sourceType: "other", observedAt: AS_OF } }),
        ],
      }),
    );
    expect(e.warnings.map((w) => w.code)).toEqual(["INVALID_FACT", "INVALID_FACT"]);
    expect(e.score).toBe(80);
  });
});

describe("evaluateCandidate — exclusions and holds", () => {
  it("a published refusal, a chain or a closure excludes, whatever the score", () => {
    for (const kind of ["sales_contact_refused", "chain_or_franchise", "business_closed"] as const) {
      const e = evaluateCandidate(base({ facts: [...established, ...small, ...noSite, fact({ kind, value: true })] }));
      expect(e.verdict, kind).toBe("exclude");
      expect(e.exclusions).toEqual([kind]);
    }
  });

  it("an unknown website or a single search holds the candidate for verification", () => {
    const unknown = evaluateCandidate(base({ facts: [...established, ...small] }));
    expect(unknown.verdict).toBe("hold");
    expect(unknown.toVerify).toContain("website_status");

    const once = evaluateCandidate(
      base({ facts: [...established, ...small, fact({ kind: "website_status", value: "not_found" }), fact({ kind: "website_independent_checks", value: 1 })] }),
    );
    expect(once.byCriterion.web_gap).toBe(0);
    expect(once.toVerify).toContain("website_independent_checks");
    expect(once.verdict).toBe("hold");
    expect(once.holdReasons).toEqual(["website_not_rechecked"]);
    expect(unknown.holdReasons).toEqual(["website_unknown"]);
  });

  it("a refusal or closure heard from an introducer or seen by the owner holds, unscored", () => {
    for (const kind of ["sales_contact_refused", "business_closed"] as const) {
      for (const provenance of [{ kind: "introducer" }, { kind: "owner_direct" }] as const) {
        const e = evaluateCandidate(base({ facts: [...established, ...small, ...noSite, fact({ kind, value: true, provenance })] }));
        expect(e.verdict, `${kind}/${provenance.kind}`).toBe("hold");
        expect(e.holdReasons).toEqual(["non_public_exclusion_signal"]);
        expect(e.exclusions).toEqual([]);
        expect(e.score).toBe(80);
      }
    }
  });

  it("an evaluation that is not held has no hold reasons", () => {
    expect(evaluateCandidate(base()).holdReasons).toEqual([]);
  });
});

describe("evaluateCandidate — verdict boundaries", () => {
  const present = fact({ kind: "website_status", value: "present" });
  const p1 = fact({ kind: "site_problem", value: "no_https" });
  const p2 = fact({ kind: "site_problem", value: "stale_information" });
  const referral = fact({ kind: "referral_or_partner_stated", value: true });
  const portfolio = fact({ kind: "portfolio_on_social_only", value: true });
  const since2015 = fact({ kind: "operating_since_year", value: 2015 });
  const since2024 = fact({ kind: "operating_since_year", value: 2024 });
  const addr = fact({ kind: "fixed_address", value: true });
  const hours = fact({ kind: "regular_hours_published", value: true });
  const single = fact({ kind: "single_location", value: true });
  const cases: Array<[number, string, Fact[]]> = [
    [60, "priority", [...established, ...noSite]],
    [59, "consider", [...established, present, p1, p2, referral]],
    [35, "consider", [since2015, addr, present, referral, portfolio]],
    [34, "low", [since2024, addr, hours, single, present, referral]],
  ];
  for (const [score, verdict, facts] of cases) {
    it(`score ${score} → ${verdict}`, () => {
      const e = evaluateCandidate(base({ facts }));
      expect(e.score).toBe(score);
      expect(e.verdict).toBe(verdict);
    });
  }

  it("the +5 multi-problem line cites the problem facts", () => {
    const e = evaluateCandidate(base({ facts: [...established, present, p1, p2] }));
    const bonus = e.lines.find((l) => l.points === 5 && l.criterion === "web_gap");
    expect(bonus?.factIds).toEqual([p1.id, p2.id]);
  });
});

describe("evaluateCandidate — hypotheses", () => {
  it("keeps site and structure hypotheses apart and unscored", () => {
    const e = evaluateCandidate(base({ hypotheses: [{ id: "h1", topic: "information_structure", text: "施工事例を種類別にまとめると比較しやすい可能性" }] }));
    expect(e.hypotheses).toHaveLength(1);
    expect(e.score).toBe(80);
  });

  it("refuses any inference about income, money, motivation or busyness", () => {
    const texts = [
      "売上が落ちていそう",
      "年収は高くない",
      "サイトを作る意欲がない",
      "本業が忙しいはず",
      "経営難かもしれない",
      "Webが苦手そう",
      "お金をかけたくないはず",
      "あまり稼いでいない",
      "Webに関心がない",
      "平日は暇そう",
      "更新まで手が回らない",
      "時間がないはず",
      "ネットに疎い",
      "SNS運用に不慣れ",
      "ITに弱い店主",
      "客が少ない",
      "probably little money",
      "sales look low",
      "does not earn much",
      "not interested in the web",
      "bad at computers",
    ];
    const e = evaluateCandidate(base({ hypotheses: texts.map((text, i) => ({ id: `h${i}`, topic: "other" as const, text })) }));
    expect(e.hypotheses).toEqual([]);
    expect(e.warnings.filter((w) => w.code === "FORBIDDEN_INFERENCE")).toHaveLength(texts.length);
  });

  it("refuses hypotheses with contact details or links", () => {
    const e = evaluateCandidate(base({ hypotheses: [{ id: "h1", topic: "site_improvement", text: "https://example.com を参考に" }] }));
    expect(e.hypotheses).toEqual([]);
    expect(e.warnings).toEqual([{ code: "HYPOTHESIS_REFUSED", id: "h1", reason: "contact_or_link" }]);
  });
});

describe("isForbiddenInference — the refused-topic check, exported for the sales research record", () => {
  it("refuses ability to pay and IT skill as well as income and motivation", () => {
    for (const t of ["支払い能力がありそう", "支払能力は低い", "費用を払えそう", "予算がない店", "予算が少なそう", "ITリテラシーが低い", "デジタルに弱い", "パソコンが苦手", "パソコンが使えない", "can afford it", "low digital literacy", "not tech-savvy", "ability to pay is high"]) {
      expect(isForbiddenInference(t), t).toBe(true);
    }
  });
  it("lets ordinary structure hypotheses through", () => {
    for (const t of [
      "施工事例を部位ごとにまとめると比べやすい可能性",
      "予算帯のプランを並べる構成",
      "営業時間をサイトと地図で揃える",
      "図面なしの相談の受け方を頁にする",
      "支払いは現金のみと公開",
      "パソコン教室を併設",
      "パソコンが使えるようになる講座",
      "設備の稼働時間を掲載",
      "面倒見のよい整備を案内",
      "お忙しい方にも当日仕上げ",
      "予算ありの相談を受け付け",
      "カードで払える",
      "苦手な方向けのメニュー",
      "affordable plans listed",
    ]) {
      expect(isForbiddenInference(t), t).toBe(false);
    }
  });
  it("is the same check evaluateCandidate applies to hypotheses", () => {
    const e = evaluateCandidate(base({ hypotheses: [{ id: "h1", topic: "other", text: "ＩＴリテラシーが低そう" }] }));
    expect(e.warnings).toEqual([{ code: "FORBIDDEN_INFERENCE", id: "h1" }]);
  });
});

describe("evaluateCandidate — production compatibility (current rules, unchanged)", () => {
  it("a good builder candidate is still rejected by today's ingest: category", () => {
    const e = evaluateCandidate(base({ production: { address: "愛知県名古屋市中区架空町1-2-3", category: "builder" } }));
    expect(e.verdict).toBe("priority");
    expect(e.production).toEqual({ accepted: false, reasons: ["unsupported_category"] });
  });

  it("a weak own site without a first-party email is site_without_email today", () => {
    const e = evaluateCandidate(
      base({
        trade: "bakery",
        facts: [...established, ...small, fact({ kind: "website_status", value: "present" }), fact({ kind: "site_problem", value: "no_https" }), fact({ kind: "instagram_profile", value: true })],
        production: { address: "愛知県名古屋市東区架空町4-5-6", category: "bakery" },
      }),
    );
    expect(e.production.reasons).toEqual(["site_without_email"]);
  });

  it("referral and manual candidates have no entry path today", () => {
    const e = evaluateCandidate(base({ trade: "cafe", origin: "manual", production: { address: "愛知県名古屋市北区架空町7", category: "cafe" } }));
    expect(e.production).toEqual({ accepted: false, reasons: ["no_manual_entry_path"] });
  });

  it("a Nagoya cafe without a site, found by discovery, is accepted as today", () => {
    const e = evaluateCandidate(base({ trade: "cafe", production: { address: "愛知県名古屋市北区架空町7", category: "cafe" } }));
    expect(e.production).toEqual({ accepted: true, reasons: [] });
  });

  it("uses the real channel rule (agrees with decideChannel)", () => {
    expect(decideChannel({ websiteStatus: "present", websiteChecks: 0, instagramUrl: "https://www.instagram.com/x/", publicEmail: null, emailSourceUrl: null, emailSourceType: null })).toEqual({
      ok: false,
      reason: "site_without_email",
    });
  });
});

describe("assignComparisonArm", () => {
  it("is deterministic and independent of the evaluation", () => {
    expect(assignComparisonArm("c01", "study-1")).toBe(assignComparisonArm("c01", "study-1"));
  });

  it("splits a set of keys roughly in half", () => {
    const arms = Array.from({ length: 200 }, (_, i) => assignComparisonArm(`c${i}`, "study-1"));
    const withDemo = arms.filter((a) => a === "with_demo").length;
    expect(withDemo).toBeGreaterThan(70);
    expect(withDemo).toBeLessThan(130);
  });

  it("a different salt re-draws the arms independently", () => {
    const keys = Array.from({ length: 200 }, (_, i) => `c${i}`);
    const agree = keys.filter((k) => assignComparisonArm(k, "study-1") === assignComparisonArm(k, "study-2")).length;
    expect(agree).toBeGreaterThanOrEqual(80);
    expect(agree).toBeLessThanOrEqual(120);
  });

  it("anagram keys do not all share an arm", () => {
    const pairs: Array<[string, string]> = [];
    for (let i = 1; i <= 9; i++) for (let j = i + 1; j <= 9; j++) pairs.push([`c${i}${j}`, `c${j}${i}`]);
    const same = pairs.filter(([a, b]) => assignComparisonArm(a, "study-1") === assignComparisonArm(b, "study-1")).length;
    expect(same).toBeLessThan(pairs.length);
    expect(same).toBeGreaterThan(0);
  });

  it("depends only on (key, salt), not on the evaluation", () => {
    expect(assignComparisonArm.length).toBe(2);
    const high = evaluateCandidate(base({ key: "c77" }));
    const low = evaluateCandidate(base({ key: "c77", facts: [fact({ kind: "website_status", value: "present" })] }));
    expect(high.score).not.toBe(low.score);
    expect(assignComparisonArm(high.key, "study-1")).toBe(assignComparisonArm(low.key, "study-1"));
  });
});
