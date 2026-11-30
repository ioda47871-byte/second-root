import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { validateCase } from "@/lib/case-ledger/check";
import { createCase, ensurePool, loadCase } from "@/lib/case-ledger/store";
import { HearingError, nextQuestions } from "@/lib/hearing/engine";
import { hearingPath, loadHearing, recordAnswer, startHearing, syncLedger, writeRequestMessage, writeSpec } from "@/lib/hearing/store";
import { FICTIONAL_AUTO_ANSWERS, FICTIONAL_CASE_ID } from "./fixtures/fictional-auto";

const NOW = "2026-12-03T10:00:00Z";
const tmpDirs: string[] = [];
function tmpRoot(): string {
  const d = mkdtempSync(join(tmpdir(), "hearing-test-"));
  tmpDirs.push(d);
  return join(d, "business");
}
afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
});
const codes = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    const err = e as HearingError;
    return [err.code, ...(err.findings ?? []).map((f) => f.code)];
  }
  return [];
};
const autoCase = (root: string, trade = "auto") => createCase(root, { title: "架空の車の店 ホームページ（架空）", pseudonym: "F-auto-1", trade, opened_on: "2026-12-02", fictional: true, actor: "owner", now: NOW }).record.case_id;
const mode = (p: string) => statSync(p).mode & 0o777;

describe("hearing store (private, next to the case ledger)", () => {
  it("needs an existing ledger case of the right trade; refuses pools, git trees and a second start", () => {
    const root = tmpRoot();
    expect(codes(() => startHearing(root, { case_id: FICTIONAL_CASE_ID, trade: "automotive", on: "2026-12-03", actor: "owner", now: NOW }))).toContain("CASE_NOT_FOUND");
    const bakery = autoCase(root, "bakery");
    expect(codes(() => startHearing(root, { case_id: bakery, trade: "automotive", on: "2026-12-03", actor: "owner", now: NOW }))).toContain("TRADE_MISMATCH");
    const pool = ensurePool(root, "2026-12", { fictional: true, actor: "owner", now: NOW }).case_id;
    expect(codes(() => startHearing(root, { case_id: pool, trade: "automotive", on: "2026-12-03", actor: "owner", now: NOW }))).toContain("POOL_HAS_NO_HEARING");
    const id = autoCase(root);
    startHearing(root, { case_id: id, trade: "automotive", on: "2026-12-03", actor: "claude", now: NOW });
    expect(codes(() => startHearing(root, { case_id: id, trade: "automotive", on: "2026-12-03", actor: "owner", now: NOW }))).toContain("HEARING_EXISTS");
    const inRepo = join(process.cwd(), "tmp-hearing-root-should-not-exist");
    expect(codes(() => startHearing(inRepo, { case_id: id, trade: "automotive", on: "2026-12-03", actor: "owner", now: NOW }))).toContain("ROOT_FORBIDDEN_GIT_TREE");
    expect(existsSync(inRepo)).toBe(false);
  });

  it("end to end: partial save, resume, edit with history, spec and request message files (0600 / 0700)", () => {
    const root = tmpRoot();
    const id = autoCase(root);
    startHearing(root, { case_id: id, trade: "automotive", on: "2026-12-03", actor: "owner", now: NOW });
    const p = hearingPath(root, id);
    expect(mode(p)).toBe(0o600);
    expect(mode(join(root, "cases", id, "notes"))).toBe(0o700);
    // first half, then "the session ends"
    const half = Math.floor(FICTIONAL_AUTO_ANSWERS.length / 2);
    for (const a of FICTIONAL_AUTO_ANSWERS.slice(0, half)) recordAnswer(root, id, a.input, { actor: a.by, mode: "answer", now: NOW });
    const resumed = loadHearing(root, id);
    expect(resumed.record.answers.length).toBe(half);
    expect(nextQuestions(resumed.bank, resumed.record)[0].id).not.toBe("common.purpose");
    for (const a of FICTIONAL_AUTO_ANSWERS.slice(half)) recordAnswer(root, id, a.input, { actor: a.by, mode: "answer", now: NOW });
    // an edit by the owner keeps the history
    recordAnswer(root, id, { question_id: "automotive.photo_estimate", value: "both", status: "confirmed", decided_by: "customer", decided_on: "2026-12-04", reason: "フォームでも受けたい（架空）" }, { actor: "owner", mode: "edit", now: NOW });
    const { record } = loadHearing(root, id);
    expect(record.answers.filter((a) => a.question_id === "automotive.photo_estimate").map((a) => a.value)).toEqual(["line", "both"]);
    expect(record.revision).toBe(FICTIONAL_AUTO_ANSWERS.length + 2);
    // Claude cannot record a decision
    expect(codes(() => recordAnswer(root, id, { question_id: "common.staff_faces", value: "no", status: "confirmed", decided_by: "customer", decided_on: "2026-12-03" }, { actor: "claude", mode: "answer", now: NOW }))).toContain(
      "CONFIRMED_BY_CLAUDE_ACTOR",
    );
    const { spec, paths } = writeSpec(root, id, { actor: "claude", now: NOW });
    for (const f of paths) expect(mode(f)).toBe(0o600);
    expect(JSON.parse(readFileSync(paths[0], "utf8")).schema).toBe("sr_hearing_spec_v1");
    expect(readFileSync(paths[1], "utf8")).toContain("## 10. 制作タスク");
    expect(spec.features.map((f) => f.key)).toContain("photo_upload_form");
    const msg = writeRequestMessage(root, id, { actor: "claude", now: NOW });
    expect(mode(msg.path)).toBe(0o600);
    expect(msg.message).toContain("{お客様名} 様");
  });

  it("refuses a hand-edited record that breaks the rules", () => {
    const root = tmpRoot();
    const id = autoCase(root);
    startHearing(root, { case_id: id, trade: "automotive", on: "2026-12-03", actor: "owner", now: NOW });
    recordAnswer(root, id, FICTIONAL_AUTO_ANSWERS[0].input, { actor: "owner", mode: "answer", now: NOW });
    const p = hearingPath(root, id);
    const raw = JSON.parse(readFileSync(p, "utf8"));
    raw.answers[0].recorded_by = "claude";
    writeFileSync(p, JSON.stringify(raw)); // a hand edit outside the CLI
    expect(codes(() => loadHearing(root, id))).toContain("CONFIRMED_BY_CLAUDE");
  });

  it("sync-ledger mirrors answers into the ledger's hearing table once, supersedes on edit, and leaves confirmed answers to the owner", () => {
    const root = tmpRoot();
    const id = autoCase(root);
    startHearing(root, { case_id: id, trade: "automotive", on: "2026-12-03", actor: "owner", now: NOW });
    for (const a of FICTIONAL_AUTO_ANSWERS.slice(0, 3)) recordAnswer(root, id, a.input, { actor: a.by, mode: "answer", now: NOW });
    // claude: only the unconfirmed answer (common.target) goes in
    const c = syncLedger(root, id, { actor: "claude", now: NOW });
    expect(c.added).toEqual(["H-0001"]);
    expect(c.skipped).toEqual(["common.purpose", "common.existing_site"]);
    const o = syncLedger(root, id, { actor: "owner", now: NOW });
    expect(o.added).toEqual(["H-0002", "H-0003"]);
    expect(syncLedger(root, id, { actor: "owner", now: NOW }).added).toEqual([]);
    recordAnswer(root, id, { question_id: "common.existing_site", value: "sns_only", status: "confirmed", decided_by: "customer", decided_on: "2026-12-04", reason: "言い直し（架空）" }, { actor: "owner", mode: "edit", now: NOW });
    expect(syncLedger(root, id, { actor: "owner", now: NOW }).added).toEqual(["H-0004"]);
    const ledger = loadCase(root, id);
    expect(validateCase(ledger).ok).toBe(true);
    const h = new Map(ledger.hearing.map((r) => [r.id, r]));
    expect(h.get("H-0001")!.status).toBe("unconfirmed");
    expect(h.get("H-0001")!.recorded_by).toBe("claude");
    expect(h.get("H-0003")!.superseded_by).toBe("H-0004");
    expect(h.get("H-0004")!.evidence_ref).toBe("notes/hearing.json");
    expect(loadHearing(root, id).record.ledger_sync.length).toBe(4);
  });
});
