import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCase } from "@/lib/case-ledger/store";
import { loadBank } from "@/lib/hearing/banks";
import { COMMON_PACK } from "@/lib/hearing/banks/common";
import { BAKERY_PACK } from "@/lib/hearing/banks/food";
import { buildRequestMessage, requestMessageProblems } from "@/lib/hearing/documents";
import { appendAnswer, checkRecord, parseValue, questionById, questionStates, validatePack } from "@/lib/hearing/engine";
import { buildPrefill, INTAKE_MAP, INTAKE_TRADE } from "@/lib/hearing/intake-map";
import { HEARING_SCHEMA, type Condition, type HearingRecord } from "@/lib/hearing/schema";
import { estimateMeetingMinutes, renderSheetHtml, sheetParts } from "@/lib/hearing/sheet-html";
import { generateSpec, renderSpecMarkdown } from "@/lib/hearing/spec";
import { recordAnswer, startHearing, writeSpec } from "@/lib/hearing/store";
import { FICTIONAL_BAKERY, FICTIONAL_CAFE, FICTIONAL_SHOPS, FICTIONAL_SWEETS, type FictionalShop } from "./fixtures/fictional-food";

const NOW = "2026-12-27T10:00:00Z";
const TRADES = ["bakery", "sweets", "cafe"] as const;
const empty = (trade: string, case_id = "CASEF-202612-019"): HearingRecord => ({
  schema: HEARING_SCHEMA, case_id, fictional: true, trade, bank_versions: loadBank(trade).versions, started_on: "2026-12-27", started_by: "owner", answers: [], ledger_sync: [], revision: 0, updated_at: NOW,
});
const fill = (s: FictionalShop) => s.answers.reduce((r, a) => appendAnswer(loadBank(s.trade), r, a.input, a.by, "answer", NOW), empty(s.trade, s.case_id));
const specOf = (r: HearingRecord) => generateSpec(loadBank(r.trade), r, { now: NOW, by: "claude" });
const one = (trade: string, answers: Record<string, string>) =>
  Object.entries(answers).reduce((r, [q, v]) => {
    const id = q.startsWith("common.") ? q : `${trade}.${q}`;
    return appendAnswer(loadBank(trade), r, { question_id: id, value: parseValue(questionById(loadBank(trade), id)!, v) }, "owner", "answer", NOW);
  }, empty(trade));
const conflicts = (r: HearingRecord) => specOf(r).brief!.conflicts.map((c) => c.key);
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

describe("food banks: bakery, sweets, cafe", () => {
  it.each(TRADES)("%s asks what must not be forgotten, and the meeting fits in 20 minutes (estimate)", (t) => {
    const bank = loadBank(t);
    const ids = sheetParts(bank)[0].questions.map((q) => q.id);
    for (const n of ["asked_words", "errands", "only_here", "avoid", "allergy", "payment", "parking", "booking", "photo_have", "photo_ok", "case_consent", "change_soldout", "change_closed", "change_items", "change_prices", "change_news"]) expect(ids).toContain(`${t}.${n}`);
    expect(ids.slice(0, 3)).toEqual([`${t}.asked_words`, `${t}.errands`, `${t}.only_here`]);
    expect(estimateMeetingMinutes(bank)).toBeLessThanOrEqual(20);
    for (const q of bank.questions) expect(["budget", "contract_terms"]).not.toContain(q.topic);
    // no fixed skeleton
    expect(bank.sitemap).toEqual([]);
    expect(bank.questions.some((q) => ["common.customer_voice", "common.line_use"].includes(q.id))).toBe(false);
  });
  it("every must-have the shop is asked for later has customer wording for the request message", () => {
    for (const t of TRADES) for (const q of loadBank(t).questions) if (q.phase === "later_collection") expect(q.ask, q.id).toBeTruthy();
  });
  it("the automotive bank is unchanged by the food packs", () => {
    const auto = loadBank("automotive");
    expect(auto.brief).toBeUndefined();
    expect(auto.questions.some((q) => q.must)).toBe(false);
    expect(auto.sitemap.map((n) => n.id)).toContain("top");
    expect(auto.questions.filter((q) => q.id.startsWith("common.")).length).toBe(COMMON_PACK.questions.length);
  });
  it("ranked answers keep their order, and take at most five", () => {
    const bank = loadBank("bakery");
    const r = one("bakery", { errands: "allergy,open_today" });
    expect(specOf(r).brief!.errands.map((e) => e.value)).toEqual(["allergy", "open_today"]);
    const six = one("bakery", { errands: "open_today,soldout,goods,reserve,access,allergy" });
    expect(checkRecord(six, bank).errors.map((e) => e.code)).toContain("VALUE_TOO_MANY");
  });
  it("validatePack refuses a broken brief, unknown omissions and a kept rule that needs an omitted question", () => {
    const common = validatePack(COMMON_PACK).pack!;
    const bad = clone(BAKERY_PACK);
    bad.brief!.errands.pop();
    bad.brief!.quotes.push("bakery.tax");
    bad.common!.omit_questions.push("common.nothing");
    bad.common!.omit_rules = bad.common!.omit_rules.filter((x) => x !== "price_shown");
    const codes = validatePack(bad, [common]).problems.map((p) => p.code);
    for (const c of ["BRIEF_ERRANDS_MISMATCH", "BRIEF_QUOTE_NOT_TEXT", "COMMON_NAME_UNKNOWN", "COMMON_DEPENDS_ON_OMITTED"]) expect(codes).toContain(c);
    const noBrief = clone(BAKERY_PACK);
    delete noBrief.brief;
    expect(validatePack(noBrief, [common]).problems.map((p) => p.code)).toContain("BRIEF_SECTION_WITHOUT_BRIEF");
  });
  it("an empty record raises no contradiction, and no rule depends on a retired question", () => {
    for (const t of TRADES) expect(conflicts(empty(t))).toEqual([]);
    const refs = (c: Condition): string[] => ("all" in c ? c.all.flatMap(refs) : "any" in c ? c.any.flatMap(refs) : "not" in c ? refs(c.not) : [c.q]);
    for (const t of TRADES) for (const r of loadBank(t).rules) if (r.when) for (const q of refs(r.when)) expect(questionById(loadBank(t), q)?.retired ?? false).toBe(false);
  });
});

describe("the production brief", () => {
  it.each(FICTIONAL_SHOPS)("$trade: the record is valid and the brief has every part", (s) => {
    const r = fill(s);
    expect(checkRecord(r, loadBank(s.trade)).errors).toEqual([]);
    const spec = specOf(r);
    const msg = buildRequestMessage(spec);
    expect(requestMessageProblems(msg)).toEqual([]);
    expect(msg).not.toContain("お車が写っている");
    const md = renderSpecMarkdown(spec, msg);
    for (const h of ["0.1 先に決める事", "0.2 作り始める前に要る物", "0.3 この店だけの物", "0.4 客の用事", "0.5 店が変える物", "0.7 使ってよい写真", "0.8 作らない物", "0.9 枠と骨組み"]) expect(md).toContain(h);
    expect(spec.sitemap).toEqual([]);
    expect(md).toContain("頁の数・分け方・並び・見せ方は、ここでは決めていない");
    // generated items are proposals, and carry no amounts
    const gen = [...spec.features, ...spec.cms, ...spec.photos, ...spec.materials, ...spec.tasks, ...spec.brief!.conflicts, ...spec.brief!.changes, ...spec.brief!.photo_use, ...spec.brief!.not_to_make];
    for (const i of gen) expect(i.label).toBe("提案");
    expect(JSON.stringify(gen)).not.toMatch(/[0-9０-９]\s*(円|万円)|[¥￥]/);
  });
  it("bakery: complete, confirmed, nothing missing; the shop's own words are quoted as they are", () => {
    const b = specOf(fill(FICTIONAL_BAKERY)).brief!;
    expect(b.missing).toEqual([]);
    expect(b.read_back).toEqual([]);
    // one thing to decide: the first errand is "is there any left", but sold-out is not shown
    expect(b.conflicts.map((c) => c.key)).toEqual(["soldout_errand"]);
    expect(b.errands[0]).toMatchObject({ rank: 1, value: "soldout", answer_label: "確定" });
    expect(b.quotes[0]).toMatchObject({ label: "確定" });
    expect(b.quotes[0].text).toContain("窯の前に古い木の長机");
    expect(b.not_to_make.map((x) => x.key)).toEqual(expect.arrayContaining(["no_soldout", "no_faces", "no_illustration", "no_allergy_table", "no_auto_order"]));
  });
  it("sweets: what is undecided stops the work, and says so", () => {
    const b = specOf(fill(FICTIONAL_SWEETS)).brief!;
    const missing = b.missing.map((m) => m.question_id);
    expect(missing).toEqual(expect.arrayContaining(["sweets.allergy_checker", "sweets.allergy_table", "sweets.photo_rights", "sweets.goods_list", "sweets.keep_days", "sweets.shipping_rules"]));
    expect(b.conflicts.map((c) => c.key)).toEqual(expect.arrayContaining(["case_consent", "tax_excluded", "cms_more_than_one"]));
    expect(b.errands.find((e) => e.value === "allergy")!.needs.find((n) => n.question_id === "sweets.allergy_table")!.state).toBe("まだ無い");
  });
  it("cafe (scribbled): contradictions are raised, gaps are listed, nothing becomes 確定", () => {
    const spec = specOf(fill(FICTIONAL_CAFE));
    const b = spec.brief!;
    expect(spec.counts.hearing.確定).toBe(0);
    expect(b.conflicts.map((c) => c.key)).toEqual(expect.arrayContaining(["seats_errand", "both_booking", "price_hidden", "both_payment", "producer_updates_often", "case_consent"]));
    expect(b.missing.map((m) => m.question_id)).toEqual(expect.arrayContaining(["cafe.allergy", "cafe.takeout", "cafe.photo_ok", "cafe.shop_facts", "cafe.photo_rights", "common.target"]));
    expect(b.read_back.length).toBeGreaterThan(10);
    expect(renderSpecMarkdown(spec, buildRequestMessage(spec))).toContain("まだ全部はそろっていない");
  });
  it("single contradictions", () => {
    expect(conflicts(one("bakery", { booking: "none_needed", errands: "reserve" }))).toContain("reserve_errand");
    expect(conflicts(one("bakery", { booking: "want_system" }))).toContain("booking_system");
    expect(conflicts(one("bakery", { booking: "phone", "common.contact_channels": "line" }))).toContain("reserve_tel");
    expect(conflicts(one("bakery", { items: "seasonal", change_items: "never" }))).toContain("season_not_changed");
    expect(conflicts(one("bakery", { photo_have: "none" }))).toContain("no_photos");
    expect(conflicts(one("bakery", { photo_have: "none,will_take" }))).not.toContain("no_photos");
    expect(conflicts(one("bakery", { allergy: "not_mention" }))).toContain("allergy_none");
    expect(conflicts(one("sweets", { shipping: "want_shop" }))).toContain("want_shop");
    expect(conflicts(one("cafe", { takeout: "no", errands: "takeout" }))).toContain("takeout_errand");
    expect(conflicts(one("bakery", { "common.updater": "shop", change_soldout: "daily", soldout_how: "per_item", cms_one: "notices" }))).toContain("soldout_not_in_cms");
  });
  it("runs end to end in the private store with the ledger's trades (sweets = baked_goods)", () => {
    const d = mkdtempSync(join(tmpdir(), "hearing-food-"));
    try {
      const root = join(d, "business");
      const owner = { actor: "owner" as const, ownerGate: () => {} };
      const id = createCase(root, { title: "架空の菓子店", pseudonym: "F-sweets-1", trade: "baked_goods", opened_on: "2026-12-27", fictional: true, ...owner, now: NOW }).record.case_id;
      startHearing(root, { case_id: id, trade: "sweets", on: "2026-12-27", ...owner, now: NOW });
      for (const a of FICTIONAL_SWEETS.answers) recordAnswer(root, id, a.input, { ...owner, mode: "answer", now: NOW });
      const { paths } = writeSpec(root, id, { actor: "claude", now: NOW });
      expect(readFileSync(paths[1], "utf8")).toContain("糸巻きの引き出し");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

describe("contradictions between the chosen answers", () => {
  // [trade, answers, the conflict that must be raised]
  const PAIRS: [(typeof TRADES)[number], Record<string, string>, string][] = [
    ["bakery", { price_display: "all", change_prices: "not_shown" }, "price_not_shown"],
    ["bakery", { payment: "cash,not_mention" }, "both_payment"],
    ["cafe", { payment: "cash_only,card" }, "both_payment"],
    ["bakery", { errands: "open_today", change_closed: "not_shown" }, "open_errand"],
    ["cafe", { purpose: "fewer_wasted_trips", change_closed: "not_shown" }, "open_errand"],
    ["bakery", { errands: "access", "common.address_public": "private" }, "access_address"],
    ["bakery", { errands: "access", "common.address_public": "city" }, "access_address"],
    ["sweets", { errands: "access", parking: "not_mention" }, "access_parking"],
    ["cafe", { seat_topics: "none,pets" }, "both_seat_topics"],
    ["sweets", { gift: "none,box" }, "both_gift"],
    ["bakery", { booking: "phone,none_needed" }, "both_booking"],
    ["bakery", { photo_have: "own,none" }, "both_photo_have"],
    ["bakery", { photo_ok: "none,goods" }, "both_photo_ok"],
    ["bakery", { "common.contact_channels": "tel,visit" }, "both_contact_channels"],
    ["bakery", { booking: "line", "common.line_account": "none" }, "reserve_line"],
    ["bakery", { booking: "phone,line", "common.contact_channels": "tel" }, "reserve_line"],
    ["bakery", { "common.contact_channels": "line,tel", "common.line_account": "none" }, "contact_line"],
    ["sweets", { items: "order_made", booking: "none_needed" }, "order_made"],
    ["cafe", { seat_topics: "charter", booking: "none_needed" }, "seat_charter"],
    ["bakery", { errands: "bulk", booking: "none_needed" }, "bulk_errand"],
    ["bakery", { items: "bread", change_items: "not_shown" }, "items_hidden"],
    ["cafe", { menu_types: "drink", change_items: "not_shown" }, "items_hidden"],
    ["bakery", { photo_ok: "none", photo_have: "own" }, "photo_ok_none"],
  ];
  it.each(PAIRS)("%s %j -> %s", (trade, answers, key) => {
    const r = one(trade, answers);
    // raised as something to ask again; the record itself stays valid
    expect(checkRecord(r, loadBank(trade)).errors).toEqual([]);
    const spec = specOf(r);
    expect(spec.brief!.conflicts.map((c) => c.key)).toContain(key);
    expect(renderSpecMarkdown(spec, buildRequestMessage(spec))).not.toContain("作り始めてよい。");
  });
  it("while the marks of one question contradict, nothing is made or left out because of them", () => {
    const all = (r: HearingRecord) => [...specOf(r).features, ...specOf(r).photos, ...specOf(r).brief!.not_to_make, ...specOf(r).brief!.photo_use].map((x) => x.key);
    const expectNone = (r: HearingRecord, keys: string[]) => keys.forEach((k) => expect(all(r), k).not.toContain(k));
    expectNone(one("cafe", { seat_topics: "none,pets" }), ["seats", "no_seats"]);
    expectNone(one("sweets", { gift: "none,box" }), ["gift"]);
    expectNone(one("bakery", { booking: "phone,none_needed" }), ["reserve", "no_reserve"]);
    expectNone(one("bakery", { payment: "cash,not_mention" }), ["payment"]);
    expectNone(one("bakery", { photo_ok: "goods,none" }), ["goods", "allowed_subjects", "no_photos_at_all"]);
    // the two sides alone still work
    expect(all(one("cafe", { seat_topics: "pets" }))).toContain("seats");
    expect(all(one("cafe", { seat_topics: "none" }))).toContain("no_seats");
  });
  it("marks that go together are not a contradiction", () => {
    for (const a of [{ payment: "cash,cash_only" }, { payment: "cash,card,qr" }, { photo_have: "none,will_take" }, { booking: "phone,in_shop,line" }] as Record<string, string>[]) expect(conflicts(one("bakery", a)), JSON.stringify(a)).toEqual([]);
    expect(conflicts(one("bakery", { booking: "none_needed,want_system" }))).toEqual(["booking_system"]);
    expect(specOf(one("bakery", { booking: "none_needed,want_system" })).brief!.not_to_make.map((x) => x.key)).not.toContain("no_reserve");
    expect(conflicts(one("bakery", { booking: "line", "common.contact_channels": "line,tel", "common.line_account": "has" }))).toEqual([]);
  });
  it("what is not shown is written down, not dropped", () => {
    expect(specOf(one("bakery", { change_closed: "not_shown" })).brief!.not_to_make.map((x) => x.key)).toContain("no_closed_notice");
    const b = specOf(one("bakery", { photo_ok: "none" })).brief!;
    expect(b.not_to_make.map((x) => x.key)).toContain("no_photos_at_all");
    expect(b.photo_use.map((x) => x.key)).not.toContain("allowed_subjects");
  });

  /** An ordinary shop: nothing to decide first. */
  const ORDINARY = {
    "common.updater": "shop", "common.address_public": "full", "common.contact_channels": "tel", "common.line_account": "none",
    booking: "phone,in_shop", price_display: "main", tax: "tax_included", allergy: "store_only", payment: "cash,qr", parking: "own", photo_have: "own", photo_ok: "goods,outside,inside", case_consent: "ok",
    purpose: "new_customers,fewer_calls,tell_story",
  };
  const NOTICES = { change_soldout: "not_shown", change_closed: "sometimes", change_items: "never", change_prices: "never", change_news: "sometimes", cms_one: "notices" };
  const ITEMS = { purpose: "new_customers,fewer_wasted_trips,more_orders", change_soldout: "sometimes", soldout_how: "per_item", change_closed: "never", change_items: "weekly", change_prices: "sometimes", change_news: "not_shown", cms_one: "items" };
  const OWN = {
    bakery: { errands: "open_today,goods,access,reserve,bulk", items: "bread,sweet", bake_show: "rough" },
    sweets: { errands: "gift,goods,access,shipping,keep", items: "baked,order_made", gift: "box,noshi", shipping: "own_order" },
    cafe: { errands: "open_today,seats,together,access,takeout", menu_types: "drink,lunch", takeout: "some", seat_topics: "number,pets,charter" },
  };
  it.each(TRADES)("%s: ordinary answers raise nothing", (t) => {
    expect(conflicts(one(t, { ...ORDINARY, ...OWN[t], ...NOTICES }))).toEqual([]);
    expect(conflicts(one(t, { ...ORDINARY, ...OWN[t], ...ITEMS }))).toEqual([]);
    expect(conflicts(one(t, { ...ORDINARY, ...OWN[t], ...ITEMS, "common.contact_channels": "tel,line", "common.line_account": "has", booking: "phone,line" }))).toEqual([]);
    // no parking and no price are ordinary answers too
    expect(conflicts(one(t, { ...ORDINARY, ...OWN[t], ...NOTICES, parking: "none", price_display: "all" }))).toEqual([]);
  });

  describe("one kind of information the shop can edit", () => {
    const base = { "common.updater": "shop", change_soldout: "never", change_closed: "never", change_items: "never", change_prices: "never", change_news: "never" };
    it("offers two kinds; the earlier choices stay valid in saved records but are not offered", () => {
      for (const t of TRADES) {
        const q = questionById(loadBank(t), `${t}.cms_one`)!;
        expect(q.options!.filter((o) => !o.retired).map((o) => o.value)).toEqual(["items", "notices"]);
        expect(q.options![0].label).toContain("（名前・値段・写真・売り切れ）");
        const old = clone(one(t, { "common.updater": "shop", cms_one: "items" }));
        old.answers[1].value = "prices";
        expect(checkRecord(old, loadBank(t)).errors).toEqual([]);
        expect(() => parseValue(q, "prices")).toThrow("VALUE_OPTION_UNKNOWN");
        expect(renderSheetHtml(loadBank(t))).not.toContain("<span>値段</span>");
      }
    });
    it("counts sold-out even when it is only sometimes, but not 「なくなりしだい終わり」", () => {
      const s = { ...base, change_soldout: "sometimes", change_news: "sometimes" };
      expect(conflicts(one("bakery", { ...s, soldout_how: "per_item", cms_one: "items" }))).toEqual(["cms_more_than_one"]);
      expect(conflicts(one("bakery", { ...s, soldout_how: "whole_day", cms_one: "notices" }))).toEqual(expect.arrayContaining(["cms_more_than_one", "soldout_not_in_cms"]));
      expect(conflicts(one("bakery", { ...s, soldout_how: "note_only", cms_one: "notices" }))).toEqual([]);
      expect(conflicts(one("bakery", { ...s, change_soldout: "daily", soldout_how: "note_only", cms_one: "notices" }))).toEqual([]);
    });
    it("compares the chosen kind with what really changes", () => {
      expect(conflicts(one("bakery", { ...base, change_news: "weekly", cms_one: "items" }))).toEqual(["cms_wrong_type"]);
      expect(conflicts(one("bakery", { ...base, change_items: "weekly", cms_one: "notices" }))).toEqual(["cms_wrong_type"]);
      expect(conflicts(one("bakery", { ...base, change_soldout: "daily", soldout_how: "note_only", cms_one: "items" }))).toEqual(["cms_wrong_type"]);
      expect(conflicts(one("bakery", { ...base, change_items: "weekly", cms_one: "items" }))).toEqual([]);
      // not asked yet is not a contradiction
      expect(conflicts(one("bakery", { "common.updater": "shop", change_news: "weekly", cms_one: "items" }))).toEqual([]);
    });
  });
  it("validatePack refuses a stand-alone mark on a single choice, or one that goes with an unknown option", () => {
    const common = validatePack(COMMON_PACK).pack!;
    const bad = clone(BAKERY_PACK);
    bad.questions.find((q) => q.id === "bakery.parking")!.options![0].alone = true;
    bad.questions.find((q) => q.id === "bakery.payment")!.options!.find((o) => o.alone)!.goes_with = ["nothing_like_this"];
    const codes = validatePack(bad, [common]).problems.map((p) => p.code);
    expect(codes).toEqual(expect.arrayContaining(["ALONE_ON_NON_MULTI", "GOES_WITH_UNKNOWN"]));
  });
});

/** One minimal set of answers per conflict: every answer in it takes part (`context`: only there so a question is asked). */
const NOT_BOOKED = { booking: "none_needed" };
type Witness = { trades?: readonly string[]; answers: Record<string, string>; context?: string[] };
const SHOP = { "common.updater": "shop" };
const WITNESS: Record<string, Witness[]> = {
  allergy_none: [{ answers: { allergy: "not_mention" } }],
  case_consent: [{ answers: { case_consent: "talk" } }, { answers: { case_consent: "no" } }],
  cms_more_than_one: [{ answers: { ...SHOP, change_items: "weekly", change_news: "weekly" } }, { answers: { ...SHOP, change_prices: "sometimes", change_closed: "weekly" } }],
  soldout_not_in_cms: [{ answers: { ...SHOP, change_soldout: "daily", soldout_how: "per_item", cms_one: "notices" } }],
  cms_wrong_type: [
    { answers: { ...SHOP, change_closed: "never", change_news: "not_shown", cms_one: "notices" } },
    { answers: { ...SHOP, change_soldout: "never", change_items: "never", change_prices: "never", cms_one: "items" } },
  ],
  producer_updates_often: [{ answers: { "common.updater": "producer", change_items: "daily" } }],
  price_hidden: [{ answers: { price_display: "hide", change_prices: "weekly" } }, { answers: { price_display: "hide", errands: "goods" } }],
  price_not_shown: [{ answers: { price_display: "all", change_prices: "not_shown" } }],
  items_hidden: [{ trades: ["bakery", "sweets"], answers: { items: "other", change_items: "not_shown" } }, { trades: ["bakery"], answers: { items: "bread", change_items: "not_shown" } }, { trades: ["cafe"], answers: { menu_types: "drink", change_items: "not_shown" } }],
  open_errand: ["fewer_wasted_trips", "fewer_calls"].map((purpose): Witness => ({ answers: { purpose, change_closed: "not_shown" } })).concat({ answers: { errands: "open_today", change_closed: "not_shown" } }),
  access_address: [
    { answers: { errands: "access", "common.address_public": "city" } },
    { answers: { purpose: "new_customers", "common.address_public": "private" } },
    { answers: { parking: "own", "common.address_public": "private" } },
    { answers: { parking: "nearby", "common.address_public": "private" } },
  ],
  access_parking: [{ answers: { errands: "access", parking: "not_mention" } }],
  tax_excluded: [{ answers: { price_display: "main", tax: "excluded_now" }, context: ["price_display"] }],
  allergy_errand: [{ answers: { errands: "allergy", allergy: "store_only" } }],
  reserve_errand: [{ answers: { errands: "reserve", ...NOT_BOOKED } }],
  orders_purpose: [{ trades: ["bakery", "cafe"], answers: { purpose: "more_orders", ...NOT_BOOKED } }, { trades: ["sweets"], answers: { purpose: "more_orders", ...NOT_BOOKED, shipping: "no" } }],
  booking_system: [{ answers: { booking: "want_system" } }],
  reserve_tel: [{ answers: { booking: "phone", "common.contact_channels": "email" } }],
  reserve_line: [{ answers: { booking: "line", "common.line_account": "none" } }, { answers: { booking: "line", "common.contact_channels": "tel" } }],
  contact_line: [{ answers: { "common.contact_channels": "line", "common.line_account": "none" } }],
  told_line: [{ answers: { told_where: "line", "common.line_account": "none" } }],
  told_sns: [{ answers: { told_where: "instagram", "common.existing_site": "none" } }, { answers: { told_where: "other_sns", "common.existing_site": "none" } }, { answers: { booking: "instagram", "common.existing_site": "none" } }],
  no_photos: [{ answers: { photo_have: "none" } }],
  photo_ok_none: [{ answers: { photo_ok: "none", photo_have: "own" } }],
  no_photo_no_picture: [{ answers: { photo_have: "none", illustration: "no" } }],
  season_not_changed: [{ trades: ["bakery", "sweets"], answers: { items: "seasonal", change_items: "never" } }, { trades: ["cafe"], answers: { menu_types: "seasonal", change_items: "never" } }],
  soldout_errand: [
    { answers: { purpose: "fewer_wasted_trips", change_soldout: "not_shown" } },
    { answers: { purpose: "fewer_wasted_trips", change_soldout: "daily", soldout_how: "note_only" }, context: ["change_soldout"] },
    { trades: ["bakery"], answers: { errands: "soldout", change_soldout: "never" } },
    { trades: ["bakery"], answers: { errands: "soldout", change_soldout: "daily", soldout_how: "note_only" }, context: ["change_soldout"] },
  ],
  bulk_errand: [{ answers: { errands: "bulk", ...NOT_BOOKED } }],
  want_shop: [{ answers: { shipping: "want_shop" } }],
  ship_errand: [{ answers: { errands: "shipping", shipping: "no" } }],
  gift_errand: [{ answers: { errands: "gift", gift: "none" } }],
  order_made: [{ answers: { items: "order_made", ...NOT_BOOKED } }],
  seats_errand: [{ answers: { errands: "seats", seat_topics: "none" } }],
  seats_topics: [{ answers: { errands: "seats", seat_topics: "nosmoke" } }],
  together_topics: [{ answers: { errands: "together", seat_topics: "number" } }],
  takeout_errand: [{ answers: { errands: "takeout", takeout: "no" } }],
  seat_charter: [{ answers: { seat_topics: "charter", ...NOT_BOOKED } }],
};
const conflictKeys = (t: string) => loadBank(t).rules.flatMap((r) => (r.add.conflicts ?? []).map((c) => c.key));
const witnesses = TRADES.flatMap((t) => conflictKeys(t).flatMap((key) => (WITNESS[key] ?? []).filter((w) => !w.trades || w.trades.includes(t)).map((w) => ({ t, key, w }))));

describe("every contradiction, one by one", () => {
  it("each conflict rule of each trade has an example", () => {
    for (const t of TRADES) for (const key of conflictKeys(t)) expect(witnesses.some((x) => x.t === t && x.key === key), `${t} ${key}`).toBe(true);
    for (const key of Object.keys(WITNESS)) expect(witnesses.some((x) => x.key === key), key).toBe(true);
  });
  /** Everything SR6 could take over, confirmed, and nothing contradicting. */
  const FULL: Record<string, string> = {
    "common.existing_site": "sns_only", "common.contact_channels": "tel", "common.updater": "shop", "common.address_public": "full", "common.logo": "none", booking: "phone", price_display: "main", tax: "tax_included", allergy: "store_only", purpose: "new_customers",
    items: "baked", menu_types: "drink", takeout: "yes", seat_topics: "number", shipping: "own_order", gift: "box", change_soldout: "not_shown", change_closed: "weekly", change_items: "never", change_prices: "never", change_news: "weekly", cms_one: "notices", photo_have: "own", photo_ok: "goods", parking: "own", case_consent: "ok",
  };
  /** Asked in bank order, so a branch opens before its question is answered; confirmed by the customer. */
  const confirmedRecord = (t: string, answers: Record<string, string>) => {
    const bank = loadBank(t);
    return bank.questions.reduce((r, q) => {
      const v = answers[q.id.startsWith("common.") ? q.id : q.id.slice(t.length + 1)];
      if (v === undefined || !questionStates(bank, r).find((s) => s.question.id === q.id)!.visible) return r;
      return appendAnswer(bank, r, { question_id: q.id, value: parseValue(q, v), status: "confirmed", decided_by: "customer", decided_on: "2026-12-27" }, "owner", "answer", NOW);
    }, empty(t));
  };
  const full = (t: string, q: string) => (q.startsWith("common.") ? q : `${t}.${q}`);
  it.each(TRADES)("%s: the answers around it are handed over when nothing contradicts", (t) => {
    const r = confirmedRecord(t, FULL);
    expect(conflicts(r)).toEqual([]);
    expect(buildPrefill(loadBank(t), r).answers.map((a) => a.question_id)).toEqual(expect.arrayContaining(["rn.contact_method", "rn.booking", "rn.updater", "rn.news", "rn.update_items"]));
  });
  it.each(witnesses)("$t $key $w.answers: raised, and none of its answers is handed over", ({ t, key, w }) => {
    for (const answers of [w.answers, { ...FULL, ...w.answers }]) {
      const r = confirmedRecord(t, answers);
      expect(conflicts(r)).toContain(key);
      const involved = Object.keys(w.answers).filter((q) => !w.context?.includes(q)).map((q) => full(t, q));
      const p = buildPrefill(loadBank(t), r);
      for (const a of p.answers) {
        const row = INTAKE_MAP.find((m) => m.to === a.question_id)!;
        for (const q of [...row.from, ...(row.looks_at ?? [])]) expect(involved, a.question_id).not.toContain(full(t, q));
      }
      // still in the production spec
      for (const q of involved) expect(p.stays_in_spec).toContain(q);
    }
  });
  it("two marks of one question that contradict are not handed over either, for every such option", () => {
    for (const t of TRADES) for (const q of loadBank(t).questions) for (const o of q.options ?? []) {
      if (!o.alone) continue;
      const other = q.options!.find((x) => x !== o && !x.alone && !o.goes_with?.includes(x.value))!;
      const name = q.id.startsWith("common.") ? q.id : q.id.slice(t.length + 1);
      const r = confirmedRecord(t, { ...FULL, ...(name === "common.keep_from_site" ? { "common.existing_site": "has" } : {}), [name]: `${o.value},${other.value}` });
      expect(conflicts(r), q.id).toContain(`both_${q.id.split(".").pop()}`);
      expect(buildPrefill(loadBank(t), r).answers.flatMap((a) => a.from)).not.toContain(q.id);
    }
  });

  /**
   * Each errand and purpose × the questions that answer it (docs/design/hearing-system.md §6.1). A conflict key: the answer that
   * leaves it unanswered raises that. A sentence: why no choice can contradict it. A new option fails here until it is thought through.
   */
  const ERRANDS: Record<string, string[] | string> = {
    open_today: ["open_errand"], access: ["access_address", "access_parking"], allergy: ["allergy_errand"], goods: ["price_hidden", "items_hidden"], reserve: ["reserve_errand"],
    other: "お客様の言葉で書かれる。人が読む", soldout: ["soldout_errand"], bulk: ["bulk_errand"], gift: ["gift_errand"], shipping: ["ship_errand"],
    keep: "日持ちは後でもらう必須の事実。載せないという選び方が無い", seats: ["seats_errand", "seats_topics"], together: ["seats_errand", "together_topics"], takeout: ["takeout_errand"],
  };
  const PURPOSES: Record<string, string[] | string> = {
    new_customers: ["access_address"], fewer_wasted_trips: ["open_errand", "soldout_errand"], fewer_calls: ["open_errand"], more_orders: ["orders_purpose"],
    tell_story: "この店だけの物は言葉で聞く。写真なしでも文で伝えられる", recruit: "紙に募集の問いが無い。仕事（recruit_facts）として出す", other: "お客様の言葉で確かめる。人が読む",
  };
  const NO = { price_display: "hide", change_items: "not_shown", change_closed: "not_shown", change_soldout: "not_shown", "common.address_public": "private", parking: "not_mention", allergy: "store_only", booking: "none_needed", gift: "none", shipping: "no", takeout: "no" };
  it.each(TRADES)("%s: every errand and purpose is either checked against its questions or has a reason", (t) => {
    const bank = loadBank(t);
    const no = Object.fromEntries(Object.entries(NO).filter(([q]) => questionById(bank, q.startsWith("common.") ? q : `${t}.${q}`)));
    for (const [name, table] of [["errands", ERRANDS], ["purpose", PURPOSES]] as const)
      for (const o of questionById(bank, `${t}.${name}`)!.options!) {
        const want = table[o.value];
        expect(want, `${name} ${o.value}`).toBeTruthy();
        if (typeof want === "string") continue;
        const seen = ["none", "nosmoke"].flatMap((seat_topics) => conflicts(one(t, { ...no, ...(t === "cafe" ? { seat_topics } : {}), [name]: o.value })));
        for (const k of want) {
          expect(seen, `${name} ${o.value}`).toContain(k);
          expect(conflicts(one(t, no)), k).not.toContain(k); // it is this option that raises it
        }
      }
    expect(specOf(one(t, { purpose: "recruit" })).tasks.map((x) => x.key)).toContain("recruit_facts");
  });
  it("one decision is one line, and says to decide", () => {
    const r = one("bakery", { purpose: "new_customers,fewer_wasted_trips", errands: "soldout,access", change_soldout: "not_shown", "common.address_public": "private", parking: "own" });
    expect(conflicts(r).sort()).toEqual(["access_address", "soldout_errand"]);
    for (const c of specOf(r).brief!.conflicts) expect(c.text).toContain("決める");
    expect(conflicts(one("sweets", { purpose: "more_orders", ...NOT_BOOKED, shipping: "own_order" }))).toEqual([]);
    expect(conflicts(one("cafe", { errands: "seats,together", seat_topics: "number,kids" }))).toEqual([]);
  });
  it("an earlier version's choice (売り切れ・値段) is compared with that thing alone", () => {
    const old = (value: string, a: Record<string, string>) => {
      const r = clone(one("bakery", { ...SHOP, change_closed: "never", change_news: "never", change_items: "weekly", ...a, cms_one: "items" }));
      r.answers[r.answers.length - 1].value = value;
      return conflicts(r);
    };
    expect(old("soldout", { change_soldout: "not_shown", change_prices: "weekly" })).toEqual(["cms_wrong_type"]);
    expect(old("soldout", { change_soldout: "daily", soldout_how: "note_only" })).toEqual(["cms_wrong_type"]);
    expect(old("soldout", { change_soldout: "daily", soldout_how: "per_item" })).toEqual([]);
    expect(old("prices", { change_prices: "never" })).toEqual(["cms_wrong_type"]);
    expect(old("prices", { change_prices: "weekly" })).toEqual([]);
  });
});

describe("the printable sheet", () => {
  it.each(TRADES)("%s: each row of the table of changes has its own 決まり／まだ", (t) => {
    const html = renderSheetHtml(loadBank(t));
    const table = html.slice(html.indexOf('<table class="t">'), html.indexOf("</table>"));
    const [head, ...rows] = table.split("<tr>").slice(1);
    expect(head).toContain("決まり");
    expect(head).toContain("まだ");
    expect(rows.length).toBe(5);
    for (const r of rows) expect(r.match(/class="b"/g)!.length).toBe(7);
    const before = html.slice(0, html.indexOf('<table class="t">'));
    expect(before.slice(before.lastIndexOf("<section"))).not.toContain("決まり");
  });
  it("offers 「どれも無い」 for what may be photographed, and asks who holds the domain", () => {
    for (const t of TRADES) {
      expect(renderSheetHtml(loadBank(t))).toContain("どれも無い");
      expect(questionById(loadBank(t), "common.site_admin")!.plain).toContain("ドメイン");
    }
  });
  it("says it has no shop sheet for a trade without must-have questions, instead of crashing", () => {
    expect(() => renderSheetHtml(loadBank("automotive"))).toThrow(/SHEET_HTML_UNSUPPORTED.*自動車/);
  });

  it.each(TRADES)("%s: every question once, no JS, no outside file, no price or promise in the shop's wording", (t) => {
    const bank = loadBank(t);
    const html = renderSheetHtml(bank);
    const shop = html.split('<section class="staff">')[0];
    expect(sheetParts(bank).reduce((n, p) => n + p.questions.length, 0)).toBe(bank.questions.filter((q) => !q.retired).length);
    for (const q of bank.questions) expect(shop.includes((q.row ?? q.plain ?? q.prompt).replace(/"/g, "&quot;")), q.id).toBe(true);
    expect(html).not.toMatch(/<script|https?:\/\/|<img|<link/);
    expect(shop).not.toContain(`${t}.`);
    expect(shop).not.toMatch(/[0-9]\s*円|無料|格安|保証/);
    expect(shop).not.toMatch(/のとき）/); // conditions are in plain words
  });
});

describe("handing the answers to the customer chat (SR6)", () => {
  it("bakery: shared names pass; what differs is asked again; the rest stays in the spec", () => {
    const p = buildPrefill(loadBank("bakery"), fill(FICTIONAL_BAKERY));
    const v = Object.fromEntries(p.answers.map((a) => [a.question_id, a.value]));
    expect(v).toMatchObject({ "rn.contact_method": ["phone"], "rn.booking": "phone_only", "rn.updater": "self", "rn.update_items": ["hours", "news"], "rn.news": "want", "bakery.items": ["bread", "sweet"], "bakery.daily_change": "fixed", "bakery.allergy": "store_only" });
    expect(p.answers.find((a) => a.question_id === "bakery.items")!.dropped).toEqual(["savory"]);
    expect(v["rn.wish_free"]).toContain("窯の前に古い木の長机");
    expect(p.ask_again.map((a) => a.question_id)).toEqual(expect.arrayContaining(["rn.price_display", "rn.design_taste"]));
    expect(p.stays_in_spec).toEqual(expect.arrayContaining(["bakery.errands", "bakery.parking", "common.hours"]));
  });
  it("cafe: unconfirmed answers stay unconfirmed; topics are never turned into what the shop allows; 未定 is not handed over", () => {
    const p = buildPrefill(loadBank("cafe"), fill(FICTIONAL_CAFE));
    expect(p.answers.length).toBeGreaterThan(0); // few: most of its answers are behind a contradiction
    for (const a of p.answers) expect(a.status).toBe("unconfirmed");
    expect(p.ask_again.map((a) => a.question_id)).toEqual(expect.arrayContaining(["cafe.seats", "cafe.takeout", "rn.booking"]));
  });
  it("what the shop does not show is not handed over, and an unclear booking or frequency is asked again", () => {
    const conv = (trade: string, a: Record<string, string>) => {
      const p = buildPrefill(loadBank(trade), one(trade, a));
      return { v: Object.fromEntries(p.answers.map((x) => [x.question_id, x.value])), ask: Object.fromEntries(p.ask_again.map((x) => [x.question_id, x.why])), stays: p.stays_in_spec };
    };
    const shop = { "common.updater": "shop" };
    expect(conv("bakery", { ...shop, change_closed: "sometimes", change_news: "not_shown", cms_one: "notices" }).v["rn.update_items"]).toEqual(["hours"]);
    expect(conv("bakery", { ...shop, change_closed: "not_shown", change_news: "weekly", cms_one: "notices" }).v["rn.update_items"]).toEqual(["news"]);
    expect(conv("bakery", { ...shop, change_closed: "not_shown", change_news: "not_shown", cms_one: "notices" }).ask).toHaveProperty(["rn.update_items"]);
    expect(conv("bakery", { ...shop, change_items: "not_shown", cms_one: "items" }).ask).toHaveProperty(["rn.update_items"]);
    const ok = conv("bakery", { ...shop, change_items: "weekly", cms_one: "items" });
    expect(ok.v["rn.update_items"]).toEqual(["menu"]);
    expect(conv("cafe", { ...shop, change_items: "weekly", cms_one: "items" }).stays).toContain("cafe.change_items");
    expect(conv("bakery", { booking: "none_needed,want_system" }).ask).toHaveProperty(["rn.booking"]);
    // a wish outside the published range is decided first
    expect(conv("bakery", { booking: "want_system" }).ask).toHaveProperty(["rn.booking"]);
    expect(conv("bakery", { change_items: "sometimes" }).ask).toHaveProperty(["bakery.daily_change"]);
    expect(conv("bakery", { change_items: "weekly" }).v["bakery.daily_change"]).toBe("changes");
    // contradicting marks are never handed over
    expect(conv("bakery", { "common.contact_channels": "tel,visit" }).ask).toHaveProperty(["rn.contact_method"]);
  });
  it("the map names only questions that exist, and never hands over a hidden answer", () => {
    for (const t of Object.keys(INTAKE_TRADE)) for (const row of INTAKE_MAP) if (!row.trades || row.trades.includes(t)) for (const f of [...row.from, ...(row.looks_at ?? [])]) expect(questionById(loadBank(t), f.startsWith("common.") ? f : `${t}.${f}`), `${t} ${f}`).toBeTruthy();
    const bank = loadBank("bakery");
    let r = one("bakery", { "common.updater": "shop", cms_one: "items" });
    r = appendAnswer(bank, r, { question_id: "common.updater", value: "producer", reason: "言い直し（架空）" }, "owner", "edit", NOW);
    expect(questionStates(bank, r).find((s) => s.question.id === "bakery.cms_one")!.inactive).toBe(true);
    expect(buildPrefill(bank, r).answers.map((a) => a.question_id)).toEqual(["rn.updater"]);
  });
});
