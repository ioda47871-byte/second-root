import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { CaseRecord } from "@/lib/case-ledger/schema";
import { initRoot } from "@/lib/case-ledger/store";
import { todosOf } from "@/lib/case-ledger/todo";
import { overviewHtml, tokyoToday, writeOverview } from "@/scripts/case-ledger/overview";

const FIXTURE = CaseRecord.parse(JSON.parse(readFileSync(join(__dirname, "fixtures", "CASEF-202612-001.json"), "utf8")));
type Patch = Partial<CaseRecord>;
const base: Patch = { hearing: [], materials: [], spec_changes: [], time_entries: [], expenses: [], documents: [], payments: [], improvement_notes: [] };
const rec = (stage: CaseRecord["stage"], p: Patch = {}, on = "2026-12-10"): CaseRecord => ({ ...FIXTURE, ...base, stage, stage_history: [{ stage, on, by: "owner", note: null }], ...p });
const D = FIXTURE.documents;
const doc = (id: string, kind: "quote" | "contract" | "invoice", status: CaseRecord["documents"][number]["status"], p: Partial<CaseRecord["documents"][number]> = {}) => ({ ...D[0], id, kind, status, label: null, amount_jpy_tax_included: 30000, issued_on: "2026-12-10", due_on: null, related_doc_id: null, ...p });
const signed = doc("D-0001", "contract", "signed");
const pay = (invoice_id: string, amount_jpy: number) => ({ ...FIXTURE.payments[0], invoice_id, amount_jpy });
const T = "2026-12-12";
const first = (r: CaseRecord, today = T) => {
  const t = todosOf(r, today)[0];
  return t && [t.turn, t.text, t.late];
};
const store = (records: CaseRecord[]) => {
  const root = initRoot(join(mkdtempSync(join(tmpdir(), "sr-overview-")), "root"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const r of records) {
    mkdirSync(join(root, "cases", r.case_id), { recursive: true });
    writeFileSync(join(root, "cases", r.case_id, "case.json"), JSON.stringify(r));
  }
  return root;
};

describe("whose turn it is", () => {
  it.each([
    ["a candidate", rec("lead"), "owner", "会う日を決める"],
    ["after the meeting", rec("meeting"), "owner", "見積書を渡す"],
    ["a quote is out", rec("proposal", { documents: [doc("D-0001", "quote", "sent")] }), "customer", "見積書のお返事"],
    ["the quote is accepted", rec("proposal", { documents: [doc("D-0001", "quote", "accepted")] }), "owner", "契約書を渡す"],
    ["the contract is out", rec("proposal", { documents: [doc("D-0002", "quote", "accepted"), doc("D-0001", "contract", "sent")] }), "customer", "契約書のお返事"],
    ["signed, nothing invoiced", rec("contracted", { documents: [signed] }), "owner", "最初の請求書を出す"],
    ["the invoice is out", rec("contracted", { documents: [signed, doc("D-0002", "invoice", "sent", { label: "着手金", amount_jpy_tax_included: 15000 })] }), "customer", "着手金のご入金 15,000円"],
    ["half of it arrived", rec("contracted", { documents: [signed, doc("D-0002", "invoice", "sent", { amount_jpy_tax_included: 15000 })], payments: [pay("D-0002", 5000)] }), "customer", "請求書のご入金 10,000円"],
    ["the first payment arrived", rec("contracted", { documents: [signed, doc("D-0002", "invoice", "paid", { amount_jpy_tax_included: 15000 })], payments: [pay("D-0002", 15000)] }), "production", "制作を始める"],
    ["being made", rec("production", { documents: [signed, doc("D-0002", "invoice", "paid", { amount_jpy_tax_included: 15000 })], payments: [pay("D-0002", 15000)] }), "production", "制作と検査を進める（公開の前に、残り 15,000円の請求書を出す）"],
    ["handed over", rec("delivered", { documents: [signed] }), "owner", "お店の様子を伺って、案件を閉じる"],
    ["production without a contract", rec("production"), "owner", "契約書の記録が無い。台帳に入れる"],
  ])("%s", (_n, r, turn, text) => expect(first(r as CaseRecord)).toEqual([turn, text, false]));

  it("an ended case asks for nothing, even with rows left open", () => {
    for (const s of ["closed", "lost", "cancelled"] as const) expect(todosOf({ ...FIXTURE, stage: s }, T)).toEqual([]);
  });

  it("a wait becomes late after 7 days, an invoice only after its due date", () => {
    const q = rec("proposal", { documents: [doc("D-0001", "quote", "sent")] });
    expect(first(q, "2026-12-16")?.[2]).toBe(false);
    expect(first(q, "2026-12-17")?.[2]).toBe(true);
    const inv = rec("contracted", { documents: [signed, doc("D-0002", "invoice", "sent", { due_on: "2026-12-31" })] });
    expect(first(inv, "2026-12-31")?.[2]).toBe(false);
    expect(first(inv, "2027-01-01")?.[2]).toBe(true);
  });

  it("materials, open questions and changes: superseded and finished rows are left out", () => {
    const t = todosOf({ ...FIXTURE, hearing: FIXTURE.hearing.map((h) => (h.id === "H-0003" ? { ...h, superseded_by: "H-0004" } : h)) }, T).map((x) => x.text).join("\n");
    expect(t).not.toContain("定休日の表記");
    expect(t).toContain("届いた素材を確かめる 1点：ロゴのデータ");
    expect(t).toContain("こちらの案を、決めてよいか確かめる 1件");
    expect(todosOf(FIXTURE, T).map((x) => x.text).join("\n")).toContain("確認中の事 1件：定休日の表記は確認中");
  });

  it("an addition signed and handed over still has to be invoiced", () => {
    const add = doc("D-0003", "contract", "signed", { label: "追加 X-0001", related_doc_id: "D-0001" });
    expect(first(rec("delivered", { documents: [signed, add] }))?.[1]).toBe("追加 X-0001の請求書を出す");
    expect(first(rec("delivered", { documents: [signed, add, doc("D-0004", "invoice", "sent", { label: "追加 X-0001" })] }))?.[1]).toBe("追加 X-0001のご入金 30,000円");
  });
});

describe("the page", () => {
  it("writes 600 inside the store, escapes names, hides pools and ended cases, and names what it cannot read", () => {
    const root = store([
      { ...rec("lead"), title: `架空 A&B "麦"` },
      { ...rec("lost"), case_id: "CASEF-202612-002", title: "終わった店" },
      { ...rec("lead"), case_id: "CASEF-POOL-202612", title: "プール" },
    ]);
    mkdirSync(join(root, "cases", "CASEF-202612-003"));
    writeFileSync(join(root, "cases", "CASEF-202612-003", "case.json"), "{");
    const r = writeOverview(root, T);
    expect([r.cases, r.broken]).toEqual([1, ["CASEF-202612-003"]]);
    expect(statSync(r.out).mode & 0o777).toBe(0o600);
    expect(r.html).toContain("架空 A&#38;B &#34;麦&#34;");
    expect(r.html).not.toMatch(/終わった店|プール/);
    expect(r.html).toContain("読めない案件があります：CASEF-202612-003");
    writeOverview(root, T); // again: replaced
  });

  it("never writes into a git tree", () => {
    const root = store([rec("lead")]);
    const out = join(process.cwd(), "案件の一覧.html");
    expect(() => writeOverview(root, T, out)).toThrow("ROOT_FORBIDDEN_GIT_TREE");
    expect(existsSync(out)).toBe(false);
  });

  it("100 cases: each is on the page once, within 3 seconds", () => {
    const stages = ["lead", "meeting", "proposal", "contracted", "production", "delivered"] as const;
    const root = store(Array.from({ length: 100 }, (_, i) => ({ ...FIXTURE, ...rec(stages[i % 6], { documents: i % 6 > 2 ? [signed] : [], hearing: FIXTURE.hearing }), case_id: `CASEF-202612-${String(i + 1).padStart(3, "0")}`, title: `架空の店${i + 1}号` })));
    const t0 = Date.now();
    const r = overviewHtml(root, T);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(r.cases).toBe(100);
    for (let i = 1; i <= 100; i++) expect(r.html.split(`架空の店${i}号`).length - 1, `case ${i}`).toBe(1);
  });

  it("the date is the one in Japan", () => expect(tokyoToday(new Date("2026-12-31T15:30:00Z"))).toBe("2027-01-01"));
});
