/**
 * Sales research record CLI (docs/design/sales-research-record-spec.md). Offline; reads and writes the PRIVATE store
 * only. It never sends anything, never contacts anyone, never touches a database or sales_prospects.
 *
 *   npx tsx scripts/sales-research/cli.ts <command> [--root DIR] ...
 *
 * Every command that writes needs the actor: --by owner|claude or SR_LEDGER_ACTOR (no default; both given and
 * different → refused). In a Claude Code session the actor is claude and an owner claim is refused. Every write by
 * the owner runs in the owner's own terminal (the case ledger's makeOwnerGate): contact results, the DNC hand check,
 * case links, decisions and meeting resolutions are listed and the owner retypes "sales-research" to confirm.
 *
 *   init --started 2026-12-01 [--salt S] [--fictional]   create the store (0700) and an empty study record
 *   add <table> key=value ...              table: candidates evidence hypotheses dnc_checks effort costs contacts
 *                                          case_links decisions (aliases: candidate fact hypothesis dnc time cost
 *                                          contact link decision). candidate_id may be the candidate's pseudonym.
 *   evaluate --on 2026-12-03 [--candidate C-0001]   append evaluator snapshots (all candidates by default)
 *   link --candidate C-0001 --case CASE-202612-001 --on DATE [--ledger-root DIR]   owner only; the case must exist
 *                                          and --on may not be after the case's opened_on
 *   validate
 *   summary [--json] [--public]           measurements by arm / trade / origin / signal (--public: groups only)
 *   to-xlsx [--out FILE] | from-xlsx --in FILE [--dry-run]
 *   export-csv                            <root>/exports/research-*.csv (generated, one-way)
 *
 * Exit 0 ok, 1 refused / invalid (nothing written), 2 usage, 3 saved but the workbook was not regenerated.
 */
import { readFileSync, readSync } from "node:fs";
import { basename, dirname } from "node:path";
import { isClaudeSession, makeOwnerGate, OwnerConfirmationError, resolveActor, type Actor } from "../../lib/case-ledger/actor";
import { loadCase, resolveRoot as resolveLedgerRoot, rootModeWarning } from "../../lib/case-ledger/store";
import { validateResearch } from "../../lib/sales-research/check";
import { R_TABLE_NAMES, type RTable } from "../../lib/sales-research/schema";
import {
  addResearchRow,
  evaluateCandidates,
  exportResearchCsv,
  importResearchWorkbook,
  initResearch,
  loadResearch,
  recordPath,
  ResearchError,
  resolveResearchRoot,
  writeResearchWorkbook,
} from "../../lib/sales-research/store";
import { publicSummary, summarizeResearch } from "../../lib/sales-research/summary";
import { ResearchImportError } from "../../lib/sales-research/workbook";

const ALIASES: Record<string, RTable> = {
  candidate: "candidates",
  fact: "evidence",
  hypothesis: "hypotheses",
  dnc: "dnc_checks",
  time: "effort",
  cost: "costs",
  contact: "contacts",
  link: "case_links",
  decision: "decisions",
};
const BOOL_FLAGS = new Set(["fictional", "json", "dry-run", "public"]);

class UsageError extends Error {}

/** One line from the terminal on stdin (as the case ledger CLI). */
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
  const root = resolveResearchRoot(str(flags.root));
  const modeWarning = rootModeWarning(root);
  if (modeWarning) process.stderr.write(`warn ${modeWarning}\n`);
  const actor = (): Actor => {
    try {
      return resolveActor(str(flags.by), process.env.SR_LEDGER_ACTOR, { claudeSession: isClaudeSession(process.env) });
    } catch (e) {
      throw new UsageError(`${(e as Error).message}: give --by owner|claude (or SR_LEDGER_ACTOR)`);
    }
  };
  /** The actor, and for the owner the terminal gate every owner write passes (the store calls it). */
  const who = () => {
    const a = actor();
    return a === "owner" ? { actor: "owner" as const, ownerGate } : { actor: "claude" as const };
  };
  switch (cmd) {
    case "init": {
      const r = initResearch(root, { ...who(), startedOn: need(flags, "started"), salt: str(flags.salt), fictional: flags.fictional === true });
      out(`ok init ${recordPath(root)} revision=${r.record.revision}`);
      return 0;
    }
    case "add": {
      const t = (ALIASES[pos[0]] ?? pos[0]) as RTable;
      if (!R_TABLE_NAMES.includes(t)) throw new UsageError(`unknown table ${pos[0]}`);
      const values: Record<string, unknown> = { ...kv };
      if (typeof values.candidate_id === "string" && !/^C-\d{4}$/.test(values.candidate_id)) {
        const c = loadResearch(root).candidates.find((x) => x.pseudonym === values.candidate_id);
        if (c) values.candidate_id = c.id;
      }
      const r = addResearchRow(root, t, values, who());
      out(`ok add ${t} ${r.rowId} revision=${r.record.revision}`);
      for (const w of r.warnings) out(`warn ${w.code} ${w.path}${w.message ? ` — ${w.message}` : ""}`);
      return 0;
    }
    case "evaluate": {
      const ids = str(flags.candidate) ? [need(flags, "candidate")] : undefined;
      const r = evaluateCandidates(root, { ...who(), on: need(flags, "on"), candidateIds: ids });
      for (const id of r.added) {
        const v = r.record.evaluations.find((x) => x.id === id)!;
        out(`ok evaluate ${v.candidate_id} ${id} ${v.verdict} score=${v.score}${v.hold_reasons ? ` hold=${v.hold_reasons}` : ""}`);
      }
      return 0;
    }
    case "link": {
      const caseId = need(flags, "case");
      const candidate = need(flags, "candidate");
      // the ledger root: given, else the parent of <ledger root>/sales-research, else the ledger's own default
      const ledgerRoot = resolveLedgerRoot(str(flags["ledger-root"]) ?? (basename(root) === "sales-research" ? dirname(root) : undefined));
      const c = loadCase(ledgerRoot, caseId);
      if (c.case_id.includes("-POOL-")) throw new UsageError("a candidate links to a case, not to a sales pool");
      if (c.links.private_csv_ref !== `sr-research:${candidate}`) {
        out(`warn LEDGER_LINK_NOT_RECIPROCAL ${caseId} — set its private_csv_ref to sr-research:${candidate} when the case is created (new --csv-ref)`);
      }
      const r = addResearchRow(root, "case_links", { candidate_id: candidate, case_id: caseId, linked_on: need(flags, "on"), case_opened_on: c.opened_on }, who());
      out(`ok link ${candidate} → ${caseId} ${r.rowId}`);
      return 0;
    }
    case "validate": {
      const res = validateResearch(JSON.parse(readFileSync(recordPath(root), "utf8")));
      out(`${res.ok ? "ok" : "INVALID"} errors=${res.errors.length} warnings=${res.warnings.length}`);
      for (const e of res.errors) out(`  error ${e.code} ${e.path}${e.message ? ` — ${e.message}` : ""}`);
      for (const w of res.warnings) out(`  warn ${w.code} ${w.path}${w.message ? ` — ${w.message}` : ""}`);
      return res.ok ? 0 : 1;
    }
    case "summary": {
      const rec = loadResearch(root);
      out(JSON.stringify(flags.public ? publicSummary(rec) : summarizeResearch(rec), null, flags.json ? 0 : 2));
      return 0;
    }
    case "to-xlsx":
      out(`ok to-xlsx ${writeResearchWorkbook(root, str(flags.out))}`);
      return 0;
    case "from-xlsx": {
      const r = importResearchWorkbook(root, need(flags, "in"), { ...who(), dryRun: flags["dry-run"] === true });
      const added = Object.entries(r.added).map(([t, ids]) => `${t}+${ids!.length}`);
      out(`ok from-xlsx${flags["dry-run"] ? " (dry-run, nothing written)" : ""} ${added.join(" ") || "no changes"}${r.skipped ? ` (skipped ${r.skipped} already imported)` : ""}`);
      for (const w of r.warnings) out(`warn ${w.code} ${w.path}${w.message ? ` — ${w.message}` : ""}`);
      if (r.workbookError) {
        out(`saved; workbook not regenerated (${r.workbookError}) — run to-xlsx again`);
        return 3;
      }
      return 0;
    }
    case "export-csv":
      for (const p of exportResearchCsv(root)) out(`ok ${p}`);
      return 0;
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
  } else if (e instanceof ResearchError || e instanceof ResearchImportError || e instanceof OwnerConfirmationError) {
    process.stderr.write(`refused: ${e.message}\n`);
    process.exitCode = 1;
  } else {
    process.stderr.write(`refused: ${e instanceof Error ? e.message.split("\n")[0] : "unknown error"}\n`);
    process.exitCode = 1;
  }
}
