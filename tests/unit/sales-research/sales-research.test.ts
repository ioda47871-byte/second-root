import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { OwnerAction, OwnerGate } from "@/lib/case-ledger/actor";
import { summarizeAll } from "@/lib/case-ledger/aggregate";
import { createCase, loadCase } from "@/lib/case-ledger/store";
import { CaseRecord } from "@/lib/case-ledger/schema";
import { readXlsx, writeXlsx, type Cell, type SheetOut } from "@/lib/case-ledger/xlsx";
import { checkResearchRules, effectiveArm, validateResearch } from "@/lib/sales-research/check";
import { R_SHEET_NAMES } from "@/lib/sales-research/columns";
import { evaluatorInput, evaluationRow, parseEvidenceValue } from "@/lib/sales-research/evaluate";
import { DERIVED_NOTE_PREFIX, withResearchSales } from "@/lib/sales-research/ledger-bridge";
import { ResearchRecord } from "@/lib/sales-research/schema";
import {
  addResearchRow,
  evaluateCandidates,
  exportResearchCsv,
  importResearchWorkbook,
  initResearch,
  loadResearch,
  recordPath,
  resolveResearchRoot,
  saveResearch,
  writeResearchWorkbook,
} from "@/lib/sales-research/store";
import { publicSummary, summarizeResearch } from "@/lib/sales-research/summary";
import { ResearchImportError } from "@/lib/sales-research/workbook";
import { assignComparisonArm, evaluateCandidate } from "@/lib/sales/targeting/cross-trade-evaluator";

// Track B Stage 1: the private sales research record. Fictional businesses and example domains only.

const NOW = "2026-12-12T09:00:00Z";
/** A trusted owner gate, injected in unit tests only (the CLI uses the terminal gate; a Claude session never is the owner). */
const trusted: OwnerGate = () => {};
const OWNER = { actor: "owner" as const, ownerGate: trusted };
const FIXTURES = join(__dirname, "fixtures");
const fixture = (): ResearchRecord => ResearchRecord.parse(JSON.parse(readFileSync(join(FIXTURES, "fictional-research.json"), "utf8")));
const ledgerFixture = () => CaseRecord.parse(JSON.parse(readFileSync(join(__dirname, "..", "case-ledger", "fixtures", "CASEF-202612-001.json"), "utf8")));
/** The fictional case the fixture links C-0001 to: opened on the link day, no rows of its own yet. */
const linkedCase = () =>
  CaseRecord.parse({ ...ledgerFixture(), case_id: "CASEF-202612-002", opened_on: "2026-12-12", stage: "lead", stage_history: [{ stage: "lead", on: "2026-12-12", by: "owner", note: null }], time_entries: [], expenses: [] });

const tmpDirs: string[] = [];
function tmpRoot(): string {
  const d = mkdtempSync(join(tmpdir(), "sales-research-test-"));
  tmpDirs.push(d);
  return join(d, "business", "sales-research");
}
afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
});

/** A store holding the fixture (written through saveResearch, so every guard runs). */
function fixtureStore(): string {
  const root = tmpRoot();
  initResearch(root, { ...OWNER, startedOn: "2026-12-01", salt: "fixture-study-2612", fictional: true, now: NOW });
  const f = fixture();
  saveResearch(root, { ...f, revision: 1 }, { ...OWNER, expectRevision: 1, now: NOW });
  return root;
}
const codesOf = (fn: () => unknown): string[] => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ResearchImportError) return e.problems.map((p) => p.code);
    const f = (e as { findings?: Array<{ code: string }> }).findings;
    if (f?.length) return f.map((x) => x.code);
    if (e instanceof Error) return [e.message];
  }
  return [];
};
const errorCodes = (r: ResearchRecord) => checkResearchRules(r).errors.map((e) => e.code);
const warningCodes = (r: ResearchRecord) => checkResearchRules(r).warnings.map((e) => e.code);

describe("the fictional fixture", () => {
  it("is valid, fictional, uses example domains only and has the computed arms", () => {
    const res = validateResearch(JSON.parse(readFileSync(join(FIXTURES, "fictional-research.json"), "utf8")));
    expect(res.errors).toEqual([]);
    const r = res.record!;
    expect(r.fictional).toBe(true);
    for (const e of r.evidence) if (e.url) expect(new URL(e.url).hostname).toMatch(/(^|\.)example\.com$/);
    for (const c of r.candidates) expect(c.comparison_arm).toBe(assignComparisonArm(c.id, r.study.salt));
    for (const c of r.candidates) expect(c.label).toContain("架空");
  });

  it("every research record kept in the repository is fictional", () => {
    for (const name of readdirSync(FIXTURES).filter((n) => n.endsWith(".json"))) {
      const j = JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
      expect(j.fictional, name).toBe(true);
    }
  });

  it("records everything the owner listed", () => {
    const r = fixture();
    const c1 = r.candidates[0];
    expect(c1.found_how).toBeTruthy(); // how it was found
    expect(c1.trade).toBe("automotive"); // trade
    expect(r.evidence.some((e) => e.candidate_id === c1.id && e.provenance === "public_source" && e.url)).toBe(true); // public evidence + URL
    expect(r.evidence.some((e) => e.kind === "site_problem")).toBe(true); // web problems
    expect(c1.proposal_reason).toBeTruthy(); // reason for proposing
    expect(r.evidence.some((e) => e.provenance === "introducer")).toBe(true); // unconfirmed context, kept apart
    expect(r.hypotheses.some((h) => h.status === "open")).toBe(true); // hypotheses, kept apart
    const s = summarizeResearch(r).per_candidate[0];
    expect(s.prep_minutes).toBeGreaterThan(0); // sales prep time
    expect(s.demo_minutes).toBeGreaterThan(0); // demo production time
    expect(r.contacts.find((x) => x.event === "sent")?.method).toBe("email"); // sales method
    expect(r.contacts.map((x) => x.event)).toEqual(expect.arrayContaining(["reply", "meeting", "won", "no_reply"])); // results
    expect(r.costs.length).toBeGreaterThan(0); // sales costs
    expect(r.evaluations[0]).toMatchObject({ evaluator: "cross-trade-evaluator@1" }); // evaluator snapshot
    expect(r.dnc_checks.every((k) => k.recorded_by === "owner")).toBe(true); // hand DNC check date
  });
});

describe("refused inferences (the evaluator's refused-topic check)", () => {
  const withCandidate = (patch: Record<string, unknown>) => {
    const r = fixture();
    Object.assign(r.candidates[0], patch);
    return r;
  };
  it("refuses income, profit, ability to pay, IT skill and motivation in free text", () => {
    for (const text of ["売上が少なそうなので提案", "支払い能力がありそう", "ITリテラシーが低い店主", "やる気がなさそう", "利益が出ていない"]) {
      expect(errorCodes(withCandidate({ proposal_reason: text })), text).toContain("TEXT_FORBIDDEN_INFERENCE");
    }
  });
  it("refuses such hypotheses", () => {
    const r = fixture();
    r.hypotheses[0].text = "予算がない店なので安い案が合う";
    expect(errorCodes(r)).toContain("HYPOTHESIS_FORBIDDEN_INFERENCE");
  });
  it("refuses hypotheses with links or contact details", () => {
    const r = fixture();
    r.hypotheses[0].text = "https://example.com の構成に寄せる";
    expect(errorCodes(r)).toContain("HYPOTHESIS_REFUSED");
  });
  it("keeps what the business itself said as a lost reason (shop_words)", () => {
    const r = fixture();
    const sent = r.contacts.find((x) => x.candidate_id === "C-0002" && x.event === "no_reply")!;
    Object.assign(sent, { event: "lost", reason: "今は忙しいので不要と言われた", reason_kind: "shop_words" });
    expect(errorCodes(r)).toEqual([]);
    Object.assign(sent, { reason_kind: null });
    expect(errorCodes(r)).toContain("REASON_KIND_MISMATCH");
  });
});

describe("contacts", () => {
  it("need a clear hand DNC / exclusion / duplicate check on or before the first send", () => {
    const r = fixture();
    r.dnc_checks = r.dnc_checks.filter((k) => k.candidate_id !== "C-0001");
    expect(errorCodes(r)).toContain("CONTACT_BEFORE_DNC_CHECK");
    const late = fixture();
    late.dnc_checks.find((k) => k.candidate_id === "C-0001")!.checked_on = "2026-12-04";
    expect(errorCodes(late)).toContain("CONTACT_BEFORE_DNC_CHECK");
  });
  it("are refused after a DNC hit, an opt-out or an exclusion", () => {
    const hit = fixture();
    hit.dnc_checks.push({ ...hit.dnc_checks[0], id: "K-0009", checked_on: "2026-12-03", result: "hit" });
    expect(errorCodes(hit)).toContain("CONTACT_AFTER_DNC_HIT");
    const incomplete = fixture();
    incomplete.dnc_checks[0].exclusion_list = false;
    expect(errorCodes(incomplete)).toContain("DNC_CHECK_INCOMPLETE");
    const opted = fixture();
    opted.contacts.push({ ...opted.contacts.find((x) => x.event === "no_reply")!, id: "R-0090", date: "2026-12-19", event: "opt_out" });
    opted.contacts.push({ ...opted.contacts.find((x) => x.candidate_id === "C-0002" && x.event === "sent")!, id: "R-0091", date: "2026-12-20" });
    expect(errorCodes(opted)).toContain("CONTACT_AFTER_OPT_OUT");
    expect(warningCodes(opted)).toContain("OPT_OUT_ADD_TO_DNC");
    const excluded = fixture();
    excluded.dnc_checks.push({ ...excluded.dnc_checks[0], id: "K-0010", candidate_id: "C-0003" });
    excluded.contacts.push({ ...excluded.contacts[0], id: "R-0092", candidate_id: "C-0003", date: "2026-12-05" });
    expect(errorCodes(excluded)).toContain("CONTACT_TO_EXCLUDED");
  });
  it("other results need an earlier send; sent needs a method; reply needs its kind", () => {
    const r = fixture();
    r.contacts = r.contacts.filter((x) => !(x.candidate_id === "C-0001" && x.event === "sent"));
    expect(errorCodes(r)).toContain("CONTACT_WITHOUT_SENT");
    const m = fixture();
    m.contacts[0].method = null;
    expect(errorCodes(m)).toContain("METHOD_MISSING");
    const k = fixture();
    k.contacts.find((x) => x.event === "reply")!.reply_kind = null;
    expect(errorCodes(k)).toContain("REPLY_KIND_MISMATCH");
  });
  it("warn on referral / manual contact (outside today's channel rules) and on a hold verdict", () => {
    const r = fixture();
    expect(warningCodes(r)).toContain("CONTACT_OUTSIDE_CURRENT_CHANNEL_RULES");
    r.evaluations.find((v) => v.candidate_id === "C-0001")!.verdict = "hold";
    expect(warningCodes(r)).toContain("CONTACT_ON_HOLD_VERDICT");
  });
});

describe("facts vs context, effort, links", () => {
  it("a public fact needs its URL and source; context from an introducer has none", () => {
    const r = fixture();
    r.evidence[0].url = null;
    expect(errorCodes(r)).toContain("PUBLIC_FACT_WITHOUT_SOURCE");
    const n = fixture();
    n.evidence.find((e) => e.provenance === "introducer")!.url = "https://fictional-exterior.example.com/";
    expect(errorCodes(n)).toContain("NON_PUBLIC_WITH_SOURCE");
    const v = fixture();
    v.evidence[0].value = "去年";
    expect(errorCodes(v)).toContain("EVIDENCE_VALUE_INVALID");
  });
  it("a fictional record refuses real-looking URLs", () => {
    const r = fixture();
    r.evidence[0].url = "https://placeholder-shop.zz/about";
    expect(errorCodes(r)).toContain("FICTIONAL_URL_NOT_EXAMPLE");
  });
  it("after the case link, sales time and costs belong to the case ledger", () => {
    const r = fixture();
    r.effort.push({ ...r.effort[0], id: "T-0099", date: "2026-12-13" });
    expect(errorCodes(r)).toContain("EFFORT_AFTER_CASE_LINK");
    const c = fixture();
    c.costs.push({ ...c.costs[0], id: "E-0099", date: "2026-12-20" });
    expect(errorCodes(c)).toContain("COST_AFTER_CASE_LINK");
  });
  it("AI time names its pool and runs; demo is stage S5", () => {
    const r = fixture();
    const ai = r.effort.find((t) => t.kind === "ai_processing")!;
    ai.ai_pool = null;
    expect(errorCodes(r)).toContain("AI_POOL_MISSING");
    const s = fixture();
    s.effort.find((t) => t.activity === "demo")!.stage = "S1";
    expect(errorCodes(s)).toContain("EFFORT_STAGE_MISMATCH");
  });
  it("the arm is the computed one; a pseudonym may not be the name or an Issue-like number", () => {
    const r = fixture();
    r.candidates[0].comparison_arm = r.candidates[0].comparison_arm === "with_demo" ? "without_demo" : "with_demo";
    expect(errorCodes(r)).toContain("ARM_NOT_ASSIGNED");
    const p = fixture();
    p.candidates[0].pseudonym = "S380";
    expect(errorCodes(p)).toContain("PSEUDONYM_IDENTIFYING");
  });
  it("a case is linked to one candidate only, with a matching fictional id", () => {
    const r = fixture();
    r.case_links.push({ ...r.case_links[0], id: "L-0002", candidate_id: "C-0002" });
    expect(errorCodes(r)).toContain("CASE_ALREADY_LINKED");
    const f = fixture();
    f.case_links[0].case_id = "CASE-202612-001";
    expect(errorCodes(f)).toContain("FICTIONAL_MISMATCH");
  });
});

describe("review fixes: cutoff, DNC freshness, inference fields", () => {
  it("from min(linked_on, case opened_on) on — the day itself included — time belongs to the ledger", () => {
    const r = fixture();
    r.effort.push({ ...r.effort[0], id: "T-0099", date: "2026-12-12" });
    expect(errorCodes(r)).toContain("EFFORT_AFTER_CASE_LINK");
    const ok = fixture();
    ok.effort.push({ ...ok.effort[0], id: "T-0099", date: "2026-12-11" });
    expect(errorCodes(ok)).toEqual([]);
  });
  it("refuses a link dated after the case was opened", () => {
    const r = fixture();
    r.case_links[0].linked_on = "2026-12-13";
    expect(errorCodes(r)).toContain("LINK_AFTER_CASE_OPENED");
  });
  it("a clear check older than 30 days before a send is an error; on one day a hit wins over a clear", () => {
    const old = fixture();
    old.dnc_checks.find((k) => k.candidate_id === "C-0001")!.checked_on = "2026-11-01";
    expect(errorCodes(old)).toContain("DNC_CHECK_OLD");
    for (const order of ["hit-first", "clear-first"]) {
      const r = fixture();
      const clear = r.dnc_checks.find((k) => k.candidate_id === "C-0001")!;
      const hit = { ...clear, id: "K-0050", result: "hit" as const };
      r.dnc_checks = order === "hit-first" ? [hit, ...r.dnc_checks] : [...r.dnc_checks, hit];
      expect(errorCodes(r), order).toContain("CONTACT_AFTER_DNC_HIT");
    }
  });
  it("an inference word in an observation field is a warning to read, not a refusal", () => {
    const r = fixture();
    r.candidates[0].found_how = "求人の頁に「忙しい時期の応援」とあった";
    r.evidence[0].note = "メニューに稼働日の記載";
    expect(errorCodes(r)).toEqual([]);
    expect(warningCodes(r)).toContain("TEXT_POSSIBLE_INFERENCE");
    const d = fixture();
    d.decisions[0].reason = "売上が少なそうなので除外";
    expect(errorCodes(d)).toContain("TEXT_FORBIDDEN_INFERENCE");
  });
  it("ordinary words are not refused in the reason for proposing", () => {
    for (const text of ["支払いは現金のみ", "パソコン教室を併設", "お忙しい方にも当日仕上げと公開", "予算ありの相談を受け付けると公開", "カードで払える", "面倒見のよさを掲げている", "設備の稼働状況を掲載"]) {
      const r = fixture();
      r.candidates[0].proposal_reason = text;
      expect(errorCodes(r), text).toEqual([]);
    }
  });
});

describe("store: private, atomic, actor rules", () => {
  it("refuses a root inside a git work tree or $HOME", () => {
    expect(codesOf(() => resolveResearchRoot(join(__dirname, "x")))).toEqual(["ROOT_FORBIDDEN_GIT_TREE"]);
    expect(codesOf(() => resolveResearchRoot(process.env.HOME))).toEqual(["ROOT_FORBIDDEN_HOME"]);
  });
  it("writes 0700 directories and a 0600 file, without leftovers, and checks the revision", () => {
    const root = fixtureStore();
    expect(statSync(root).mode & 0o777).toBe(0o700);
    expect(statSync(recordPath(root)).mode & 0o777).toBe(0o600);
    expect(readdirSync(root).filter((n) => n.includes(".tmp-") || n.endsWith(".lock"))).toEqual([]);
    const rec = loadResearch(root);
    expect(codesOf(() => saveResearch(root, rec, { ...OWNER, expectRevision: rec.revision - 1 }))).toEqual(["REVISION_CONFLICT"]);
  });
  it("only the owner records contact results, DNC checks, links, decisions and meeting resolutions", () => {
    const root = fixtureStore();
    expect(codesOf(() => addResearchRow(root, "contacts", { candidate_id: "C-0002", date: "2026-12-19", event: "lost" }, { actor: "claude" }))).toContain("CONTACT_BY_CLAUDE_ACTOR");
    expect(codesOf(() => addResearchRow(root, "dnc_checks", { candidate_id: "C-0002", checked_on: "2026-12-19", dnc_list: true, exclusion_list: true, existing_prospects: true, keys_checked: "name", result: "clear" }, { actor: "claude" }))).toContain("DNC_CHECK_BY_CLAUDE_ACTOR");
    expect(codesOf(() => addResearchRow(root, "decisions", { candidate_id: "C-0002", date: "2026-12-19", kind: "hold", reason: "保留" }, { actor: "claude" }))).toContain("DECISION_BY_CLAUDE_ACTOR");
    expect(codesOf(() => addResearchRow(root, "case_links", { candidate_id: "C-0002", case_id: "CASEF-202612-002", linked_on: "2026-12-19" }, { actor: "claude" }))).toContain("CASE_LINK_BY_CLAUDE_ACTOR");
    expect(codesOf(() => addResearchRow(root, "hypotheses", { candidate_id: "C-0002", recorded_on: "2026-12-19", topic: "other", text: "反証", status: "refuted", resolves: "Y-0001" }, { actor: "claude" }))).toContain("RESOLUTION_BY_CLAUDE_ACTOR");
    const ok = addResearchRow(root, "contacts", { candidate_id: "C-0002", date: "2026-12-19", event: "lost", reason: "他社に決めたと言われた", reason_kind: "shop_words" }, OWNER);
    expect(ok.record.contacts.at(-1)!.recorded_by).toBe("owner");
  });
  it("sets the recorder and the arm itself; typed values and typed evaluations are refused", () => {
    const root = fixtureStore();
    expect(codesOf(() => addResearchRow(root, "effort", { candidate_id: "C-0002", date: "2026-12-05", minutes: 5, kind: "owner_bound", activity: "follow_up", stage: "S7", actor: "owner", basis: "measured", recorded_by: "owner" }, OWNER))).toContain("RECORDER_FIELD_IS_SET_BY_ACTOR");
    const base = { registered_on: "2026-12-05", label: "架空の美容室 (架空)", pseudonym: "F-beauty-1", trade: "salon", origin: "discovery", found_how: "検索", proposal_reason: "予約がポータルだけで店の事実の置き場が無い" };
    expect(codesOf(() => addResearchRow(root, "candidates", { ...base, comparison_arm: "with_demo" }, { actor: "claude" }))).toContain("ARM_IS_ASSIGNED");
    expect(codesOf(() => addResearchRow(root, "evaluations", { candidate_id: "C-0001" }, { actor: "claude" }))).toContain("EVALUATION_IS_COMPUTED");
    const added = addResearchRow(root, "candidates", base, { actor: "claude" });
    const c = added.record.candidates.at(-1)!;
    expect(c).toMatchObject({ id: "C-0004", recorded_by: "claude", comparison_arm: assignComparisonArm("C-0004", "fixture-study-2612") });
  });
  it("Claude's cost rows need a receipt that exists in the store", () => {
    const root = fixtureStore();
    const row = { candidate_id: "C-0002", date: "2026-12-04", amount_jpy: 300, category: "postage", basis: "measured" };
    expect(codesOf(() => addResearchRow(root, "costs", row, { actor: "claude" }))).toContain("COST_WITHOUT_RECEIPT");
    expect(codesOf(() => addResearchRow(root, "costs", { ...row, receipt_ref: "files/receipt-1.pdf" }, { actor: "claude" }))).toContain("EVIDENCE_FILE_MISSING");
    writeFileSync(join(root, "files", "receipt-1.pdf"), "x");
    expect(addResearchRow(root, "costs", { ...row, receipt_ref: "files/receipt-1.pdf" }, { actor: "claude" }).rowId).toBe("E-0002");
  });
});

describe("evaluator snapshots", () => {
  it("are the evaluator's own result for the evidence observed by that day, appended", () => {
    const root = fixtureStore();
    const before = loadResearch(root);
    const r = evaluateCandidates(root, { on: "2026-12-20", actor: "claude", candidateIds: ["C-0002"], now: NOW });
    const snap = r.record.evaluations.find((v) => v.id === r.added[0])!;
    const direct = evaluateCandidate(evaluatorInput(before, before.candidates[1], "2026-12-20"));
    expect(snap).toMatchObject({ verdict: direct.verdict, score: direct.score, web_gap: direct.byCriterion.web_gap });
    expect(r.record.evaluations.length).toBe(before.evaluations.length + 1);
  });
  it("pass only evaluator fact types (proposed sig_* signals are recorded, not scored) and keep introducer context unscored", () => {
    const r = fixture();
    const input = evaluatorInput(r, r.candidates[1], "2026-12-20");
    expect(input.facts.some((f) => String(f.kind).startsWith("sig_"))).toBe(false);
    const e = evaluateCandidate(input);
    expect(e.warnings).toContainEqual({ code: "UNSCORED_NON_PUBLIC_FACT", id: r.evidence.find((x) => x.provenance === "introducer")!.id });
  });
  it("record hold reasons and the exclusion as flat codes", () => {
    const r = fixture();
    const ex = evaluationRow(r, r.candidates[2], "2026-12-03", "claude");
    expect(ex.verdict).toBe("exclude");
    expect(ex.exclusions).toBe("sales_contact_refused");
    const hold = { ...r, evidence: r.evidence.filter((e) => !(e.candidate_id === "C-0002" && e.kind === "website_status")) };
    expect(evaluationRow(hold, r.candidates[1], "2026-12-03", "claude").hold_reasons).toBe("website_unknown");
  });
  it("parse typed evidence values by kind", () => {
    expect(parseEvidenceValue("operating_since_year", "２００９")).toBe(2009);
    expect(parseEvidenceValue("site_problem", "no_https")).toBe("no_https");
    expect(parseEvidenceValue("sig_irregular_posting", "はい")).toBe(true);
    expect(parseEvidenceValue("website_status", "maybe")).toBeNull();
  });
});

describe("summary", () => {
  it("groups by the effective arm (owner override) among priority / consider candidates only", () => {
    const r = fixture();
    expect(effectiveArm(r, r.candidates[1])).toBe("without_demo");
    const s = summarizeResearch(r);
    const armed = Object.values(s.by_arm).reduce((a, g) => a + g.candidates, 0);
    expect(armed).toBe(s.per_candidate.filter((x) => x.verdict === "priority" || x.verdict === "consider").length);
    expect(s.total.enough_for_decision).toBe(false);
    expect(s.by_signal.sig_b2b_referral_work.with.candidates).toBe(2);
  });
  it("the public view has groups only: no labels, pseudonyms, areas or URLs", () => {
    const text = JSON.stringify(publicSummary(fixture()));
    expect(text).not.toMatch(/架空|F-auto|example\.com|名古屋/);
  });
});

describe("workbook and CSV", () => {
  const sheetsOf = (root: string) => readXlsx(readFileSync(writeResearchWorkbook(root)));
  const typeRow = (sheets: SheetOut[], name: string, values: Record<string, unknown>) => {
    const t = sheets.find((s) => s.name === name)!;
    const keys = t.rows[0].map((h) => /\[(\w+)\]/.exec(String(h))![1]);
    t.rows.push(keys.map((k) => (values[k] ?? null) as Cell));
  };
  const save = (sheets: SheetOut[], path: string) => writeFileSync(path, writeXlsx(sheets.map((s) => ({ name: s.name, rows: s.rows, hidden: s.hidden }))));

  it("imports new rows (a new candidate referenced by pseudonym) once, even when re-imported", () => {
    const root = fixtureStore();
    const sheets = sheetsOf(root);
    typeRow(sheets, R_SHEET_NAMES.candidates, { registered_on: "2026-12-06", label: "架空の食堂 (架空)", pseudonym: "F-food-1", trade: "restaurant", origin: "discovery", found_how: "地図の頁から", proposal_reason: "臨時休業の知らせが SNS だけにある" });
    typeRow(sheets, R_SHEET_NAMES.evidence, { candidate_id: "F-food-1", kind: "sig_facts_only_in_images", value: "true", provenance: "public_source", source_type: "sns_post", url: "https://sns.example.com/f-food-1", observed_on: "2026-12-06" });
    const file = join(root, "in.xlsx");
    save(sheets, file);
    const first = importResearchWorkbook(root, file, { actor: "claude", now: NOW });
    expect(first.added).toEqual({ candidates: ["C-0004"], evidence: [expect.stringMatching(/^F-\d{4}$/)] });
    const rec = loadResearch(root);
    expect(rec.evidence.at(-1)!.candidate_id).toBe("C-0004");
    expect(rec.candidates.at(-1)!.comparison_arm).toBe(assignComparisonArm("C-0004", rec.study.salt));
    const again = importResearchWorkbook(root, file, { actor: "claude", now: NOW });
    expect(again.unchanged).toBe(true);
    expect(again.skipped).toBe(2);
  });
  it("refuses edited or removed rows, and a contact result imported by Claude", () => {
    const root = fixtureStore();
    const edited = sheetsOf(root);
    edited.find((s) => s.name === R_SHEET_NAMES.effort)!.rows[1][3] = 999;
    save(edited, join(root, "e.xlsx"));
    expect(codesOf(() => importResearchWorkbook(root, join(root, "e.xlsx"), OWNER))).toContain("EDITED_EXISTING_ROW");
    const removed = sheetsOf(root);
    removed.find((s) => s.name === R_SHEET_NAMES.costs)!.rows.splice(1, 1);
    save(removed, join(root, "r.xlsx"));
    expect(codesOf(() => importResearchWorkbook(root, join(root, "r.xlsx"), OWNER))).toContain("ROW_REMOVED_IN_WORKBOOK");
    const contact = sheetsOf(root);
    typeRow(contact, R_SHEET_NAMES.contacts, { candidate_id: "C-0002", date: "2026-12-19", event: "lost" });
    save(contact, join(root, "c.xlsx"));
    expect(codesOf(() => importResearchWorkbook(root, join(root, "c.xlsx"), { actor: "claude" }))).toContain("CONTACT_BY_CLAUDE_ACTOR");
    expect(loadResearch(root).revision).toBe(2); // nothing was written
  });
  it("exports CSV with a BOM and formula-looking text escaped", () => {
    const root = fixtureStore();
    addResearchRow(root, "hypotheses", { candidate_id: "C-0002", recorded_on: "2026-12-05", topic: "other", text: "=事例の頁を先に作る" }, { actor: "claude" });
    const files = exportResearchCsv(root);
    const hyp = readFileSync(files.find((f) => f.endsWith("research-hypotheses.csv"))!, "utf8");
    expect(hyp.charCodeAt(0)).toBe(0xfeff);
    expect(hyp).toContain(",'=事例の頁を先に作る,");
    expect(statSync(files[0]).mode & 0o777).toBe(0o600);
  });
});

describe("ledger bridge: one canonical place for pre-case sales time", () => {
  const minutesOf = (research: ResearchRecord, cand: string) => research.effort.filter((e) => e.candidate_id === cand).reduce((a, e) => a + e.minutes, 0);

  it("derives unlinked time into the month's sales pool and linked time into the case, without copying", () => {
    const research = fixture();
    const ledger = [ledgerFixture(), linkedCase()];
    const before = JSON.stringify(ledger);
    const b = withResearchSales(ledger, research);
    expect(JSON.stringify(ledger)).toBe(before); // inputs untouched
    expect(b.synthesized_pools).toEqual(["CASEF-POOL-202612"]);
    expect(b.warnings).toEqual([]);
    const pool = b.records.find((r) => r.case_id === "CASEF-POOL-202612")!;
    const linked = b.records.find((r) => r.case_id === "CASEF-202612-002")!;
    expect(pool.time_entries.reduce((a, t) => a + t.minutes, 0)).toBe(minutesOf(research, "C-0002") + minutesOf(research, "C-0003"));
    const derived = linked.time_entries.filter((t) => t.note?.startsWith(DERIVED_NOTE_PREFIX));
    expect(derived.reduce((a, t) => a + t.minutes, 0)).toBe(minutesOf(research, "C-0001"));
    expect(derived.every((t) => t.purpose === "sales")).toBe(true);
    expect(linked.expenses.some((e) => e.note?.startsWith(DERIVED_NOTE_PREFIX) && e.amount_jpy === 1240)).toBe(true);
    expect(b.derived_time_entries).toBe(research.effort.length);
  });
  it("feeds the ledger's all-in totals (pool hours) exactly once", () => {
    const research = fixture();
    const owner = (cands: string[]) => research.effort.filter((e) => cands.includes(e.candidate_id) && e.kind === "owner_bound").reduce((a, e) => a + e.minutes, 0) / 60;
    const all = summarizeAll(withResearchSales([linkedCase()], research).records);
    expect(all.pool_owner_hours).toBeCloseTo(owner(["C-0002", "C-0003"]), 2);
    expect(summarizeAll(withResearchSales([linkedCase()], research).records).pool_owner_hours).toBe(all.pool_owner_hours);
  });
  it("a link to a case missing from the ledger counts the time in the month's pool, with a warning", () => {
    const research = fixture();
    const b = withResearchSales([], research);
    expect(b.warnings.map((w) => w.code)).toEqual(["LINKED_CASE_NOT_IN_LEDGER"]);
    const pool = b.records.find((r) => r.case_id === "CASEF-POOL-202612")!;
    expect(pool.time_entries.reduce((a, t) => a + t.minutes, 0)).toBe(research.effort.reduce((a, e) => a + e.minutes, 0));
  });
  it("reports possible double entries: copied rows, sales rows before the link, pool rows matching research time", () => {
    const research = fixture();
    const copied = linkedCase();
    copied.time_entries.push({ ...ledgerFixture().time_entries[0], id: "T-0001", note: `${DERIVED_NOTE_PREFIX} C-0001/T-0001 research` });
    expect(withResearchSales([copied], research).warnings.map((w) => w.code)).toContain("LEDGER_ROW_COPIES_RESEARCH");
    const early = linkedCase();
    early.time_entries.push({ ...ledgerFixture().time_entries[0], id: "T-0001", date: "2026-12-12", purpose: "sales", note: null });
    expect(withResearchSales([early], research).warnings.map((w) => w.code)).toContain("LEDGER_SALES_ROW_BEFORE_LINK");
    const c2 = research.effort.find((e) => e.candidate_id === "C-0002")!;
    const pool = { ...linkedCase(), case_id: "CASEF-POOL-202612", time_entries: [{ ...ledgerFixture().time_entries[0], id: "T-0001", date: c2.date, minutes: c2.minutes, purpose: "sales" as const, note: null }] };
    const codes = withResearchSales([linkedCase(), pool], research).warnings.map((w) => w.code);
    expect(codes).toContain("LEDGER_POOL_ROW_MATCHES_RESEARCH");
  });
});

describe("owner gate (the case ledger's ActorOpts): every owner write passes it, Claude never does", () => {
  it("an owner write without a gate is refused", () => {
    const root = fixtureStore();
    const before = readFileSync(recordPath(root), "utf8");
    const noGate = { actor: "owner" } as unknown as typeof OWNER;
    expect(codesOf(() => addResearchRow(root, "contacts", { candidate_id: "C-0002", date: "2026-12-19", event: "lost" }, noGate))).toEqual(["OWNER_GATE_REQUIRED: a write by the owner needs the owner's gate"]);
    expect(readFileSync(recordPath(root), "utf8")).toBe(before);
  });
  it("the gate sees the owner-only rows, after validation, and a refusal writes nothing", () => {
    const root = fixtureStore();
    const seen: Array<[string, OwnerAction[]]> = [];
    const recording: OwnerGate = (id, actions) => void seen.push([id, actions]);
    addResearchRow(root, "contacts", { candidate_id: "C-0002", date: "2026-12-19", event: "lost" }, { actor: "owner", ownerGate: recording });
    expect(seen).toEqual([["sales-research", [{ ref: expect.stringMatching(/^contacts:R-\d{4}$/), reasons: ["contact_result"], amount_jpy: null }]]]);
    // an invalid owner write fails validation before the gate is asked
    seen.length = 0;
    expect(codesOf(() => addResearchRow(root, "contacts", { candidate_id: "C-0003", date: "2026-12-19", event: "meeting" }, { actor: "owner", ownerGate: recording }))).toContain("CONTACT_WITHOUT_SENT");
    expect(seen).toEqual([]);
    const refusing: OwnerGate = () => {
      throw new Error("OWNER_CONFIRMATION_MISMATCH");
    };
    const before = readFileSync(recordPath(root), "utf8");
    expect(codesOf(() => addResearchRow(root, "decisions", { candidate_id: "C-0002", date: "2026-12-19", kind: "hold", reason: "保留" }, { actor: "owner", ownerGate: refusing }))).toEqual(["OWNER_CONFIRMATION_MISMATCH"]);
    expect(readFileSync(recordPath(root), "utf8")).toBe(before);
  });
  it("an ordinary owner row still passes the gate (with no owner-only items); Claude's writes never call it", () => {
    const root = fixtureStore();
    const seen: OwnerAction[][] = [];
    const recording: OwnerGate = (_id, actions) => void seen.push(actions);
    addResearchRow(root, "effort", { candidate_id: "C-0002", date: "2026-12-05", minutes: 5, kind: "owner_bound", activity: "follow_up", stage: "S7", actor: "owner", basis: "measured" }, { actor: "owner", ownerGate: recording });
    expect(seen).toEqual([[]]);
    addResearchRow(root, "hypotheses", { candidate_id: "C-0002", recorded_on: "2026-12-05", topic: "other", text: "事例を部位で分ける可能性" }, { actor: "claude", ownerGate: recording });
    expect(seen).toHaveLength(1);
  });
});

describe("CLIs", () => {
  const REPO = join(__dirname, "..", "..", "..");
  const tsx = join(REPO, "node_modules", ".bin", "tsx");
  /** Piped stdio (no terminal); the child's environment is built per call, without the session's markers. */
  const cli = (script: string, args: string[], opts: { session?: boolean; env?: Record<string, string> } = {}) => {
    const env: NodeJS.ProcessEnv = { NODE_ENV: "test" };
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|SR_LEDGER_ACTOR|SR_BUSINESS_ROOT|SR_SALES_RESEARCH_ROOT)$/.test(k)) env[k] = v;
    if (opts.session) env.CLAUDECODE = "1";
    Object.assign(env, opts.env ?? {});
    return spawnSync(tsx, [join(REPO, "scripts", script), ...args], { encoding: "utf8", env, input: "", stdio: "pipe", timeout: 60_000 });
  };

  it("research CLI in a Claude session: the actor is claude, an owner claim is refused, nothing is written", () => {
    const root = fixtureStore();
    const before = readFileSync(recordPath(root), "utf8");
    const add = ["add", "contact", "--root", root, "candidate_id=F-ext-1", "date=2026-12-19", "event=lost"];
    const r = cli("sales-research/cli.ts", add, { session: true });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("CONTACT_BY_CLAUDE_ACTOR");
    const claim = cli("sales-research/cli.ts", [...add, "--by", "owner"], { session: true });
    expect(claim.status).toBe(2);
    expect(claim.stderr).toContain("OWNER_CLAIM_FROM_CLAUDE_SESSION");
    expect(readFileSync(recordPath(root), "utf8")).toBe(before);
  }, 60_000);

  it("research CLI outside a session: no actor is a usage error; an owner write without a terminal is refused", () => {
    const root = fixtureStore();
    const before = readFileSync(recordPath(root), "utf8");
    expect(cli("sales-research/cli.ts", ["add", "contact", "--root", root, "candidate_id=C-0002"]).status).toBe(2);
    const r = cli("sales-research/cli.ts", ["add", "contact", "--root", root, "--by", "owner", "candidate_id=F-ext-1", "date=2026-12-19", "event=lost"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("OWNER_CONFIRMATION_NEEDS_TTY");
    expect(readFileSync(recordPath(root), "utf8")).toBe(before);
  }, 60_000);

  it("ledger CLI aggregate includes the derived research time from <root>/sales-research, and says when it does not", () => {
    const research = fixtureStore();
    const ledgerRoot = join(research, "..");
    mkdirSync(join(ledgerRoot, "cases", "CASEF-202612-001"), { recursive: true, mode: 0o700 });
    cpSync(join(__dirname, "..", "case-ledger", "fixtures", "CASEF-202612-001.json"), join(ledgerRoot, "cases", "CASEF-202612-001", "case.json"));
    createCase(ledgerRoot, { case_id: "CASEF-202612-002", title: "架空の板金工房 案件 (架空)", pseudonym: "F-auto-1c", trade: "auto", opened_on: "2026-12-12", fictional: true, actor: "claude", now: NOW });
    expect(loadCase(ledgerRoot, "CASEF-202612-002").opened_on).toBe("2026-12-12");
    const r = cli("case-ledger/cli.ts", ["aggregate", "--root", ledgerRoot, "--json"]);
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.sales_research).toMatchObject({ included: true, synthesized_pools: ["CASEF-POOL-202612"], warnings: [] });
    expect(out.pool_owner_hours).toBeGreaterThan(0);
    const w = cli("case-ledger/cli.ts", ["aggregate", "--root", ledgerRoot, "--json", "--no-research"]);
    expect(JSON.parse(w.stdout).sales_research).toEqual({ included: false });
    expect(w.stderr).toContain("note: sales research not included");
    expect(JSON.parse(w.stdout).pool_owner_hours).toBe(0);
    expect(existsSync(join(ledgerRoot, "cases", "CASEF-POOL-202612"))).toBe(false); // derived, never written
  }, 60_000);
});
