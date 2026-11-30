import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { summarizeAll, summarizeCase } from "@/lib/case-ledger/aggregate";
import { validateCase } from "@/lib/case-ledger/check";
import { columnsOf, coerce } from "@/lib/case-ledger/columns";
import { leaksIn, publicLearnings } from "@/lib/case-ledger/learnings";
import { CaseRecord } from "@/lib/case-ledger/schema";
import { readXlsx, unzip, writeXlsx, zip } from "@/lib/case-ledger/xlsx";

const FIXTURE_DIR = join(__dirname, "fixtures");
const fixture = () => JSON.parse(readFileSync(join(FIXTURE_DIR, "CASEF-202612-001.json"), "utf8"));
const parsed = () => CaseRecord.parse(fixture());
const codes = (input: unknown) => validateCase(input).errors.map((e) => e.code);

function pool(): CaseRecord {
  return CaseRecord.parse({
    ...fixture(),
    case_id: "CASEF-POOL-202612",
    title: "営業プール 2026-12",
    pseudonym: "pool-202612",
    private_terms: [],
    trade: "other",
    stage: "lead",
    stage_history: [{ stage: "lead", on: "2026-12-01", by: "owner", note: null }],
    links: { sales_prospect_id: null, sales_outreach_id: null, private_csv_ref: null, source_sha256: null },
    hearing: [],
    materials: [],
    spec_changes: [],
    documents: [],
    payments: [],
    improvement_notes: [],
    time_entries: [{ id: "T-0001", date: "2026-12-02", minutes: 120, kind: "owner_bound", purpose: "sales", stage: "S1", actor: "owner", basis: "estimated", started_at: null, ended_at: null, ai_pool: null, ai_runs: null, note: null }],
    expenses: [{ id: "E-0001", date: "2026-12-02", amount_jpy: 1000, category: "travel", paid_by: "second_root", reimbursable: false, basis: "estimated", receipt_ref: null, entered_by: "owner", note: null }],
  });
}

describe("fictional fixture", () => {
  it("is valid with no warnings", () => {
    const res = validateCase(fixture(), { today: "2026-12-10" });
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
  });
  it("every case file committed in the repo is fictional (CASEF-, fictional: true)", () => {
    for (const f of readdirSync(FIXTURE_DIR).filter((n) => n.endsWith(".json"))) {
      const j = JSON.parse(readFileSync(join(FIXTURE_DIR, f), "utf8"));
      expect(j.fictional).toBe(true);
      expect(j.case_id).toMatch(/^CASEF-/);
    }
  });
});

describe("rules: people decide, AI never does", () => {
  it("an AI draft can never be confirmed", () => {
    const j = fixture();
    Object.assign(j.hearing[1], { status: "confirmed", decided_by: "owner", decided_on: "2026-12-05" });
    expect(codes(j)).toContain("AI_DRAFT_CONFIRMED");
  });
  it("confirmed needs a decider; open items have none", () => {
    const j = fixture();
    j.hearing[0].decided_by = null;
    j.hearing[2].decided_by = "customer";
    expect(codes(j)).toEqual(expect.arrayContaining(["CONFIRMED_WITHOUT_DECIDER", "DECIDER_ON_OPEN_ITEM"]));
  });
  it("the decider can never be claude (schema)", () => {
    const j = fixture();
    j.hearing[0].decided_by = "claude";
    expect(codes(j)).toContain("SCHEMA");
  });
  it("AI never drafts price, contract terms or customer wishes", () => {
    const j = fixture();
    Object.assign(j.hearing[1], { topic: "contract_terms" });
    expect(codes(j)).toContain("AI_PROPOSES_RESERVED_TOPIC");
  });
  it("a confirmed item recorded by Claude is refused, even with evidence", () => {
    const j = fixture();
    j.hearing[3].recorded_by = "claude";
    expect(codes(j)).toContain("CONFIRMED_BY_CLAUDE");
  });
  it("document amounts are entered by the owner only", () => {
    const j = fixture();
    j.documents[0].entered_by = "claude";
    expect(codes(j)).toContain("AMOUNT_NOT_OWNER_ENTERED");
  });
  it("Claude's contract judgements need evidence (scope, revision count, due date, payment label)", () => {
    const j = fixture();
    j.spec_changes[1].scope = "in_scope";
    expect(codes(j)).toContain("CONTRACT_JUDGEMENT_WITHOUT_EVIDENCE");
    j.spec_changes[1].evidence_ref = "notes/owner-scope.md";
    expect(codes(j)).not.toContain("CONTRACT_JUDGEMENT_WITHOUT_EVIDENCE");
    const k = fixture();
    Object.assign(k.documents[3], { entered_by: "claude", amount_jpy_tax_included: null });
    expect(codes(k)).toContain("CONTRACT_JUDGEMENT_WITHOUT_EVIDENCE");
  });
  it("a spec change is approved by a person with a date, never recorded by Claude", () => {
    const j = fixture();
    j.spec_changes[0].approved_on = null;
    j.spec_changes[1].approved_by = "owner";
    expect(codes(j)).toEqual(expect.arrayContaining(["APPROVED_WITHOUT_APPROVER", "APPROVER_ON_OPEN_CHANGE"]));
    const k = fixture();
    k.spec_changes[0].recorded_by = "claude";
    expect(codes(k)).toContain("APPROVAL_BY_CLAUDE");
  });
  it("a material is verified only with settled rights and consent", () => {
    const j = fixture();
    Object.assign(j.materials[1], { status: "verified", verified_on: "2026-12-09", verified_by: "owner" });
    expect(codes(j)).toContain("MATERIAL_RIGHTS_INCOMPLETE");
    const k = fixture();
    Object.assign(k.materials[0], { people_in_material: "yes", person_consent: "none" });
    expect(codes(k)).toContain("MATERIAL_RIGHTS_INCOMPLETE");
  });
});

describe("rules: time is who × what; ids; pseudonyms; pools", () => {
  it("customer_wait ⇔ waiting, actor matches kind", () => {
    const j = fixture();
    j.time_entries[7].purpose = "case_production";
    j.time_entries[0].actor = "claude";
    expect(codes(j)).toEqual(expect.arrayContaining(["WAIT_PURPOSE_MISMATCH", "ACTOR_KIND_MISMATCH"]));
  });
  it("AI time records its capacity pool and runs; non-AI time has none", () => {
    const j = fixture();
    j.time_entries[3].ai_pool = null;
    j.time_entries[8].ai_runs = null;
    j.time_entries[0].ai_runs = 2;
    expect(codes(j)).toEqual(expect.arrayContaining(["AI_POOL_MISSING", "AI_RUNS_MISSING", "AI_FIELDS_ON_NON_AI"]));
  });
  it("measured minutes cannot exceed the clock", () => {
    const j = fixture();
    j.time_entries[0].minutes = 90;
    expect(codes(j)).toContain("MINUTES_EXCEED_CLOCK");
  });
  it("contracted / paid / closed / lost / cancelled are never recorded by claude", () => {
    const j = fixture();
    j.stage_history[2].by = "claude";
    expect(codes(j)).toContain("STAGE_DECIDED_BY_CLAUDE");
    for (const stage of ["lost", "cancelled"]) {
      const k = fixture();
      k.stage = stage;
      k.stage_history.push({ stage, on: "2026-12-12", by: "claude", note: null });
      expect(codes(k)).toContain("STAGE_DECIDED_BY_CLAUDE");
    }
  });
  it("private terms: required for a real case, a warning for a fictional one; pools are exempt", () => {
    const j = fixture();
    j.private_terms = [];
    expect(codes(j)).not.toContain("PRIVATE_TERMS_EMPTY");
    expect(validateCase(j).warnings.map((w) => w.code)).toContain("PRIVATE_TERMS_EMPTY");
    expect(codes({ ...j, case_id: "CASE-202612-001", fictional: false })).toContain("PRIVATE_TERMS_EMPTY");
    expect(validateCase(pool()).warnings.map((w) => w.code)).not.toContain("PRIVATE_TERMS_EMPTY");
  });
  it("an open case with no stage change for over 60 days is flagged", () => {
    const warn = (today: string) => validateCase(fixture(), { today }).warnings.map((w) => w.code);
    expect(warn("2027-02-04")).not.toContain("OPEN_CASE_STALE");
    expect(warn("2027-02-05")).toContain("OPEN_CASE_STALE");
    expect(validateCase(pool(), { today: "2027-06-01" }).warnings.map((w) => w.code)).not.toContain("OPEN_CASE_STALE");
  });
  it("the fictional flag follows the id", () => {
    const j = fixture();
    j.fictional = false;
    expect(codes(j)).toContain("FICTIONAL_MISMATCH");
  });
  it("row ids are unique", () => {
    const j = fixture();
    j.time_entries[1].id = "T-0001";
    expect(codes(j)).toContain("ROW_ID_DUPLICATE");
  });
  it("a pseudonym is never Issue-like, the title or a private term", () => {
    for (const p of ["S380", "s380", "PR417", "263", "I-263"]) {
      const j = fixture();
      j.pseudonym = p;
      expect(codes(j)).toContain("PSEUDONYM_IDENTIFYING");
    }
    const k = fixture();
    k.private_terms.push("bakery");
    expect(codes(k)).toContain("PSEUDONYM_IDENTIFYING");
    const t = fixture();
    t.title = "F-bakery-1 の店";
    expect(codes(t)).toContain("PSEUDONYM_IDENTIFYING");
  });
  it("a sales pool holds sales time, expenses and notes only", () => {
    expect(validateCase(pool()).errors).toEqual([]);
    const j = { ...pool(), documents: fixture().documents };
    expect(codes(j)).toContain("POOL_ROW_NOT_ALLOWED");
    const k = pool();
    k.time_entries[0].purpose = "case_production";
    expect(codes(k)).toContain("POOL_PURPOSE_NOT_SALES");
  });
});

describe("aggregate", () => {
  const s = summarizeCase(parsed());
  it("reports both axes without double counting", () => {
    expect(s.minutes.owner_bound).toEqual({ sales: 40, case_production: 165, first_time_rnd: 90, reusable_asset: 60, waiting: 0 });
    expect(s.minutes.ai_processing.case_production).toBe(47);
    expect(s.minutes.customer_wait.waiting).toBe(2880);
    expect(s.owner_hours.case_only).toBe(3.42);
    expect(s.owner_hours.all_in).toBe(5.92);
    expect(s.ai).toMatchObject({ hours: 0.78, runs: 4, cash_cost_jpy: 0 });
    expect(s.ai.by_pool).toEqual({ chatgpt_subscription: { minutes: 7, runs: 1 }, claude_subscription: { minutes: 40, runs: 3 } });
  });
  it("keeps measured and estimated apart (wait time excluded), owner time on its own", () => {
    expect(s.time_basis).toEqual({ measured_minutes: 242, estimated_minutes: 160, basis: "mixed" });
    expect(s.owner_time_basis).toEqual({ measured_minutes: 195, estimated_minutes: 160, basis: "mixed" });
    expect(s.warnings).toContain("HOURS_INCLUDE_ESTIMATES");
  });
  it("cost, revenue, profit and hourly rate; output tax only, flagged as not the tax payable", () => {
    expect(s.cost_jpy).toMatchObject({ total: 440, measured: 440, estimated: 0, customer_paid: 1650 });
    expect(s.revenue_jpy).toEqual({ contracted: 50000, invoiced: 25000, received: 25000, known: true });
    expect(s.tax.output_tax_in_revenue_jpy).toBe(2272);
    expect(s.warnings.some((w) => w.startsWith("COSTS_TAX_INCLUDED_NO_INPUT_CREDIT"))).toBe(true);
    expect(s.profit_jpy).toBe(22288);
    expect(s.hourly_jpy).toEqual({ case_only: 6523, all_in: 3767 });
    expect(s.revisions_used).toBe(1);
    expect(s.hearing).toEqual({ confirmed: 2, producer_proposal: 1, unconfirmed: 1 });
    expect(s.materials).toMatchObject({ verified: 1, received: 1, requested: 1, rights_incomplete: 2 });
  });
  it("an amended contract supersedes the earlier one; rejected invoices are not invoiced", () => {
    const r = parsed();
    r.documents.push({ id: "D-0005", kind: "contract", status: "signed", label: null, amount_jpy_tax_included: 60000, entered_by: "owner", issued_on: "2026-12-09", due_on: null, related_doc_id: "D-0002", doc_ref: null, note: "変更契約" });
    Object.assign(r.documents[3], { status: "sent", issued_on: "2026-12-09" });
    expect(summarizeCase(r).revenue_jpy).toMatchObject({ contracted: 60000, invoiced: 50000 });
    r.documents[3].status = "rejected";
    expect(summarizeCase(r).revenue_jpy.invoiced).toBe(25000);
  });
  it("no payment → no profit, no rate", () => {
    const r = parsed();
    r.payments = [];
    const t = summarizeCase(r);
    expect(t.profit_jpy).toBeNull();
    expect(t.hourly_jpy).toEqual({ case_only: null, all_in: null });
    expect(t.warnings.some((w) => w.startsWith("REVENUE_NOT_RECEIVED"))).toBe(true);
  });
  it("unknown tax treatment is flagged", () => {
    const r = parsed();
    r.tax_treatment = "unknown";
    const t = summarizeCase(r);
    expect(t.profit_jpy).toBe(24560);
    expect(t.warnings.some((w) => w.startsWith("TAX_TREATMENT_UNKNOWN"))).toBe(true);
  });
  it("totals recompute the rate; open cases stay out of the all-in rate", () => {
    expect(summarizeAll([parsed()])).toMatchObject({ cases: 1, cases_with_revenue: 1, finished_cases: 0, open_cases_excluded: 1, profit_jpy_cases_with_revenue: 22288, hourly_jpy_case_only: 6517, hourly_jpy_all_in: null });
  });
  it("probe: the all-in rate counts a lost case's cost and hours, and the sales pool", () => {
    const paid = parsed();
    paid.stage = "paid";
    paid.stage_history.push({ stage: "paid", on: "2026-12-20", by: "owner", note: null });
    const lost = CaseRecord.parse({
      ...pool(),
      case_id: "CASEF-202612-002",
      title: "架空の失注の店",
      pseudonym: "F-lost-1",
      trade: "cafe",
      stage: "lost",
      stage_history: [
        { stage: "lead", on: "2026-12-01", by: "owner", note: null },
        { stage: "lost", on: "2026-12-15", by: "owner", note: null },
      ],
      time_entries: [{ ...pool().time_entries[0], minutes: 60 }],
      expenses: [{ ...pool().expenses[0], amount_jpy: 5000 }],
    });
    expect(validateCase(paid).ok && validateCase(lost).ok).toBe(true);
    // (25,000 − 2,272 − 440 − 5,000) / (5.92 + 1)
    expect(summarizeAll([paid, lost])).toMatchObject({ finished_cases: 2, open_cases_excluded: 0, all_in: { basis: "finished_cases_and_pools", net_jpy: 17288, owner_hours: 6.92 }, hourly_jpy_all_in: 2498 });
    // + the pool: −1,000 yen, +2 hours
    expect(summarizeAll([paid, lost, pool()])).toMatchObject({ pool_owner_hours: 2, pool_cost_jpy: 1000, cost_jpy: 6440, hourly_jpy_all_in: 1826 });
  });
});

describe("learnings", () => {
  it("exports only the anonymised summary, month only", () => {
    expect(publicLearnings(parsed())).toEqual([{ pseudonym: "F-bakery-1", trade: "bakery", area: "materials", recorded_on: "2026-12", summary: expect.stringContaining("素材の受け取り") }]);
  });
  it("probe titles: parts of the title do not block ordinary notes; a private term still blocks a learning", () => {
    const j = fixture();
    j.title = "こむぎ堂 ホームページ制作 (架空)";
    j.private_terms = ["こむぎ堂"];
    j.improvement_notes[0].public_summary = "ホームページ制作で、素材の受け取りに 2 日の待ちが出た。";
    expect(validateCase(j).errors).toEqual([]);
    j.improvement_notes[0].public_summary = "こむぎ堂の素材が遅れた";
    expect(codes(j)).toContain("LEARNING_NOT_ANONYMOUS");
    const p = { ...pool(), improvement_notes: [{ ...fixture().improvement_notes[0], public_summary: "営業プールの時間が 2 時間あった" }] };
    expect(validateCase(p).errors).toEqual([]);
  });
  it("a leaking summary on an ordinary (not publishable) note is a warning, not a refusal", () => {
    const j = fixture();
    Object.assign(j.improvement_notes[1], { public_summary: "見本通りの棚だった" });
    const res = validateCase(j);
    expect(res.errors).toEqual([]);
    expect(res.warnings.map((w) => w.code)).toContain("SUMMARY_NOT_ANONYMOUS");
  });
  it("catches the title, private terms (substrings, full-width), contacts and amounts", () => {
    const r = parsed();
    const c = (t: string) => leaksIn(t, r).map((l) => l.code);
    expect(c("架空ベーカリー見本さんの件")).toContain("PRIVATE_TERM");
    expect(c("棚が見本通りだった")).toContain("PRIVATE_TERM");
    const ascii = { ...r, private_terms: ["Yamada"] };
    expect(leaksIn("ＹＡＭＡＤＡさんの店", ascii).map((l) => l.code)).toContain("PRIVATE_TERM");
    expect(c("連絡は 052-123-4567 へ")).toContain("PHONE");
    expect(c("見積は 50,000 円")).toContain("YEN_AMOUNT");
    expect(c("￥５００００")).toContain("YEN_AMOUNT");
    expect(c("https://example.jp を参照")).toContain("URL");
    const j = fixture();
    j.improvement_notes[0].public_summary = "見本通りの写真が遅れた";
    expect(codes(j)).toContain("LEARNING_NOT_ANONYMOUS");
  });
});

describe("coercion (cells and CLI values)", () => {
  const col = (t: "time_entries" | "expenses", k: string) => columnsOf(t).find((c) => c.key === k)!;
  it("reads what Excel and people type", () => {
    expect(coerce(col("time_entries", "date"), 46358)).toBe("2026-12-02");
    expect(coerce(col("time_entries", "date"), "2026/12/3")).toBe("2026-12-03");
    expect(coerce(col("time_entries", "date"), "２０２６／１２／３")).toBe("2026-12-03");
    expect(coerce(col("time_entries", "started_at"), "2026-12-03 9:05")).toBe("2026-12-03T09:05+09:00");
    expect(coerce(col("expenses", "amount_jpy"), "1,650円")).toBe(1650);
    expect(coerce(col("expenses", "amount_jpy"), "１，６５０円")).toBe(1650);
    expect(coerce(col("expenses", "amount_jpy"), "￥１６５０")).toBe(1650);
    expect(coerce(col("expenses", "reimbursable"), "いいえ")).toBe(false);
    expect(coerce(col("time_entries", "minutes"), "  ")).toBeNull();
  });
  it("columns follow the schema (enum options included)", () => {
    expect(col("time_entries", "kind")).toMatchObject({ type: "enum", options: ["owner_bound", "ai_processing", "customer_wait"] });
    expect(columnsOf("payments").find((c) => c.key === "confirmed_by")).toMatchObject({ type: "enum", options: ["owner"] });
  });
});

describe("xlsx", () => {
  const rebuild = (patch: Record<string, string>) => {
    const files = new Map(unzip(writeXlsx([{ name: "s", rows: [["x"]] }])));
    for (const [k, v] of Object.entries(patch)) files.set(k, Buffer.from(v));
    return zip([...files].map(([name, data]) => ({ name, data })));
  };
  it("round-trips text, numbers, booleans, Japanese, escapes and a literal _x0041_", () => {
    const buf = writeXlsx([
      { name: "表", rows: [["a [x]", "b"], ["架空 & <堂>", 12.5], [true, null, " lead "], ["_x0041_ と _x005F_"]], freezeHeader: true, validations: [{ col: 0, fromRow: 2, toRow: 10, list: ["x", "y"] }] },
      { name: "_meta", rows: [["k", "v"]], hidden: true },
    ]);
    const back = readXlsx(buf);
    expect(back.map((s) => [s.name, s.hidden])).toEqual([
      ["表", false],
      ["_meta", true],
    ]);
    expect(back[0].rows).toEqual([["a [x]", "b"], ["架空 & <堂>", 12.5], [true, null, " lead "], ["_x0041_ と _x005F_"]]);
  });
  it("is deterministic and a valid zip", () => {
    const a = writeXlsx([{ name: "s", rows: [["x"]] }]);
    const b = writeXlsx([{ name: "s", rows: [["x"]] }]);
    expect(a.equals(b)).toBe(true);
    expect([...unzip(a).keys()]).toContain("xl/workbook.xml");
  });
  it("reads shared strings, keeps <si/> indices and drops furigana (as Excel saves Japanese)", () => {
    const buf = rebuild({
      "xl/sharedStrings.xml": '<sst><si/><si><r><t>架空</t></r><r><t>堂</t></r><rPh sb="0" eb="1"><t>カクウ</t></rPh></si><si><t>次</t></si></sst>',
      "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="2"><c t="s"><v>1</v></c><c><v>46359</v></c><c t="s"><v>2</v></c><c t="s"><v>0</v></c></row></sheetData></worksheet>',
    });
    expect(readXlsx(buf)[0].rows).toEqual([[], ["架空堂", 46359, "次", ""]]);
  });
  it("refuses the 1904 date system, a relationship that leaves the package, and what is not a workbook", () => {
    const wb = unzip(writeXlsx([{ name: "s", rows: [["x"]] }])).get("xl/workbook.xml")!.toString();
    expect(() => readXlsx(rebuild({ "xl/workbook.xml": wb.replace("<bookViews>", '<workbookPr date1904="1"/><bookViews>') }))).toThrow("XLSX_DATE1904_UNSUPPORTED");
    const rels = unzip(writeXlsx([{ name: "s", rows: [["x"]] }])).get("xl/_rels/workbook.xml.rels")!.toString();
    expect(() => readXlsx(rebuild({ "xl/_rels/workbook.xml.rels": rels.replace("worksheets/sheet1.xml", "../../etc/passwd") }))).toThrow("XLSX_BAD_RELATIONSHIP");
    expect(readXlsx(rebuild({ "xl/_rels/workbook.xml.rels": rels.replace("worksheets/sheet1.xml", "worksheets/../worksheets/sheet1.xml") }))[0].rows).toEqual([["x"]]);
    expect(() => readXlsx(Buffer.from("not a zip at all, definitely not"))).toThrow("XLSX_NOT_ZIP");
  });
});
