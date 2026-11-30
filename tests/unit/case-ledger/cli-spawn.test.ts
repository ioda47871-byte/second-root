/**
 * The CLI as a real process (spec §4.5): spawned with PIPED stdio, so it honestly has no terminal, against a temporary
 * root. The child's environment is built per call (the test process's own environment is not changed). Fictional
 * data only.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { listCaseIds, loadCase, writeTemplate } from "@/lib/case-ledger/store";
import { readXlsx, writeXlsx, type Cell } from "@/lib/case-ledger/xlsx";

const REPO = join(__dirname, "..", "..", "..");
const TSX = join(REPO, "node_modules", ".bin", "tsx");
const CLI = join(REPO, "scripts", "case-ledger", "cli.ts");
const ID = "CASEF-202612-001";
const tmpDirs: string[] = [];
function tmpRoot(): string {
  const d = mkdtempSync(join(tmpdir(), "case-ledger-cli-"));
  tmpDirs.push(d);
  return join(d, "business");
}
afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
});

/** Runs the CLI with no terminal. `session`: a Claude Code session (CLAUDECODE=1) or not; `extra`: more env. */
function cli(root: string, args: string[], session: boolean, extra: Record<string, string> = {}) {
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test" };
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|SR_LEDGER_ACTOR|SR_BUSINESS_ROOT)$/.test(k)) env[k] = v;
  if (session) env.CLAUDECODE = "1";
  Object.assign(env, extra);
  const r = spawnSync(TSX, [CLI, ...args, "--root", root], { env, input: "", encoding: "utf8", stdio: "pipe", timeout: 60_000 });
  if (r.error) throw new Error(`cli ${args[0]} did not run: ${r.error.message}`);
  if (r.status === null) throw new Error(`cli ${args[0]} was killed (${r.signal ?? "no signal"}); timeout 60 s`);
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const newCase = ["new", "--fictional", "--title", "架空自動車工房 CLI試験", "--pseudonym", "F-auto-cli", "--trade", "auto", "--opened", "2026-12-01"];
const quote = ["add", "doc", "--case", ID, "kind=quote", "status=drafted", "amount_jpy_tax_included=55000"];
const time = ["add", "time", "--case", ID, "date=2026-12-02", "minutes=30", "kind=owner_bound", "purpose=sales", "stage=S7", "actor=owner", "basis=estimated"];

describe("CLI process, piped stdio (no terminal)", { timeout: 120_000 }, () => {
  it("Claude session: actor is claude without --by; --by owner / SR_LEDGER_ACTOR=owner are refused, nothing written", () => {
    const root = tmpRoot();
    const made = cli(root, newCase, true);
    expect(made.code).toBe(0);
    expect(made.out).toContain(`ok new ${ID}`);
    expect(loadCase(root, ID).stage_history[0].by).toBe("claude");

    const claim = cli(root, [...quote, "--by", "owner"], true);
    expect(claim.code).toBe(1);
    expect(claim.err).toContain("OWNER_CLAIM_FROM_CLAUDE_SESSION");
    // an inherited SR_LEDGER_ACTOR=owner fails safe: Claude is blocked, not promoted
    const inherited = cli(root, time, true, { SR_LEDGER_ACTOR: "owner" });
    expect(inherited.code).toBe(1);
    expect(inherited.err).toContain("OWNER_CLAIM_FROM_CLAUDE_SESSION");
    expect(loadCase(root, ID).revision).toBe(1);
  });
  it("no Claude session, --by owner, no terminal: an owner-only row and an ordinary row are refused (OWNER_CONFIRMATION_NEEDS_TTY)", () => {
    const root = tmpRoot();
    expect(cli(root, newCase, true).code).toBe(0);
    const amount = cli(root, [...quote, "--by", "owner"], false);
    expect(amount.code).toBe(1);
    expect(amount.err).toContain("OWNER_CONFIRMATION_NEEDS_TTY");
    const ordinary = cli(root, [...time, "--by", "owner"], false);
    expect(ordinary.code).toBe(1);
    expect(ordinary.err).toContain("OWNER_CONFIRMATION_NEEDS_TTY");
    const rec = loadCase(root, ID);
    expect(rec.revision).toBe(1);
    expect(rec.documents).toEqual([]);
    expect(rec.time_entries).toEqual([]);
  });
  it("import-new: refused for the owner without a terminal (no case created); a Claude session imports ordinary rows as claude", () => {
    const root = tmpRoot();
    const sheets = readXlsx(readFileSync(writeTemplate(root)));
    const head = sheets.find((s) => s.name === "案件")!;
    const set = (k: string, v: string) => (head.rows.find((r) => String(r[0]).endsWith(`[${k}]`))![1] = v);
    set("title", "架空自動車工房 CLI取り込み");
    set("pseudonym", "F-auto-cli2");
    set("trade", "auto");
    set("opened_on", "2026-12-01");
    set("fictional", "TRUE");
    const notes = sheets.find((s) => s.name === "改善メモ")!;
    const keys = notes.rows[0].map((h) => /\[(\w+)\]/.exec(String(h))![1]);
    const v: Record<string, Cell> = { recorded_on: "2026-12-02", area: "sales", observation: "架空の気づき", publishable: "FALSE" };
    notes.rows.push(keys.map((k) => v[k] ?? null));
    const file = join(root, "filled.xlsx");
    writeFileSync(file, writeXlsx(sheets.map((s) => ({ name: s.name, rows: s.rows, hidden: s.hidden }))));

    const owner = cli(root, ["import-new", "--in", file, "--by", "owner"], false);
    expect(owner.code).toBe(1);
    expect(owner.err).toContain("OWNER_CONFIRMATION_NEEDS_TTY");
    expect(listCaseIds(root)).toEqual([]);
    expect(existsSync(join(root, "cases", ID))).toBe(false);

    const claude = cli(root, ["import-new", "--in", file], true);
    expect(claude.code).toBe(0);
    expect(claude.out).toContain(`ok import-new ${ID} improvement_notes+1`);
    expect(loadCase(root, ID).improvement_notes[0].recorded_by).toBe("claude");
  });
});
