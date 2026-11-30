/**
 * The private store of the sales research record (docs/design/sales-research-record-spec.md §3):
 *
 *   <root>/                         0700  default ~/second-root-business/sales-research (SR_SALES_RESEARCH_ROOT / --root)
 *     sales-research.json           0600  CANONICAL (one file)
 *     sales-research.xlsx           0600  generated view + input channel for new rows
 *     files/ mail/ notes/           0700  private evidence (receipts, screenshots) referenced by *_ref
 *     exports/*.csv                 0600  generated, one-way
 *
 * Same guards as the case ledger (lib/case-ledger/store.ts, reused): the root must not be $HOME, a git work tree or
 * under ~/sr-runs; every write names its actor, validates first and replaces the file atomically under a lock.
 * Nothing here reads or writes a database, sends a message or contacts anyone.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { Actor } from "../case-ledger/actor";
import { assertRootAllowed, atomicWrite, csvCell, DEFAULT_ROOT, ensureDir, LedgerError, MAX_INPUT_BYTES, withLock } from "../case-ledger/store";
import { readXlsx, writeXlsx } from "../case-ledger/xlsx";
import { applyArm, applyResearchActor } from "./actor";
import { validateResearch, type Finding } from "./check";
import { rColumnsOf, rRowFrom } from "./columns";
import { evaluationRow } from "./evaluate";
import { RESEARCH_SCHEMA, R_TABLES, R_TABLE_NAMES, type ResearchRecord, type RRow, type RTable } from "./schema";
import { summarizeResearch } from "./summary";
import { mergeResearchWorkbook, researchToSheets, type RMergeResult } from "./workbook";

export { LedgerError as ResearchError };

export const DEFAULT_RESEARCH_ROOT = join(DEFAULT_ROOT, "sales-research");
export const RECORD_FILE = "sales-research.json";
export const WORKBOOK_FILE = "sales-research.xlsx";

export function resolveResearchRoot(flag?: string): string {
  return assertRootAllowed(flag ?? (process.env.SR_SALES_RESEARCH_ROOT || DEFAULT_RESEARCH_ROOT));
}
export const recordPath = (root: string) => join(assertRootAllowed(root), RECORD_FILE);
export const researchWorkbookPath = (root: string) => join(assertRootAllowed(root), WORKBOOK_FILE);

export function canonicalResearchJson(r: ResearchRecord): string {
  return `${JSON.stringify(r, null, 2)}\n`;
}

export function loadResearch(rootIn: string): ResearchRecord {
  const p = recordPath(rootIn);
  if (!existsSync(p)) throw new LedgerError("RESEARCH_NOT_FOUND");
  const res = validateResearch(JSON.parse(readFileSync(p, "utf8")));
  if (!res.record) throw new LedgerError("RESEARCH_FILE_INVALID", res.errors);
  return res.record;
}

const LOCAL_REF = /^(files|mail|notes)\//;
/** Claude-written new rows must point at evidence that exists under the root (the ledger's EVIDENCE_FILE_MISSING). */
function missingEvidence(root: string, current: ResearchRecord | null, next: ResearchRecord, actor: Actor): Finding[] {
  if (actor !== "claude") return [];
  const out: Finding[] = [];
  for (const t of R_TABLE_NAMES) {
    const before = new Set(((current?.[t] ?? []) as RRow[]).map((r) => String(r.id)));
    (next[t] as RRow[]).forEach((row, i) => {
      if (before.has(String(row.id))) return;
      for (const [k, v] of Object.entries(row)) {
        if (k.endsWith("_ref") && typeof v === "string" && LOCAL_REF.test(v) && !existsSync(join(root, v))) out.push({ code: "EVIDENCE_FILE_MISSING", path: `${t}[${i}].${k}`, message: v });
      }
    });
  }
  return out;
}

/** Validate, bump the revision, write atomically under the lock. */
export function saveResearch(rootIn: string, next: ResearchRecord, opts: { expectRevision: number; actor: Actor; now?: string }): { record: ResearchRecord; warnings: Finding[] } {
  const root = assertRootAllowed(rootIn);
  ensureDir(root);
  const p = join(root, RECORD_FILE);
  return withLock(p, () => {
    const current = existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as ResearchRecord) : null;
    if ((current?.revision ?? 0) !== opts.expectRevision) throw new LedgerError("REVISION_CONFLICT");
    const candidate = { ...next, revision: (current?.revision ?? 0) + 1, updated_at: opts.now ?? new Date().toISOString() };
    const res = validateResearch(candidate);
    if (!res.ok || !res.record) throw new LedgerError("RESEARCH_INVALID", res.errors);
    const missing = missingEvidence(root, current, res.record, opts.actor);
    if (missing.length) throw new LedgerError("RESEARCH_INVALID", missing);
    atomicWrite(p, canonicalResearchJson(res.record));
    return { record: res.record, warnings: res.warnings };
  });
}

/** Creates the store and an empty record (a study). Refuses when a record already exists. */
export function initResearch(rootIn: string, opts: { actor: Actor; startedOn: string; salt?: string; fictional?: boolean; now?: string }) {
  const root = assertRootAllowed(rootIn);
  ensureDir(root);
  for (const d of ["files", "mail", "notes", "exports"]) ensureDir(join(root, d));
  if (existsSync(join(root, RECORD_FILE))) throw new LedgerError("RESEARCH_EXISTS");
  const empty = {
    schema: RESEARCH_SCHEMA,
    fictional: opts.fictional ?? false,
    study: { salt: opts.salt ?? randomBytes(12).toString("hex"), started_on: opts.startedOn },
    candidates: [],
    evidence: [],
    hypotheses: [],
    evaluations: [],
    dnc_checks: [],
    effort: [],
    costs: [],
    contacts: [],
    case_links: [],
    decisions: [],
    imports: [],
    revision: 0,
    updated_at: opts.now ?? new Date().toISOString(),
  } as unknown as ResearchRecord;
  return saveResearch(root, empty, { expectRevision: 0, actor: opts.actor, now: opts.now });
}

const nextId = (prefix: string, rows: RRow[]) => `${prefix}-${String(rows.reduce((m, x) => Math.max(m, Number(String(x.id).slice(2)) || 0), 0) + 1).padStart(4, "0")}`;

/** Append one row (values as typed; coerced by the column types). Returns the new row id. */
export function addResearchRow(rootIn: string, table: RTable, values: Record<string, unknown>, opts: { actor: Actor; now?: string }) {
  const root = assertRootAllowed(rootIn);
  if (!R_TABLE_NAMES.includes(table)) throw new LedgerError("TABLE_UNKNOWN");
  const known = new Set(rColumnsOf(table).map((c) => c.key));
  const unknown = Object.keys(values).filter((k) => !known.has(k));
  if (unknown.length) throw new LedgerError("FIELD_UNKNOWN", unknown.map((k) => ({ code: "FIELD_UNKNOWN", path: `${table}.${k}` })));
  if ("id" in values && values.id !== null && values.id !== undefined) throw new LedgerError("ROW_ID_IS_ASSIGNED");
  const rec = loadResearch(root);
  const row = rRowFrom(table, values);
  const problems = applyResearchActor(table, row, opts.actor, true);
  row.id = nextId(R_TABLES[table].prefix, rec[table] as RRow[]);
  if (table === "candidates") problems.push(...applyArm(row, rec.study.salt, true));
  if (problems.length) throw new LedgerError("ACTOR_REFUSED", problems.map((code) => ({ code, path: table })));
  const next = { ...rec, [table]: [...(rec[table] as RRow[]), row] } as ResearchRecord;
  const out = saveResearch(root, next, { expectRevision: rec.revision, actor: opts.actor, now: opts.now });
  return { ...out, rowId: String(row.id) };
}

/** Evaluation snapshots for the given candidates (default: all) on `on`, appended (never replaces older snapshots). */
export function evaluateCandidates(rootIn: string, opts: { on: string; actor: Actor; candidateIds?: string[]; now?: string }) {
  const root = assertRootAllowed(rootIn);
  const rec = loadResearch(root);
  const ids = opts.candidateIds ?? rec.candidates.map((c) => c.id);
  const unknown = ids.filter((id) => !rec.candidates.some((c) => c.id === id));
  if (unknown.length) throw new LedgerError("UNKNOWN_CANDIDATE", unknown.map((id) => ({ code: "UNKNOWN_CANDIDATE", path: id })));
  const rows = [...rec.evaluations] as RRow[];
  const addedIds: string[] = [];
  for (const id of ids) {
    const c = rec.candidates.find((x) => x.id === id)!;
    const row = { id: nextId("V", rows), ...evaluationRow(rec, c, opts.on, opts.actor) } as RRow;
    rows.push(row);
    addedIds.push(String(row.id));
  }
  const out = saveResearch(root, { ...rec, evaluations: rows } as ResearchRecord, { expectRevision: rec.revision, actor: opts.actor, now: opts.now });
  return { ...out, added: addedIds };
}

/** Writes the workbook (default: next to the JSON). `out` is checked like a root (no git tree, no ~/sr-runs). */
export function writeResearchWorkbook(rootIn: string, out?: string): string {
  const root = assertRootAllowed(rootIn);
  const rec = loadResearch(root);
  const path = out ? join(assertRootAllowed(dirname(resolve(out))), basename(out)) : join(root, WORKBOOK_FILE);
  atomicWrite(path, writeXlsx(researchToSheets(rec, summarizeResearch(rec))));
  return path;
}

export function importResearchWorkbook(rootIn: string, file: string, opts: { actor: Actor; dryRun?: boolean; now?: string }) {
  const root = assertRootAllowed(rootIn);
  const st = statSync(file);
  if (!st.isFile()) throw new LedgerError("INPUT_NOT_A_FILE");
  if (st.size > MAX_INPUT_BYTES) throw new LedgerError("XLSX_FILE_TOO_LARGE");
  const rec = loadResearch(root);
  const merged: RMergeResult = mergeResearchWorkbook(rec, readXlsx(readFileSync(file)), { actor: opts.actor });
  const addedIds = Object.values(merged.added).flatMap((x) => x ?? []);
  if (addedIds.length === 0) return { record: rec, added: merged.added, skipped: merged.skipped, unchanged: true, warnings: [] as Finding[], workbookError: null as string | null };
  const withImport = { ...merged.record, imports: [...merged.record.imports, { token: merged.token, imported_at: opts.now ?? new Date().toISOString(), by: opts.actor, added: addedIds }] };
  if (opts.dryRun) {
    const res = validateResearch({ ...withImport, revision: rec.revision + 1 });
    if (!res.ok) throw new LedgerError("RESEARCH_INVALID", res.errors);
    return { record: rec, added: merged.added, skipped: merged.skipped, unchanged: false, warnings: res.warnings, workbookError: null };
  }
  const saved = saveResearch(root, withImport, { expectRevision: rec.revision, actor: opts.actor, now: opts.now });
  let workbookError: string | null = null;
  try {
    writeResearchWorkbook(root);
  } catch (e) {
    workbookError = e instanceof Error ? e.message.split("\n")[0] : "unknown error";
  }
  return { record: saved.record, added: merged.added, skipped: merged.skipped, unchanged: false, warnings: saved.warnings, workbookError };
}

/** One CSV per table (UTF-8 BOM, CRLF; formula-looking text prefixed with '), generated one-way. */
export function exportResearchCsv(rootIn: string): string[] {
  const root = assertRootAllowed(rootIn);
  const rec = loadResearch(root);
  ensureDir(join(root, "exports"));
  const written: string[] = [];
  for (const t of R_TABLE_NAMES) {
    const cols = rColumnsOf(t).map((c) => c.key);
    const lines = [cols.join(",")];
    for (const row of rec[t] as RRow[]) lines.push(cols.map((k) => csvCell(row[k])).join(","));
    const path = join(root, "exports", `research-${t}.csv`);
    atomicWrite(path, `﻿${lines.join("\r\n")}\r\n`);
    written.push(path);
  }
  return written;
}
