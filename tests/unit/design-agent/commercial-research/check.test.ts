import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkRecord, checkSet, classesOf, fileClass, gradeCap, withCap } from "@/lib/design-agent/commercial-research/check";
import { DIMENSIONS, ExperimentRecord, QUOTE_KINDS } from "@/lib/design-agent/commercial-research/schema";
import { QUOTE_KINDS as LEDGER_QUOTE_KINDS } from "@/lib/design-agent/intelligence/ledger";

// Issue #403 / docs/design/commercial-quality-research-base.md §5: the experiment record and the causal grade cap.
// Fictional records only (the sample CQF01-01 and changed copies of it); no file is written, no browser, no model.

const REPO = resolve(__dirname, "../../../..");
const EXPERIMENTS = join(REPO, "design-library/research/commercial-quality/experiments");
const KNOWN = (JSON.parse(readFileSync(join(REPO, "design-library/research/quality-pipeline/principles-v1.json"), "utf8")) as { failure_codes: { code: string }[] }).failure_codes.map((c) => c.code);
const SHA = (c: string) => c.repeat(64);
const sample = (): ExperimentRecord => ExperimentRecord.parse(JSON.parse(readFileSync(join(EXPERIMENTS, "CQF01-01.json"), "utf8")));

const OWNER = {
  status: "given" as const,
  words_verbatim: "大きいロゴの方が迫力があります",
  owner_words_redacted: false,
  quote_kind: "relative_preference" as const,
  given_on: "2026-11-30",
  source_ref: "owner-chat:2026-11-30",
  decided_by: "owner" as const,
  recorded_by: "claude" as const,
  interpretation: null,
};
const render = (variant: string, viewport: "pc_1440" | "sp_390") => ({ variant, viewport, png_sha256: SHA(viewport === "pc_1440" ? "1" : "2"), width: 1440, height: 3000, renderer: "sr_research_render_v1" as const, js: "off" as const, location: "private_store" as const, findings: [] });

/** The sample made into a clean single-variable experiment: owner words, a verified CSS-only diff, our renders, fixed conditions confirmed. */
function controlled(over: Partial<ExperimentRecord> = {}): ExperimentRecord {
  const r = sample();
  return {
    ...r,
    owner_evaluation: OWNER,
    fixed_conditions: r.fixed_conditions.map((c) => ({ ...c, verification: c.dimension === "markup" ? ("diff" as const) : ("render_measure" as const) })),
    comparison: { ...r.comparison, diff: { status: "verified", baseline_tree_sha256: SHA("a"), variant_tree_sha256: SHA("b"), files: [{ path: "style.css", change: "modified" }] } },
    renders: [render("base", "pc_1440"), render("base", "sp_390"), render("logo-large", "pc_1440"), render("logo-large", "sp_390")],
    ...over,
  };
}
const codes = (v: unknown, o: Partial<Parameters<typeof checkRecord>[1]> = {}) => checkRecord(v, { knownFailureCodes: KNOWN, ...o }).errors.map((e) => e.code);

describe("the committed records", () => {
  it("every record under commercial-quality/experiments passes the set check (file name = research_id)", () => {
    const files = readdirSync(EXPERIMENTS).filter((f) => f.endsWith(".json"));
    expect(files.length).toBeGreaterThan(0);
    const values = files.map((f) => JSON.parse(readFileSync(join(EXPERIMENTS, f), "utf8")) as { research_id: string });
    values.forEach((v, i) => expect(`${v.research_id}.json`).toBe(files[i]));
    expect(checkSet(values, { knownFailureCodes: KNOWN }).errors).toEqual([]);
  });

  it("the sample is fictional and C0: no owner evaluation, no verified diff, no render of ours", () => {
    const r = sample();
    expect(r.subject.kind).toBe("fictional_shop");
    expect(gradeCap(r)).toEqual({ grade: "C0", reasons: ["OWNER_EVALUATION_MISSING", "DIFF_NOT_VERIFIED", "FIXED_NOT_VERIFIED", "RENDER_NOT_REPRODUCED", "NOT_REPLICATED"] });
  });
});

describe("the grade cap (spec §5.2)", () => {
  it("a clean single-variable experiment with the owner's words reaches C3 (C4 needs a replication)", () => {
    expect(gradeCap(controlled())).toEqual({ grade: "C3", reasons: ["NOT_REPLICATED"] });
  });

  it("an image difference never raises the grade, however large", () => {
    const pending = sample();
    const loud = { ...pending, image_differences: [{ baseline: "base", variant: "logo-large", viewport: "pc_1440" as const, full: 0.9, first_screen: 1 }] };
    expect(gradeCap(loud)).toEqual(gradeCap(pending));
    const c = controlled();
    expect(gradeCap({ ...c, image_differences: loud.image_differences })).toEqual(gradeCap(c));
    // and the renders alone (different pictures, no diff, no owner) stay at C0
    expect(gradeCap({ ...pending, renders: c.renders }).grade).toBe("C0");
  });

  it("no owner evaluation caps at C0", () => {
    expect(gradeCap(controlled({ owner_evaluation: { status: "pending" } }))).toMatchObject({ grade: "C0", reasons: expect.arrayContaining(["OWNER_EVALUATION_MISSING"]) });
  });

  it("an owner evaluation that is only a summary (empty words_verbatim, interpretation only) caps at C0", () => {
    const summary = { ...OWNER, words_verbatim: "", interpretation: { by: "chatgpt_via_owner" as const, text: "設備紹介付近だけ違和感があったとの要約", confidence: "inferred" as const } };
    const r = controlled({ owner_evaluation: summary });
    expect(gradeCap(r)).toEqual({ grade: "C0", reasons: ["OWNER_WORDS_NOT_VERBATIM", "NOT_REPLICATED"] });
    expect(codes(withCap(r))).toEqual([]);
    // a reason resting on the owner's words needs the words themselves
    const reason = { statement: "迫力が増した", evidence: "owner_words" as const, measurement_kind: null, principle_refs: [] };
    expect(codes(withCap({ ...r, success_reasons: [reason] }))).toContain("AI_AS_OWNER");
    // no words and no interpretation is no evaluation at all
    expect(codes(withCap(controlled({ owner_evaluation: { ...summary, interpretation: null } })))).toContain("RECORD_SCHEMA_INVALID");
  });

  it("an unverified diff caps at C1", () => {
    const c = controlled();
    expect(gradeCap({ ...c, comparison: { ...c.comparison, diff: { ...c.comparison.diff, status: "reported_not_verified" } } })).toMatchObject({ grade: "C1", reasons: ["DIFF_NOT_VERIFIED", "NOT_REPLICATED"] });
  });

  it("an unintended change caps at C2 (and makes it not a single variable)", () => {
    const c = controlled();
    const r = { ...c, changed_conditions: [...c.changed_conditions, { dimension: "photo.composition" as const, from: "a", to: "b", intended: false }] };
    expect(gradeCap(r)).toMatchObject({ grade: "C2", reasons: expect.arrayContaining(["UNINTENDED_CHANGE"]) });
  });

  it("a diff outside the declared change caps at C2", () => {
    const c = controlled();
    const files = [...c.comparison.diff.files, { path: "menu.js", change: "modified" as const }];
    expect(gradeCap({ ...c, comparison: { ...c.comparison, diff: { ...c.comparison.diff, files } } })).toMatchObject({ grade: "C2", reasons: ["DIFF_EXCEEDS_DECLARED", "NOT_REPLICATED"] });
  });

  it("two intended changes in a single-variable design, a reported fixed condition, or only ChatGPT renders cap at C2", () => {
    const c = controlled();
    expect(gradeCap({ ...c, changed_conditions: [...c.changed_conditions, { dimension: "colour.accent", from: "a", to: "b", intended: true }] }).reasons).toContain("NOT_SINGLE_VARIABLE");
    expect(gradeCap({ ...c, fixed_conditions: [{ ...c.fixed_conditions[0]!, verification: "reported" }] })).toMatchObject({ grade: "C2", reasons: ["FIXED_NOT_VERIFIED", "NOT_REPLICATED"] });
    const theirs = c.renders.map((x) => ({ ...x, renderer: "conversation_embedded" as const, png_sha256: null, location: "conversation_only" as const }));
    expect(gradeCap({ ...c, renders: theirs })).toMatchObject({ grade: "C2", reasons: ["RENDER_NOT_REPRODUCED", "NOT_REPLICATED"] });
  });

  it("the design limits the grade: bundled C2, observational and reproduction C1, analysis C0", () => {
    const c = controlled();
    const at = (design: ExperimentRecord["causal"]["design"]) => gradeCap({ ...c, causal: { ...c.causal, design } }).grade;
    expect([at("bundled_controlled"), at("observational"), at("reproduction_only"), at("analysis_only")]).toEqual(["C2", "C1", "C1", "C0"]);
  });

  it("C4 only with a replication at C3 in another subject, same single change and direction", () => {
    const c = controlled({ causal: { ...sample().causal, replicated_by: ["CQF01-02"] } });
    const rep = controlled({ research_id: "CQF01-02", subject: { kind: "fictional_shop", ref: "bakery", trade: "bakery" } });
    expect(gradeCap(c, [rep])).toEqual({ grade: "C4", reasons: [] });
    expect(gradeCap(c, [{ ...rep, subject: c.subject }]).grade).toBe("C3");
    expect(gradeCap(c, [{ ...rep, causal: { ...rep.causal, direction: "degrade" } }]).grade).toBe("C3");
    expect(gradeCap(c, [{ ...rep, owner_evaluation: { status: "pending" } }]).grade).toBe("C3");
    // through the set check, both records resolve each other
    const set = checkSet([withCap(c, [rep]), withCap(rep)], { knownFailureCodes: KNOWN });
    expect(set.errors).toEqual([]);
  });
});

describe("the record checks", () => {
  it("refuses an owner-words reason without the owner's evaluation, and owner words copied from an AI summary", () => {
    const r = sample();
    const reason = { statement: "迫力が増した", evidence: "owner_words" as const, measurement_kind: null, principle_refs: ["P2"] };
    expect(codes({ ...r, success_reasons: [reason] })).toContain("AI_AS_OWNER");
    const ai = { by: "claude_session" as const, advisory_only: true as const, rubric: null, summary: `所見: ${OWNER.words_verbatim}。`, recorded_at: "2026-11-30T00:00:00Z" };
    expect(codes(withCap(controlled({ ai_evaluations: [ai] })))).toContain("AI_AS_OWNER");
    // an AI evaluation is advisory by shape
    expect(codes({ ...r, ai_evaluations: [{ ...ai, advisory_only: false }] })).toEqual(["RECORD_SCHEMA_INVALID"]);
    // the owner fields cannot be signed by anyone else
    expect(codes(withCap(controlled({ owner_evaluation: { ...OWNER, decided_by: "claude" } as never })))).toEqual(["RECORD_SCHEMA_INVALID"]);
  });

  it("refuses an image difference as a reason", () => {
    const reason = { statement: "画素の差が大きい", evidence: "measurement" as const, measurement_kind: "image_difference" as const, principle_refs: [] };
    expect(codes({ ...sample(), success_reasons: [reason] })).toContain("IMAGE_DIFF_AS_EVIDENCE");
    expect(codes({ ...sample(), success_reasons: [{ ...reason, measurement_kind: "dimension_match" as const }] })).toEqual([]);
  });

  it("refuses a grade above the cap and stale cap reasons", () => {
    const r = sample();
    expect(codes({ ...r, causal: { ...r.causal, grade: "C2" } })).toContain("GRADE_ABOVE_CAP");
    expect(codes({ ...r, causal: { ...r.causal, grade_cap_reasons: ["OWNER_EVALUATION_MISSING"] } })).toEqual(["CAP_REASONS_STALE"]);
    expect(codes(withCap(controlled()))).toEqual([]);
    expect(withCap(controlled()).causal).toMatchObject({ grade: "C0", grade_cap_reasons: ["NOT_REPLICATED"] });
  });

  it("refuses unknown failure codes (new ones are marked new:), unknown variants, an incomplete verified diff", () => {
    const f = (code: string) => ({ code, statement: "下層が帯の繰り返し", evidence: "ai_inference" as const, measurement_kind: null, principle_refs: [] });
    expect(codes({ ...sample(), failure_reasons: [f("LOWER_SECTIONS_GENERIC")] })).toEqual([]);
    expect(codes({ ...sample(), failure_reasons: [f("NOT_A_CODE")] })).toEqual(["UNKNOWN_FAILURE_CODE"]);
    expect(codes({ ...sample(), failure_reasons: [f("new:logo_too_small")] })).toEqual([]);
    expect(codes({ ...sample(), renders: [render("other", "pc_1440")], causal: { ...sample().causal, grade_cap_reasons: ["OWNER_EVALUATION_MISSING", "DIFF_NOT_VERIFIED", "FIXED_NOT_VERIFIED", "NOT_REPLICATED"] } })).toEqual(["VARIANT_UNKNOWN"]);
    const c = controlled();
    expect(codes(withCap({ ...c, comparison: { ...c.comparison, diff: { ...c.comparison.diff, variant_tree_sha256: null } } }))).toEqual(["DIFF_INCOMPLETE"]);
  });

  it("refuses a real-case record until the owner confirms (spec §2.2 ①), duplicates and unknown replications", () => {
    const real = { ...sample(), subject: { kind: "real_case_pseudonymous" as const, ref: "S380", trade: "auto_detailing_ppf" } };
    expect(codes(real)).toEqual(["REAL_CASE_NOT_CONFIRMED"]);
    expect(codes(real, { allowRealCase: true })).toEqual([]);
    expect(checkSet([sample(), sample()], { knownFailureCodes: KNOWN }).errors.map((e) => e.code)).toEqual(["DUPLICATE_ID"]);
    expect(codes({ ...sample(), causal: { ...sample().causal, replicated_by: ["CQF01-09"] } })).toEqual(["REPLICATION_UNKNOWN"]);
  });

  it("keeps the boundaries literal and rejects markup in text", () => {
    expect(codes({ ...sample(), boundaries: { internal_only: true, not_a_success_case: false, not_an_approval: true } })).toEqual(["RECORD_SCHEMA_INVALID"]);
    expect(codes({ ...sample(), purpose: "<script>x</script>" })).toEqual(["RECORD_SCHEMA_INVALID"]);
    expect(codes({ ...sample(), research_id: "BonitoWorks-1" })).toEqual(["RECORD_SCHEMA_INVALID"]);
  });

  it("maps every dimension to file classes, and paths to classes", () => {
    for (const d of DIMENSIONS) expect(classesOf(d).length).toBeGreaterThan(0);
    expect(["a/index.html", "style.css", "m.js", "assets/x.JPG", "README"].map(fileClass)).toEqual(["html", "css", "js", "image", "other"]);
  });
});

describe("isolation", () => {
  const specifiers = (s: string) => [...s.matchAll(/(?:\bfrom\s*|(?<!@)\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g)].map((m) => m[1]!);
  it.each([
    ["schema.ts", ["../research-log/schema", "zod"]],
    ["check.ts", ["./schema"]],
  ])("%s is pure: exactly these imports, no file, process, network or model", (file, allowed) => {
    expect(QUOTE_KINDS).toEqual(LEDGER_QUOTE_KINDS);
    const source = readFileSync(join(REPO, "lib/design-agent/commercial-research", file), "utf8");
    expect(specifiers(source).sort()).toEqual(allowed);
    // ("codex" may appear as a provenance value, e.g. made_by: "codex"; it is never a module or a call here)
    expect(source).not.toMatch(/\bfetch\(|node:|child_process|spawn|readFile|writeFile|anthropic|openai|runCodex/i);
  });
});
