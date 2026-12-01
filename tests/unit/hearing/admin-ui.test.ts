import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { casePageName, esc, PROTOTYPE_CSP, renderCasePage, renderPrototype, renderSheet, sheetPageName } from "@/lib/hearing/admin/html";
import { caseListRow, sessionView, sheetNumbers, sheetView, specPreview, unconfirmedView } from "@/lib/hearing/admin/view";
import { loadBank } from "@/lib/hearing/banks";
import { renderQuestionSheet } from "@/lib/hearing/documents";
import { appendAnswer } from "@/lib/hearing/engine";
import { generateSpec } from "@/lib/hearing/spec";
import { fictionalAdminCases } from "./fixtures/fictional-admin";
import { FICTIONAL_TEXT_TOKEN } from "./fixtures/fictional-auto";

const NOW = "2026-12-08T12:00:00Z";
const bank = loadBank("automotive");
const [c1, c2, c3] = fictionalAdminCases(bank).map((c) => c.record);
const spec1 = generateSpec(bank, c1, { now: NOW, by: "test" });
const q = (v: ReturnType<typeof sessionView>, id: string) => v.areas.flatMap((g) => g.questions).find((x) => x.id === id);

describe("admin view: case list", () => {
  it("summarises each fictional case from the engine and the spec", () => {
    const r1 = caseListRow(bank, c1, spec1);
    expect(r1.case_id).toBe("CASEF-202612-001");
    expect(r1.hearing).toEqual(spec1.counts.hearing);
    expect(r1.to_confirm).toBe(spec1.counts.to_confirm);
    expect(r1.edits).toBe(3);
    expect(r1.revived).toBeGreaterThanOrEqual(1);
    // the list shows 未回答 apart from 未確認; together they are spec §1's 未確認
    expect(r1.unanswered).toBe(r1.phases.reduce((n, p) => n + p.unanswered, 0));
    expect(r1.unanswered).toBeLessThan(r1.hearing.未確認);
    const r2 = caseListRow(bank, c2);
    expect(r2.inactive).toBe(1);
    expect(r2.next).not.toBeNull();
    const r3 = caseListRow(bank, c3);
    expect(r3.answers).toBe(0);
    expect(r3.next).toMatchObject({ id: "common.purpose", number: 1, phase: "first_meeting" });
  });
});

describe("admin view: hearing session", () => {
  it("uses the printed sheet's numbers, so paper and screen agree", () => {
    for (const phase of ["first_meeting", "later_collection"] as const) {
      const md = renderQuestionSheet(bank, phase);
      for (const [id, n] of sheetNumbers(bank, phase)) expect(md).toContain(`### Q${n}. ${bank.questions.find((x) => x.id === id)!.prompt}`);
      const v = sheetView(bank, phase);
      expect(v.areas.flatMap((g) => g.questions.map((x) => x.number))).toEqual([...sheetNumbers(bank, phase).values()].sort((a, b) => a - b));
    }
  });
  it("shows one phase at a time, visible questions only, with the branch condition", () => {
    const first = sessionView(bank, c1, "first_meeting");
    const later = sessionView(bank, c1, "later_collection");
    expect(first.areas.flatMap((g) => g.questions).every((x) => x.phase === "first_meeting")).toBe(true);
    expect(later.areas.flatMap((g) => g.questions).every((x) => x.phase === "later_collection")).toBe(true);
    expect(first.areas.map((g) => g.area)).toEqual(["purpose", "structure", "publishing", "update"]);
    const keep = q(first, "common.keep_from_site")!;
    expect(keep.condition).toMatch(/^Q\d+ が「ある」$/);
    // a hidden question is not shown (c1 has a site: no line_id, the LINE account is "wants")
    expect(q(later, "common.line_id")).toBeUndefined();
  });
  it("labels: 確定 / 提案 / 未確認 from the record, 未定 and revived answers as 未確認, unanswered apart", () => {
    const first = sessionView(bank, c1, "first_meeting");
    const later = sessionView(bank, c1, "later_collection");
    expect(q(first, "common.purpose")!.label).toBe("確定");
    expect(q(first, "common.line_use")!.label).toBe("提案");
    expect(q(first, "common.target")!.label).toBe("未確認");
    expect(q(first, "common.tax_notation")!.label).toBe("未確認");
    expect(q(first, "common.tax_notation")!.answer).toBe("未定");
    expect(q(first, "common.keep_from_site")).toMatchObject({ label: "未確認", revived: true });
    expect(q(later, "automotive.pickup")!.answer).toBe("未定");
    expect(q(later, "automotive.booking_rules")!.label).toBe("未回答");
    const all = [...first.areas, ...later.areas].flatMap((g) => g.questions);
    const sum = { ...first.counts };
    for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += later.counts[k];
    expect(sum.確定 + sum.提案 + sum.未確認 + sum.未回答).toBe(all.length);
  });
  it("keeps the history of an edit with its reason", () => {
    const later = sessionView(bank, c1, "first_meeting");
    const photo = q(later, "automotive.photo_estimate")!;
    expect(photo.revisions).toBe(2);
    expect(photo.history.map((h) => h.seq)).toEqual([...photo.history.map((h) => h.seq)].sort((a, b) => a - b));
    expect(photo.history[1]).toMatchObject({ replaces: photo.history[0].seq, reason: "フォームでも受けたいと言われた（架空）", recorded_by: "オーナー" });
    expect(photo.answer).toBe("両方");
  });
  it("explains who may write: Claude never over a 確定; a 確定 edit and a customer decision need the owner's retype", () => {
    const first = sessionView(bank, c1, "first_meeting");
    const purpose = q(first, "common.purpose")!.permissions;
    expect(purpose).toMatchObject({ edit_by_claude: false, owner_retype_on_edit: true, owner_retype_on_confirm: true });
    const target = q(first, "common.target")!.permissions;
    expect(target).toMatchObject({ edit_by_claude: true, owner_retype_on_edit: false, reserved: true });
    const open = q(sessionView(bank, c3, "first_meeting"), "common.purpose")!.permissions;
    expect(open).toMatchObject({ answer_by_claude: true, owner_retype_on_confirm: true });
  });
  it("lists answers hidden by a branch apart (kept, not used)", () => {
    const v = sessionView(bank, c2, "first_meeting");
    expect(v.inactive.map((i) => i.id)).toEqual(["common.line_use"]);
    expect(v.inactive[0].retired).toBe(false);
    expect(q(v, "common.line_use")).toBeUndefined();
  });
});

describe("admin view: unconfirmed list and spec preview", () => {
  it("groups every unconfirmed item once, with who closes it", () => {
    const groups = unconfirmedView(bank, spec1);
    expect(groups.reduce((n, g) => n + g.items.length, 0)).toBe(spec1.unconfirmed.length);
    expect(groups.map((g) => g.reason)).toContain("分岐で戻った回答");
    for (const g of groups) expect(g.who_closes.length).toBeGreaterThan(0);
    expect(groups.find((g) => g.reason === "分岐で戻った回答")!.who_closes).toContain("打ち直し");
  });
  it("keeps the generator's labels: nothing generated is 確定", () => {
    const p = specPreview(bank, spec1);
    expect(p.counts).toEqual(spec1.counts);
    for (const n of p.sitemap) expect(n.label).toBe("提案");
    for (const pg of p.pages) for (const s of pg.sections) expect(s.label).toBe("提案");
    for (const l of p.lists) for (const i of l.items) expect(i.label).toBe("提案");
    expect(p.results.flatMap((r) => r.rows).some((r) => r.label === "確定")).toBe(true);
    expect(p.profile.every((c) => c.label !== "確定")).toBe(true);
  });
});

describe("admin prototype HTML", () => {
  const pages = renderPrototype(fictionalAdminCases(bank), NOW);
  it("renders the case list, one page per case and the two sheets", () => {
    expect([...pages.keys()].sort()).toEqual(["index.html", casePageName("CASEF-202612-001"), casePageName("CASEF-202612-002"), casePageName("CASEF-202612-003"), sheetPageName("first_meeting"), sheetPageName("later_collection")].sort());
    const index = pages.get("index.html")!;
    for (const id of ["CASEF-202612-001", "CASEF-202612-002", "CASEF-202612-003"]) expect(index).toContain(`href="${casePageName(id)}"`);
  });
  it("is static and offline: CSP default-src 'none', no script, no external URL, no form that can submit", () => {
    for (const [name, html] of pages) {
      expect(html, name).toContain(`content="${PROTOTYPE_CSP}"`);
      expect(html, name).not.toMatch(/<script/i);
      expect(html, name).not.toMatch(/\son[a-z]+=/i);
      expect(html, name).not.toMatch(/(?:src|href)="(?:https?:)?\/\//i);
      expect(html, name).not.toMatch(/<form/i);
      expect(html, name).toContain("試作: 架空のデータだけ");
    }
  });
  it("disables every write control", () => {
    for (const [name, html] of pages) {
      for (const m of html.matchAll(/<(button|input|textarea|select)\b[^>]*>/g)) {
        const tag = m[0];
        if (/type="radio"/.test(tag) && /class="radio-src"/.test(tag)) continue; // the phase toggle (view only)
        expect(tag, name).toMatch(/\bdisabled\b/);
      }
    }
  });
  it("shows the session (phase toggle, badges, history, edit reason, owner confirmation) and the spec sections", () => {
    const html = pages.get(casePageName("CASEF-202612-001"))!;
    for (const s of ['id="ph-first"', 'id="ph-later"', "初回の商談", "後日の回収", "b-confirmed", "b-proposal", "b-open", "b-none", "履歴（2 件）", "直す理由", "必須", "案件ID（CASEF-202612-001）を打ち直す", "未確認の一覧", "分岐で戻った回答", "仕様のプレビュー", "サイトマップの案", "AI が決めないもの"])
      expect(html).toContain(s);
    expect(pages.get(casePageName("CASEF-202612-002"))!).toContain("分岐で対象外・退役した質問の回答");
    // a link from the unconfirmed list to a later-collection card says so, and the card shows when targeted
    expect(html).toMatch(/<a href="#automotive\.[a-z_]+">[^<]*（後日の回収）<\/a>/);
    expect(html).toContain(".phase-later:has(:target){display:block}");
    // the index shows 未回答 apart
    expect(pages.get("index.html")!).toContain("b-none");
  });
  it("escapes the customer's words (even markup the record's schema would refuse)", () => {
    expect(esc(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
    const ok = appendAnswer(bank, c3, { question_id: "common.target", value: "近くの方（架空）" }, "claude", "answer", NOW);
    // the store refuses markup in text (unsafe_text); the renderer escapes anyway, as if a file had been edited by hand
    const r = { ...ok, answers: ok.answers.map((a) => ({ ...a, value: `<script>alert(1)</script><img src=x onerror=1>（架空）` })) };
    const html = renderCasePage(bank, r, NOW);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
  it("the printable sheet carries no customer data", () => {
    for (const phase of ["first_meeting", "later_collection"] as const) {
      const html = pages.get(sheetPageName(phase))!;
      expect(html).not.toContain(FICTIONAL_TEXT_TOKEN);
      expect(html).not.toContain("CASEF-");
      expect(html).toContain("@media print");
      expect(html).toBe(renderSheet(sheetView(bank, phase)));
    }
  });
  it("refuses anything but a fictional record", () => {
    expect(() => renderPrototype([{ bank, record: { ...c1, fictional: false } }], NOW)).toThrow("PROTOTYPE_FICTIONAL_ONLY");
    expect(() => renderCasePage(bank, { ...c1, case_id: "CASE-202612-001" }, NOW)).toThrow("PROTOTYPE_FICTIONAL_ONLY");
    expect(() => renderCasePage(bank, { ...c1, case_id: "CASEF-anything" }, NOW)).toThrow("PROTOTYPE_FICTIONAL_ONLY");
    expect(() => renderCasePage(bank, { ...c1, fictional: "true" as unknown as boolean }, NOW)).toThrow("PROTOTYPE_FICTIONAL_ONLY");
  });
  it("labels an answer to a retired question as such (not as hidden by a branch)", () => {
    const retired = bank.questions.find((x) => x.retired)!;
    const a = { seq: 1, question_id: retired.id, value: "古い回答（架空）", status: "unconfirmed" as const, source: "customer_words" as const, decided_by: null, decided_on: null, note: null, evidence_ref: null, recorded_by: "owner" as const, recorded_at: NOW, replaces: null, reason: null };
    const r = { ...c3, answers: [a] };
    const v = sessionView(bank, r, "first_meeting");
    expect(v.inactive).toEqual([expect.objectContaining({ id: retired.id, retired: true })]);
    expect(renderCasePage(bank, r, NOW)).toContain("退役した質問");
  });
});

describe("admin prototype script: where it may write", () => {
  const tmp: string[] = [];
  afterAll(() => {
    for (const d of tmp) rmSync(d, { recursive: true, force: true });
  });
  const scratch = (prefix: string) => {
    const d = mkdtempSync(join(tmpdir(), prefix));
    tmp.push(d);
    return d;
  };
  // a temporary HOME: ~/sr-runs and ~/second-root-business resolve inside it, never the real ones
  const home = scratch("hearing-admin-home-");
  const run = (out: string, env: Record<string, string> = {}) => {
    const base: NodeJS.ProcessEnv = { ...process.env, HOME: home };
    delete base.SR_BUSINESS_ROOT;
    return spawnSync(process.execPath, [join(process.cwd(), "node_modules/tsx/dist/cli.mjs"), "scripts/hearing/admin-prototype.ts", "--out", out], { cwd: process.cwd(), env: { ...base, ...env }, encoding: "utf8" });
  };
  it("writes the pages into a new scratch directory (0600)", () => {
    const d = scratch("hearing-admin-ui-");
    const r = run(join(d, "out"));
    expect(r.status, r.stderr).toBe(0);
    expect(readdirSync(join(d, "out")).sort()).toContain("index.html");
    // a second run into the same (now non-empty) directory is refused
    expect(run(join(d, "out")).status).toBe(1);
  });
  it("refuses the repo, ~/sr-runs, the default private store and SR_BUSINESS_ROOT, writing nothing", () => {
    const inRepo = join(process.cwd(), "tmp-admin-proto-should-not-exist");
    expect(run(inRepo).status).toBe(1);
    expect(existsSync(inRepo)).toBe(false);
    expect(run(join(home, "sr-runs", "x")).status).toBe(1);
    expect(existsSync(join(home, "sr-runs"))).toBe(false);
    expect(run(join(home, "second-root-business", "x")).status).toBe(1);
    expect(existsSync(join(home, "second-root-business"))).toBe(false);
    const store = scratch("hearing-admin-store-");
    expect(run(join(store, "out"), { SR_BUSINESS_ROOT: store }).status).toBe(1);
    expect(existsSync(join(store, "out"))).toBe(false);
    expect(run("").status).toBe(2);
  });
  it("compares the private store after resolving symlinks (either side)", () => {
    const d = scratch("hearing-admin-link-");
    const real = join(d, "real-store");
    mkdirSync(real);
    symlinkSync(real, join(d, "store-link"));
    // SR_BUSINESS_ROOT is a symlink; --out names the real directory
    expect(run(join(real, "out"), { SR_BUSINESS_ROOT: join(d, "store-link") }).status).toBe(1);
    // SR_BUSINESS_ROOT is real; --out goes through the symlink
    expect(run(join(d, "store-link", "out"), { SR_BUSINESS_ROOT: real }).status).toBe(1);
    expect(existsSync(join(real, "out"))).toBe(false);
  });
  it("never follows a symlink planted in or as the out directory", () => {
    const d = scratch("hearing-admin-plant-");
    const victim = join(d, "victim.txt");
    writeFileSync(victim, "keep");
    const out = join(d, "out");
    mkdirSync(out);
    symlinkSync(victim, join(out, "index.html"));
    expect(run(out).status).toBe(1);
    expect(readFileSync(victim, "utf8")).toBe("keep");
    const target = join(d, "target");
    mkdirSync(target);
    symlinkSync(target, join(d, "out-link"));
    expect(run(join(d, "out-link")).status).toBe(1);
    expect(readdirSync(target)).toEqual([]);
  });
});
