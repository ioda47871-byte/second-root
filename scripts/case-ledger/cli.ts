/**
 * Case ledger CLI (docs/design/case-ledger-spec.md §5–§6). Offline; reads and writes the PRIVATE store only.
 *
 *   npx tsx scripts/case-ledger/cli.ts <command> [--root DIR] ...
 *
 * Every command that writes the record (new, terms, pool, add, stage, from-xlsx, import-new) needs the actor: --by owner|claude
 * or SR_LEDGER_ACTOR in the environment (no default; both given and different → refused). The recorder columns are set
 * from it and cannot be typed. A guard against honest mistakes, not against a false --by (spec §4.4).
 * In a Claude Code session (CLAUDECODE or CLAUDE_CODE_ENTRYPOINT set) the actor is claude without --by, and
 * --by owner / SR_LEDGER_ACTOR=owner are refused (OWNER_CLAIM_FROM_CLAUDE_SESSION). Every write by the owner needs a
 * real terminal (stdin and stdout TTY; else OWNER_CONFIRMATION_NEEDS_TTY); ordinary rows ask nothing more. Owner-only
 * actions (amounts, payments, contracts, customer approvals, --accept-edits, terms, stage
 * contracted/paid/closed/lost/cancelled) ask the owner to retype the case id and each amount. Raises the bar; not
 * authentication (spec §4.5).
 *
 *   init                                    create the store (0700) and its folders
 *   template                                write the blank workbook to <root>/templates/
 *   new --title T --pseudonym P --trade bakery --opened 2026-12-03 [--fictional] [--prospect-id UUID]
 *       [--outreach-id UUID] [--csv-ref REF] [--tax unknown|taxable|exempt] [--private-terms "店名;人名;地名"]
 *       (a real case needs --private-terms: at least the shop's name)
 *   terms --case ID [--add "語;語"] [--remove "語"]   owner only: the words a public learning must never contain
 *   pool --month 2026-12 [--fictional]      the month's sales pool CASE-POOL-202612 (sales time on leads with no case)
 *   add <table> --case ID key=value ...     table: hearing materials spec_changes time_entries expenses documents
 *                                           payments improvement_notes  (aliases: time expense material note)
 *   stage --case ID --to STAGE --on DATE [--note TEXT]
 *   validate [--case ID]                    all cases when --case is omitted
 *   aggregate [--case ID] [--json] [--no-research]   includes the pre-case sales time of <root>/sales-research
 *                                           (derived, not copied; SR_SALES_RESEARCH_ROOT overrides the place; a note on
 *                                           stderr says when it is not included)
 *   to-xlsx --case ID [--out FILE]
 *   from-xlsx --case ID --in FILE [--accept-edits] [--dry-run]
 *   import-new --in FILE                    a filled-in blank template → a new case
 *   export-csv                              <root>/exports/*.csv (generated, all cases)
 *   learnings [--case ID]                   the anonymised, publishable learnings as JSON (stdout)
 *
 * Exit 0 ok, 1 refused / invalid (nothing written), 2 usage, 3 saved but the workbook was not regenerated
 * (run to-xlsx again). Prints ids, counts and finding codes; never prints private text except
 * what `aggregate` / `learnings` are asked for.
 */
import { summarizeAll, summarizeCase } from "../../lib/case-ledger/aggregate";
import { validateCase } from "../../lib/case-ledger/check";
import { publicLearnings } from "../../lib/case-ledger/learnings";
import { isClaudeSession, makeOwnerGate, resolveActor, type Actor } from "../../lib/case-ledger/actor";
import { STAGES, TABLE_NAMES, type Stage, type TableName } from "../../lib/case-ledger/schema";
import {
  addRow,
  casePath,
  createCase,
  ensurePool,
  exportCsv,
  importCaseWorkbook,
  importNewCase,
  initRoot,
  LedgerError,
  listCaseIds,
  loadCase,
  resolveRoot,
  rootModeWarning,
  setPrivateTerms,
  setStage,
  writeCaseWorkbook,
  writeTemplate,
} from "../../lib/case-ledger/store";
import { WorkbookImportError } from "../../lib/case-ledger/workbook";
import { existsSync, readFileSync, readSync } from "node:fs";
import { join } from "node:path";
import { withResearchSales } from "../../lib/sales-research/ledger-bridge";
import { defaultResearchRoot, loadResearch, RECORD_FILE } from "../../lib/sales-research/store";

const ALIASES: Record<string, TableName> = { time: "time_entries", expense: "expenses", material: "materials", note: "improvement_notes", change: "spec_changes", doc: "documents", payment: "payments" };
const BOOL_FLAGS = new Set(["fictional", "json", "accept-edits", "dry-run", "no-research"]);

function parse(argv: string[]) {
  const flags: Record<string, string | true> = {};
  const pos: string[] = [];
  const kv: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      if (BOOL_FLAGS.has(k)) flags[k] = true;
      else {
        const v = argv[++i];
        if (v === undefined) throw new UsageError(`--${k} needs a value`);
        flags[k] = v;
      }
    } else if (/^[a-z_0-9]+=/.test(a)) {
      const j = a.indexOf("=");
      kv[a.slice(0, j)] = a.slice(j + 1);
    } else pos.push(a);
  }
  return { flags, pos, kv };
}
class UsageError extends Error {}
class RefusedError extends Error {}

/** One line from the terminal on stdin (synchronous; retries while a non-blocking TTY has nothing yet). */
function readLineSync(): string | null {
  const buf = Buffer.alloc(1);
  const bytes: number[] = [];
  for (;;) {
    let n = 0;
    try {
      n = readSync(0, buf, 0, 1, null);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EAGAIN") {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
        continue;
      }
      throw e;
    }
    if (n === 0) return bytes.length ? Buffer.from(bytes).toString("utf8") : null;
    if (buf[0] === 0x0a) return Buffer.from(bytes).toString("utf8").replace(/\r$/, "");
    bytes.push(buf[0]);
  }
}
const ownerGate = makeOwnerGate({
  stdinIsTTY: process.stdin.isTTY === true,
  stdoutIsTTY: process.stdout.isTTY === true,
  ask: (prompt) => {
    process.stdout.write(prompt);
    return readLineSync();
  },
  say: (line) => process.stdout.write(`${line}\n`),
});

const out = (s: string) => process.stdout.write(`${s}\n`);
const str = (v: string | true | undefined) => (typeof v === "string" ? v : undefined);
function need(flags: Record<string, string | true>, k: string): string {
  const v = str(flags[k]);
  if (!v) throw new UsageError(`--${k} is required`);
  return v;
}

function main(argv: string[]): number {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "help" || cmd === "--help") {
    out(readFileSync(__filename, "utf8").split("*/")[0]);
    return cmd ? 0 : 2;
  }
  const { flags, pos, kv } = parse(rest);
  const root = resolveRoot(str(flags.root));
  const modeWarning = rootModeWarning(root);
  if (modeWarning) process.stderr.write(`warn ${modeWarning}\n`);
  const actor = (): Actor => {
    try {
      return resolveActor(str(flags.by), process.env.SR_LEDGER_ACTOR, { claudeSession: isClaudeSession(process.env) });
    } catch (e) {
      const code = (e as Error).message;
      if (code === "OWNER_CLAIM_FROM_CLAUDE_SESSION") throw new RefusedError(`${code}: this is a Claude Code session; owner actions are run by the owner in their own terminal`);
      throw new UsageError(`${code}: give --by owner|claude (or SR_LEDGER_ACTOR)`);
    }
  };
  const savedButNoWorkbook = (err: string | null) => {
    if (!err) return 0;
    out(`saved; workbook not regenerated (${err}) — run to-xlsx again`);
    return 3;
  };
  switch (cmd) {
    case "init":
      initRoot(root);
      out(`ok init ${root}`);
      return 0;
    case "template":
      out(`ok template ${writeTemplate(root)}`);
      return 0;
    case "new": {
      const r = createCase(root, {
        title: need(flags, "title"),
        pseudonym: need(flags, "pseudonym"),
        trade: need(flags, "trade"),
        opened_on: need(flags, "opened"),
        fictional: flags.fictional === true,
        tax_treatment: str(flags.tax),
        sales_prospect_id: str(flags["prospect-id"]) ?? null,
        sales_outreach_id: str(flags["outreach-id"]) ?? null,
        private_csv_ref: str(flags["csv-ref"]) ?? null,
        private_terms: (str(flags["private-terms"]) ?? "").split(/[;；]/).map((t) => t.trim()).filter(Boolean),
        actor: actor(),
        ownerGate,
      });
      out(`ok new ${r.record.case_id} ${casePath(root, r.record.case_id)}`);
      return 0;
    }
    case "terms": {
      const split = (v: string | undefined) => (v ?? "").split(/[;；]/).map((t) => t.trim()).filter(Boolean);
      const add = split(str(flags.add));
      const remove = split(str(flags.remove));
      if (!add.length && !remove.length) throw new UsageError("terms needs --add or --remove");
      const r = setPrivateTerms(root, need(flags, "case"), { add, remove }, actor(), { ownerGate });
      out(`ok terms ${r.record.case_id} count=${r.record.private_terms.length}`);
      return 0;
    }
    case "pool": {
      const r = ensurePool(root, need(flags, "month"), { fictional: flags.fictional === true, actor: actor(), ownerGate });
      out(`ok pool ${r.case_id}`);
      return 0;
    }
    case "add": {
      const t = (ALIASES[pos[0]] ?? pos[0]) as TableName;
      if (!TABLE_NAMES.includes(t)) throw new UsageError(`unknown table ${pos[0]}`);
      const r = addRow(root, need(flags, "case"), t, kv, { actor: actor(), ownerGate });
      out(`ok add ${r.record.case_id} ${r.rowId} revision=${r.record.revision}`);
      for (const w of r.warnings) out(`warn ${w.code} ${w.path}`);
      return 0;
    }
    case "stage": {
      const to = need(flags, "to") as Stage;
      if (!STAGES.includes(to)) throw new UsageError(`unknown stage ${to}`);
      const r = setStage(root, need(flags, "case"), to, need(flags, "on"), actor(), str(flags.note) ?? null, { ownerGate });
      out(`ok stage ${r.record.case_id} ${to}`);
      return 0;
    }
    case "validate": {
      const ids = str(flags.case) ? [need(flags, "case")] : listCaseIds(root);
      let bad = 0;
      for (const id of ids) {
        const res = validateCase(JSON.parse(readFileSync(casePath(root, id), "utf8")));
        out(`${res.ok ? "ok" : "INVALID"} ${id} errors=${res.errors.length} warnings=${res.warnings.length}`);
        for (const e of res.errors) out(`  error ${e.code} ${e.path}${e.message ? ` — ${e.message}` : ""}`);
        for (const w of res.warnings) out(`  warn ${w.code} ${w.path}`);
        if (!res.ok) bad++;
      }
      return bad ? 1 : 0;
    }
    case "aggregate": {
      // Pre-case sales time is canonical in the sales research record; it is derived into the cases / sales pools
      // here, in memory (lib/sales-research/ledger-bridge.ts). --no-research shows the ledger files alone.
      let records = listCaseIds(root).map((id) => loadCase(root, id));
      let research: Record<string, unknown> = { included: false };
      const researchRoot = defaultResearchRoot(root);
      if (flags["no-research"] === true) process.stderr.write("note: sales research not included (--no-research): pre-case sales time is missing from these totals\n");
      else if (!existsSync(join(researchRoot, RECORD_FILE))) process.stderr.write(`note: sales research not included (no record at ${researchRoot})\n`);
      else {
        const bridged = withResearchSales(records, loadResearch(researchRoot));
        records = bridged.records;
        research = { included: true, root: researchRoot, derived_time_entries: bridged.derived_time_entries, derived_expenses: bridged.derived_expenses, synthesized_pools: bridged.synthesized_pools, warnings: bridged.warnings };
      }
      if (str(flags.case)) {
        const id = need(flags, "case");
        const rec = records.find((r) => r.case_id === id) ?? loadCase(root, id);
        out(JSON.stringify({ ...summarizeCase(rec), sales_research: research }, null, flags.json ? 0 : 2));
      } else {
        const all = summarizeAll(records);
        const view = flags.json ? all : { ...all, per_case: all.per_case.map((c) => c.case_id), pools: all.pools.map((c) => c.case_id) };
        out(JSON.stringify({ ...view, sales_research: research }, null, flags.json ? 0 : 2));
      }
      return 0;
    }
    case "to-xlsx":
      out(`ok to-xlsx ${writeCaseWorkbook(root, need(flags, "case"), str(flags.out))}`);
      return 0;
    case "from-xlsx": {
      const r = importCaseWorkbook(root, need(flags, "case"), need(flags, "in"), { actor: actor(), acceptEdits: flags["accept-edits"] === true, dryRun: flags["dry-run"] === true, ownerGate });
      for (const w of r.warnings) if (r.unchanged) out(`warn ${w.code} ${w.path}`);
      if (r.unchanged) {
        out(`ok from-xlsx ${r.record.case_id} no changes (nothing written)${r.skipped ? `; ${r.skipped} row(s) already imported from this workbook` : ""}`);
        return 0;
      }
      const added = Object.entries(r.added).map(([t, ids]) => `${t}+${ids!.length}`);
      const edited = Object.entries(r.edited).map(([t, ids]) => `${t}~${ids!.length}`);
      out(`ok from-xlsx${flags["dry-run"] ? " (dry-run, nothing written)" : ""} ${r.record.case_id} ${[...added, ...edited].join(" ") || "no changes"}${r.skipped ? ` (skipped ${r.skipped} already imported)` : ""}`);
      for (const w of r.warnings) out(`warn ${w.code} ${w.path}`);
      return savedButNoWorkbook(r.workbookError);
    }
    case "import-new": {
      const r = importNewCase(root, need(flags, "in"), { actor: actor(), ownerGate });
      out(`ok import-new ${r.record.case_id} ${Object.entries(r.added).map(([t, ids]) => `${t}+${ids!.length}`).join(" ")}`);
      return savedButNoWorkbook(r.workbookError);
    }
    case "export-csv":
      for (const p of exportCsv(root, listCaseIds(root).map((id) => loadCase(root, id)))) out(`ok ${p}`);
      return 0;
    case "learnings": {
      const ids = str(flags.case) ? [need(flags, "case")] : listCaseIds(root);
      out(JSON.stringify(ids.flatMap((id) => publicLearnings(loadCase(root, id))), null, 2));
      return 0;
    }
    default:
      throw new UsageError(`unknown command ${cmd}`);
  }
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  if (e instanceof UsageError) {
    process.stderr.write(`usage: ${e.message} (run with --help)\n`);
    process.exitCode = 2;
  } else if (e instanceof LedgerError || e instanceof WorkbookImportError || e instanceof RefusedError) {
    process.stderr.write(`refused: ${e.message}\n`);
    process.exitCode = 1;
  } else {
    process.stderr.write(`refused: ${e instanceof Error ? e.message.split("\n")[0] : "unknown error"}\n`);
    process.exitCode = 1;
  }
}
