import { describe, expect, it } from "vitest";
import { bankWarnings, listTrades, loadBank } from "@/lib/hearing/banks";
import { AUTOMOTIVE_PACK } from "@/lib/hearing/banks/automotive";
import { COMMON_PACK } from "@/lib/hearing/banks/common";
import { buildRequestMessage, renderQuestionSheet, requestMessageProblems } from "@/lib/hearing/documents";
import { appendAnswer, checkRecord, HearingError, nextQuestions, parseValue, progress, questionById, questionStates, validatePack } from "@/lib/hearing/engine";
import { HEARING_SCHEMA, type HearingRecord } from "@/lib/hearing/schema";
import { generateSpec, renderSpecMarkdown, type GenItem } from "@/lib/hearing/spec";
import { FICTIONAL_AUTO_ANSWERS, FICTIONAL_CASE_ID, FICTIONAL_TEXT_TOKEN } from "./fixtures/fictional-auto";

const NOW = "2026-12-03T10:00:00Z";
const bank = loadBank("automotive");
const empty = (): HearingRecord => ({
  schema: HEARING_SCHEMA,
  case_id: FICTIONAL_CASE_ID,
  fictional: true,
  trade: "automotive",
  bank_versions: bank.versions,
  started_on: "2026-12-03",
  started_by: "owner",
  answers: [],
  ledger_sync: [],
  revision: 0,
  updated_at: NOW,
});
const filled = (n = FICTIONAL_AUTO_ANSWERS.length) => FICTIONAL_AUTO_ANSWERS.slice(0, n).reduce((r, a) => appendAnswer(bank, r, a.input, a.by, "answer", NOW), empty());
const codes = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof HearingError) return e.findings.map((f) => f.code).concat(e.code);
    throw e;
  }
  return [];
};
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

describe("question bank", () => {
  it("every registered trade loads and validates (automotive first)", () => {
    expect(listTrades()).toContain("automotive");
    for (const t of listTrades()) expect(() => loadBank(t)).not.toThrow();
    for (const t of listTrades()) expect(bankWarnings(t)).toEqual([]);
    expect(validatePack(COMMON_PACK).problems).toEqual([]);
    expect(validatePack(AUTOMOTIVE_PACK, [validatePack(COMMON_PACK).pack!]).problems).toEqual([]);
  });
  it("an unregistered trade is refused with the extension point named", () => {
    expect(codes(() => loadBank("beauty"))).toContain("TRADE_NOT_REGISTERED");
  });
  it("marks every question first meeting or later collection; the first meeting asks only purpose/structure/publishing/update", () => {
    for (const q of bank.questions) {
      expect(["first_meeting", "later_collection"]).toContain(q.phase);
      if (q.phase === "first_meeting") expect(["purpose", "structure", "publishing", "update"]).toContain(q.area);
    }
    expect(bank.questions.filter((q) => q.phase === "first_meeting").length).toBeGreaterThan(10);
    expect(bank.questions.filter((q) => q.phase === "later_collection").length).toBeGreaterThan(5);
  });
  it("never asks for price amounts or contract terms", () => {
    for (const q of bank.questions) expect(["budget", "contract_terms"]).not.toContain(q.topic);
  });
  it("validatePack refuses broken data", () => {
    const common = validatePack(COMMON_PACK).pack!;
    const bad = clone(AUTOMOTIVE_PACK) as unknown as { questions: Record<string, unknown>[]; rules: Record<string, unknown>[]; sitemap: Record<string, unknown>[] };
    bad.questions[0].when = { q: "automotive.payment", answered: true }; // later in the bank
    bad.questions[1].when = { q: "automotive.services", has: "rocket" };
    bad.questions[2].phase = "first_meeting";
    bad.questions[2].area = "facts";
    bad.questions[3].topic = "customer_wish";
    bad.questions.push({ ...bad.questions[4], id: "automotive.services" });
    bad.questions.push({ id: "other.thing", phase: "later_collection", area: "facts", topic: "other", kind: "text", prompt: "x", options: [{ value: "a", label: "a" }, { value: "b", label: "b" }] });
    bad.rules.push({ id: "bad_page", add: { page_sections: [{ key: "zz", page: "nowhere", text: "x {name}" }] } });
    bad.sitemap.push({ id: "orphan", parent: "missing", title: "x", role: "x", sections: [] });
    bad.rules.push({ id: "leak", add: { features: [{ key: "leak", text: "対象: {labels:common.target}" }] } });
    bad.rules.push({ id: "promo", add: { photos: [{ key: "promo", text: "x", ask: "今月中に送っていただければ半額です" }] } });
    const p = validatePack(bad, [common]).problems.map((x) => x.code);
    for (const c of [
      "CONDITION_REFERS_TO_LATER_OR_UNKNOWN",
      "CONDITION_OPTION_UNKNOWN",
      "FIRST_MEETING_AREA",
      "RESERVED_TOPIC_NOT_MARKED",
      "QUESTION_ID_DUPLICATE",
      "QUESTION_ID_PREFIX",
      "TEXT_WITH_OPTIONS",
      "PAGE_SECTION_NODE_UNKNOWN",
      "TEMPLATE_PLACEHOLDER_UNKNOWN",
      "SITEMAP_PARENT_UNKNOWN",
      "TEMPLATE_ON_TEXT_QUESTION",
      "ASK_WORDING_PRICE_INCENTIVE",
      "ASK_WORDING_DEADLINE",
    ])
      expect(p).toContain(c);
  });
});

describe("branching and progress", () => {
  const visible = (r: HearingRecord, id: string) => questionStates(bank, r).find((s) => s.question.id === id)!.visible;
  const ans = (r: HearingRecord, question_id: string, raw: string, mode: "answer" | "edit" = "answer", reason?: string) =>
    appendAnswer(bank, r, { question_id, value: parseValue(questionById(bank, question_id)!, raw), reason }, "owner", mode, NOW);

  it("existing site → ask what to keep; none → do not", () => {
    expect(visible(empty(), "common.keep_from_site")).toBe(false);
    expect(visible(ans(empty(), "common.existing_site", "ある"), "common.keep_from_site")).toBe(true);
    expect(visible(ans(empty(), "common.existing_site", "none"), "common.keep_from_site")).toBe(false);
  });
  it("price display → tax notation only when prices are shown; price axis only for table/range/per item", () => {
    expect(visible(ans(empty(), "common.price_display", "range"), "common.tax_notation")).toBe(true);
    expect(visible(ans(empty(), "common.price_display", "none"), "common.tax_notation")).toBe(false);
    expect(visible(ans(empty(), "common.price_display", "per_case"), "automotive.price_axis")).toBe(false);
  });
  it("customer cars → consent handling and plates; LINE wants → setup; LINE has → id later", () => {
    const r = ans(empty(), "automotive.customer_cars", "with_consent");
    expect(visible(r, "automotive.consent_method")).toBe(true);
    expect(visible(r, "automotive.plate")).toBe(true);
    expect(visible(ans(empty(), "automotive.customer_cars", "no"), "automotive.plate")).toBe(false);
    expect(visible(ans(empty(), "common.line_account", "wants"), "common.line_setup")).toBe(true);
    expect(visible(ans(empty(), "common.line_account", "has"), "common.line_id")).toBe(true);
    expect(visible(ans(empty(), "common.line_account", "none"), "common.line_use")).toBe(false);
  });
  it("hiding a parent hides the whole branch; the old answer is kept as inactive", () => {
    let r = ans(empty(), "common.existing_site", "has");
    r = ans(r, "common.keep_from_site", "domain,写真");
    expect(nextQuestions(bank, r).map((q) => q.id)).not.toContain("common.keep_from_site");
    r = ans(r, "common.existing_site", "none", "edit", "聞き違い（架空）");
    expect(visible(r, "common.keep_from_site")).toBe(false);
    expect(progress(bank, r).inactive).toEqual(["common.keep_from_site"]);
    expect(r.answers.length).toBe(3);
  });
  it("next: first meeting before later collection; partial answers resume where they stopped", () => {
    const r = filled(5);
    const next = nextQuestions(bank, r);
    expect(next[0].phase).toBe("first_meeting");
    expect(next.map((q) => q.id)).not.toContain("common.purpose");
    expect(next.findIndex((q) => q.phase === "later_collection")).toBeGreaterThan(next.filter((q) => q.phase === "first_meeting").length - 1);
    expect(nextQuestions(bank, r, { phase: "later_collection" }).every((q) => q.phase === "later_collection")).toBe(true);
  });
  it("parses values by option value or label; 未定 and - are undecided", () => {
    const q = questionById(bank, "automotive.services")!;
    expect(parseValue(q, "coating、板金塗装")).toEqual(["coating", "bodywork"]);
    expect(parseValue(q, "未定")).toBeNull();
    expect(parseValue(questionById(bank, "common.existing_site")!, "-")).toBeNull();
    expect(codes(() => parseValue(q, "ロケット"))).toContain("VALUE_OPTION_UNKNOWN");
  });
});

describe("record rules (the case ledger's statuses and actor guards)", () => {
  it("Claude never records a confirmed answer, never replaces one, and owner cannot record a claude draft", () => {
    expect(codes(() => appendAnswer(bank, empty(), { question_id: "common.existing_site", value: "has", status: "confirmed", decided_by: "customer", decided_on: "2026-12-03" }, "claude", "answer", NOW))).toContain(
      "CONFIRMED_BY_CLAUDE_ACTOR",
    );
    const r = filled(3);
    expect(codes(() => appendAnswer(bank, r, { question_id: "common.existing_site", value: "none", reason: "x" }, "claude", "edit", NOW))).toContain("REPLACE_CONFIRMED_BY_CLAUDE_ACTOR");
    expect(codes(() => appendAnswer(bank, empty(), { question_id: "common.existing_site", value: "has", source: "claude_draft" }, "owner", "answer", NOW))).toContain("CLAUDE_DRAFT_NOT_BY_CLAUDE");
  });
  it("AI never drafts the customer's wishes", () => {
    const r = appendAnswer(bank, empty(), { question_id: "common.purpose", value: ["show_works"], source: "claude_draft", status: "producer_proposal" }, "claude", "answer", NOW);
    expect(checkRecord(r, bank).errors.map((e) => e.code)).toContain("AI_PROPOSES_RESERVED_TOPIC");
    const ok = appendAnswer(bank, empty(), { question_id: "automotive.works_fields", value: ["model"], source: "claude_draft", status: "producer_proposal" }, "claude", "answer", NOW);
    expect(checkRecord(ok, bank).errors).toEqual([]);
  });
  it("answer vs edit; edits keep the history with a reason", () => {
    const r = filled(3);
    expect(codes(() => appendAnswer(bank, r, { question_id: "common.purpose", value: ["recruit"] }, "owner", "answer", NOW))).toContain("ALREADY_ANSWERED");
    expect(codes(() => appendAnswer(bank, r, { question_id: "common.hours", value: "x" }, "owner", "edit", NOW))).toContain("NOT_ANSWERED");
    const e = appendAnswer(bank, r, { question_id: "common.purpose", value: ["recruit"], reason: "お客様が言い直した（架空）", ...{ status: "confirmed", decided_by: "customer", decided_on: "2026-12-03" } }, "owner", "edit", NOW);
    expect(checkRecord(e, bank).errors).toEqual([]);
    expect(e.answers.filter((a) => a.question_id === "common.purpose").map((a) => a.replaces)).toEqual([null, 1]);
    const noReason = clone(e);
    noReason.answers[noReason.answers.length - 1].reason = null;
    expect(checkRecord(noReason, bank).errors.map((x) => x.code)).toContain("EDIT_WITHOUT_REASON");
  });
  it("refuses inconsistent records", () => {
    const base = filled(4);
    const mut = (f: (r: HearingRecord) => void) => {
      const r = clone(base);
      f(r);
      return checkRecord(r, bank).errors.map((e) => e.code);
    };
    expect(mut((r) => (r.answers[0].decided_by = null))).toContain("CONFIRMED_WITHOUT_DECIDER");
    expect(mut((r) => (r.answers[1].decided_by = "owner"))).toContain("DECIDER_ON_OPEN_ITEM");
    expect(mut((r) => ((r.answers[2].value = null), (r.answers[2].decided_by = null), (r.answers[2].decided_on = null), (r.answers[2].status = "producer_proposal")))).toContain("UNDECIDED_NOT_UNCONFIRMED");
    expect(mut((r) => (r.answers[3].seq = 9))).toContain("SEQ_ORDER");
    expect(mut((r) => (r.answers[0].recorded_by = "claude"))).toContain("CONFIRMED_BY_CLAUDE");
    expect(mut((r) => (r.fictional = false))).toContain("FICTIONAL_MISMATCH");
    expect(mut((r) => ((r.answers[2].value = "rocket")))).toContain("VALUE_OPTION_UNKNOWN");
    expect(mut((r) => (r.answers[3].replaces = 1))).toContain("REPLACES_INVALID");
  });
});

describe("generated spec", () => {
  const spec = generateSpec(bank, filled(), { now: NOW, by: "claude" });
  const generated: GenItem[] = [...spec.pages.flatMap((p) => p.sections), ...spec.features, ...spec.cms, ...spec.photos, ...spec.materials, ...spec.tasks];

  it("labels: 確定 only for answers the customer/owner decided; every generated item is 提案", () => {
    expect(generated.length).toBeGreaterThan(20);
    for (const i of generated) expect(i.label).toBe("提案");
    for (const s of spec.sitemap) expect(s.label).toBe("提案");
    const byQ = new Map(spec.hearing_results.map((r) => [r.question_id, r]));
    expect(byQ.get("common.purpose")!.label).toBe("確定");
    expect(byQ.get("common.target")!.label).toBe("未確認"); // Claude recorded the customer's words
    expect(byQ.get("common.line_use")!.label).toBe("提案");
    expect(byQ.get("common.tax_notation")!.label).toBe("未確認"); // 未定
    expect(byQ.get("automotive.products")!.label).toBe("未確認"); // later collection, unanswered
    const confirmedCount = FICTIONAL_AUTO_ANSWERS.filter((a) => a.input.status === "confirmed").length;
    expect(spec.counts.hearing.確定).toBe(confirmedCount);
    expect(spec.counts.to_confirm).toBe(spec.unconfirmed.length);
    expect(spec.counts.generated.features).toBe(spec.features.length);
    expect(spec.counts.hearing.確定 + spec.counts.hearing.提案 + spec.counts.hearing.未確認).toBe(spec.hearing_results.length);
  });
  it("sitemap and pages follow the answers (one page per chosen service; sections only where they belong)", () => {
    const titles = spec.sitemap.map((s) => s.title);
    expect(titles).toEqual(expect.arrayContaining(["トップ", "サービス", "コーティング", "板金塗装", "依頼の前に知ること", "料金", "施工実績", "お知らせ"]));
    expect(titles).not.toContain("カーフィルム");
    const page = (id: string) => spec.pages.find((p) => p.id === id)!;
    expect(page("service_page:bodywork").sections.map((s) => s.key)).toContain("bodywork_axes");
    expect(page("service_page:coating").sections.map((s) => s.key)).not.toContain("bodywork_axes");
    expect(page("service_page:coating").sections.map((s) => s.key)).toContain("grade_table");
    expect(page("before_you_ask").sections.map((s) => s.key)).toContain("insurance_section");
  });
  it("features, CMS, photos, materials and tasks follow the branches", () => {
    const keys = (xs: GenItem[]) => xs.map((x) => x.key);
    expect(keys(spec.features)).toEqual(expect.arrayContaining(["tel_link", "contact_form", "line_link", "price_display", "cms", "photo_estimate"]));
    expect(keys(spec.features)).not.toContain("email_link");
    expect(keys(spec.cms)).toEqual(expect.arrayContaining(["shop_collection", "works", "news", "works_part_damage", "works_duration"]));
    expect(keys(spec.cms)).not.toContain("works_price_note"); // amount not chosen
    expect(keys(spec.photos)).toEqual(expect.arrayContaining(["exterior", "before_after", "customer_cars"]));
    expect(keys(spec.materials)).toEqual(expect.arrayContaining(["price_source", "old_site_content", "product_docs"]));
    expect(keys(spec.tasks)).toEqual(expect.arrayContaining(["resolve_unconfirmed", "line_open_guide", "consent_records", "consent_form_review", "plate_masking", "domain_ownership"]));
    const price = spec.features.find((f) => f.key === "price_display")!;
    expect(price.text).toContain("（未確認）"); // tax notation is 未定
    expect(price.basis_unconfirmed).toBe(true);
    expect(spec.features.find((f) => f.key === "tel_link")!.basis_unconfirmed).toBe(false);
  });
  it("tracks unconfirmed items: unanswered, 未定 and unconfirmed answers", () => {
    const u = new Map(spec.unconfirmed.map((x) => [x.question_id, x.reason]));
    expect(u.get("common.tax_notation")).toBe("未定");
    expect(u.get("automotive.bodywork_axis")).toBe("未確認の回答");
    expect(u.get("common.staff_faces")).toBe("未回答");
    expect(u.get("automotive.loaner_facts")).toBeUndefined(); // hidden by a branch (loaner not answered)
    expect(u.has("common.purpose")).toBe(false);
  });
  it("Identity Lock: free text appears only in the hearing results; no amounts are generated", () => {
    const json = JSON.stringify({ ...spec, hearing_results: [] });
    expect(json).not.toContain(FICTIONAL_TEXT_TOKEN);
    expect(JSON.stringify(spec.hearing_results)).toContain(FICTIONAL_TEXT_TOKEN);
    expect(JSON.stringify(generated)).not.toMatch(/[0-9０-９]\s*(円|万円)|[¥￥]/);
  });
  it("renders Markdown with every section and the labels", () => {
    const md = renderSpecMarkdown(spec, buildRequestMessage(spec));
    for (const h of ["ヒアリングの結果", "サイトマップの案", "必要な頁", "必要な機能", "CMS で管理する項目", "必要な写真", "必要な資料", "未確認の事項", "素材の依頼文", "制作タスク"]) expect(md).toContain(h);
    expect(md).toContain("【確定】");
    expect(md).toContain("【提案】");
    expect(md).toContain("【未確認】");
  });
});

describe("material-request message and question sheet", () => {
  const spec = generateSpec(bank, filled(), { now: NOW, by: "claude" });
  const msg = buildRequestMessage(spec);
  it("is polite Japanese with placeholders, lists what is still needed, and has no prices or promises", () => {
    expect(msg).toContain("{お客様名} 様");
    expect(msg).toContain("お世話になっております");
    expect(msg).toContain("ご無理のない範囲で");
    expect(msg).toContain("施工前と施工後の写真");
    expect(msg).toContain("扱っているコーティング剤・フィルムなどの商品名とメーカー");
    // the logo is a material, not a fact to tell
    const materialsBlock = msg.split("■ ご用意いただきたい写真")[0];
    expect(materialsBlock).toContain("ロゴのデータ");
    expect(msg).not.toContain("紹介したい設備"); // retired duplicate of the workshop photos
    expect(requestMessageProblems(msg)).toEqual([]);
    expect(msg).not.toContain(FICTIONAL_TEXT_TOKEN);
  });
  it("the wording guard catches amounts, discounts, promises and deadlines", () => {
    expect(requestMessageProblems("3万円で承ります")).toContain("AMOUNT");
    expect(requestMessageProblems("今なら無料です")).toContain("PRICE_INCENTIVE");
    expect(requestMessageProblems("必ず集客できます")).toContain("PROMISE");
    expect(requestMessageProblems("月末までに公開します")).toContain("DEADLINE");
    expect(requestMessageProblems("三万円から承ります")).toContain("AMOUNT");
    expect(requestMessageProblems("五千円")).toContain("AMOUNT");
    for (const w of ["無償で", "タダで", "特別価格", "キャンペーン中", "お値打ち"]) expect(requestMessageProblems(w)).toContain("PRICE_INCENTIVE");
    for (const w of ["今月中に", "今週中に", "最短で", "3日以内", "期限は", "5日で仕上げ", "十日まで", "年内に", "月末にお届け", "来月中旬", "すぐに対応", "一週間後"]) expect(requestMessageProblems(w)).toContain("DEADLINE");
    expect(requestMessageProblems("格安で")).toContain("PRICE_INCENTIVE");
  });
  it("the first-meeting sheet lists every first-meeting question with its branch, and nothing from later collection", () => {
    const sheet = renderQuestionSheet(bank);
    for (const q of bank.questions.filter((x) => x.phase === "first_meeting" && !x.retired)) expect(sheet).toContain(`\`${q.id}\``);
    expect(sheet).not.toContain("`automotive.main_service`"); // retired
    for (const q of bank.questions.filter((x) => x.phase === "later_collection")) expect(sheet).not.toContain(`\`${q.id}\``);
    expect(sheet).toMatch(/今のホームページから残したいものは何ですか（Q\d+ が「ある」のとき）/);
    expect(sheet).toContain("価格の金額・制作の料金・契約の条件はこのシートで扱わない");
    const later = renderQuestionSheet(bank, "later_collection");
    expect(later).toContain("`automotive.products`");
  });
});

describe("review fixes: record rules, hidden and revived answers, bank changes", () => {
  const ans = (r: HearingRecord, question_id: string, raw: string, mode: "answer" | "edit" = "answer", extra: Record<string, unknown> = {}) =>
    appendAnswer(bank, r, { question_id, value: parseValue(questionById(bank, question_id)!, raw), ...extra }, "owner", mode, NOW);
  const errs = (r: HearingRecord) => checkRecord(r, bank).errors.map((e) => e.code);

  it("refuses proposals on the customer's wishes, owner notes by Claude, proposals as customer words, and decisions dated after recording", () => {
    expect(errs(appendAnswer(bank, empty(), { question_id: "common.target", value: "x（架空）", status: "producer_proposal", source: "owner_note" }, "owner", "answer", NOW))).toContain("RESERVED_NOT_PROPOSAL");
    expect(errs(appendAnswer(bank, empty(), { question_id: "common.existing_site", value: "has", source: "owner_note" }, "claude", "answer", NOW))).toContain("OWNER_NOTE_BY_CLAUDE");
    expect(errs(appendAnswer(bank, empty(), { question_id: "common.existing_site", value: "has", status: "producer_proposal", source: "customer_words" }, "owner", "answer", NOW))).toContain("PROPOSAL_AS_CUSTOMER_WORDS");
    expect(errs(appendAnswer(bank, empty(), { question_id: "common.existing_site", value: "has", status: "confirmed", decided_by: "customer", decided_on: "2026-12-09" }, "owner", "answer", NOW))).toContain("DECIDED_AFTER_RECORDED");
  });
  it("refuses an answer to a question the branches hide", () => {
    expect(codes(() => ans(empty(), "common.keep_from_site", "domain"))).toContain("QUESTION_HIDDEN");
    expect(codes(() => ans(empty(), "automotive.main_service", "coating"))).toContain("QUESTION_UNKNOWN"); // retired
  });
  it("flags an answer that comes back after a branch hid it, until it is answered again", () => {
    let r = ans(empty(), "common.existing_site", "has");
    r = ans(r, "common.keep_from_site", "domain", "answer", { status: "confirmed", decided_by: "customer", decided_on: "2026-12-03" });
    r = ans(r, "common.existing_site", "none", "edit", { reason: "x" });
    r = ans(r, "common.existing_site", "has", "edit", { reason: "y" });
    const st = questionStates(bank, r).find((s) => s.question.id === "common.keep_from_site")!;
    expect(st.visible && st.revived).toBe(true);
    expect(progress(bank, r).revived).toEqual(["common.keep_from_site"]);
    const spec = generateSpec(bank, r, { now: NOW, by: "owner" });
    expect(spec.hearing_results.find((x) => x.question_id === "common.keep_from_site")!.label).toBe("未確認");
    expect(spec.unconfirmed.find((x) => x.question_id === "common.keep_from_site")!.reason).toBe("分岐で戻った回答");
    r = ans(r, "common.keep_from_site", "domain", "edit", { reason: "再確認（架空）", status: "confirmed", decided_by: "customer", decided_on: "2026-12-03" });
    expect(questionStates(bank, r).find((s) => s.question.id === "common.keep_from_site")!.revived).toBe(false);
  });
  it("per-case prices tie to the works amount; seo gates on the detail and service pages; profile candidates are future work", () => {
    let r = ans(empty(), "common.price_display", "per_case");
    let spec = generateSpec(bank, r, { now: NOW, by: "claude" });
    expect(spec.cms.map((c) => c.key)).toContain("works_price_note");
    expect(spec.tasks.map((t) => t.key)).toContain("per_case_amount_check");
    r = ans(r, "automotive.works_fields", "amount,model");
    spec = generateSpec(bank, r, { now: NOW, by: "claude" });
    expect(spec.tasks.map((t) => t.key)).not.toContain("per_case_amount_check");
    expect(spec.pages.find((p) => p.id === "works_detail")!.role).toContain("§11.1");
    expect(spec.tasks.map((t) => t.key)).toContain("seo_quality_gate");
    expect(spec.profile_mapping.status).toBe("future_work");
    expect(spec.profile_mapping.candidates.map((c) => c.key)).toContain("inquiryLinks");
    expect(spec.profile_mapping.candidates.find((c) => c.key === "inquiryLinks")!.label).toBe("未確認");
    expect(renderSpecMarkdown(spec, buildRequestMessage(spec))).toContain("お客様に確認が要る項目:");
  });
  it("warns about a condition on a retired question", () => {
    const common = validatePack(COMMON_PACK).pack!;
    const p = clone(AUTOMOTIVE_PACK) as unknown as { questions: Record<string, unknown>[] };
    p.questions.push({ id: "automotive.after_retired", phase: "first_meeting", area: "structure", topic: "other", kind: "text", prompt: "x", when: { q: "automotive.main_service", answered: true } });
    const res = validatePack(p, [common]);
    expect(res.problems).toEqual([]);
    expect(res.warnings.map((w) => w.code)).toContain("RETIRED_DEPENDENCY");
  });
});
