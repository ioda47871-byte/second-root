/**
 * The private case store (docs/design/case-ledger-spec.md §3):
 *
 *   <root>/                      0700  default ~/second-root-business (SR_BUSINESS_ROOT or --root)
 *     cases/<case_id>/case.json  0600  CANONICAL (one file per case)
 *     cases/<case_id>/case.xlsx  0600  generated view + input channel (to-xlsx / from-xlsx)
 *     cases/<case_id>/files/     0700  private evidence (photos, mails, signed PDFs) referenced by *_ref
 *     templates/case-ledger-template.xlsx   blank workbook (no data)
 *     exports/*.csv              generated, all cases, for machines (one-way)
 *
 * The root must not be inside a git work tree of this repository, nor under ~/sr-runs (ROOT_FORBIDDEN): real
 * customer data never reaches the public repo or the design worker's run directory. Every write validates first
 * (check.ts) and replaces the file atomically under a lock (CASE_LOCKED).
 */
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { summarizeCase } from "./aggregate";
import { validateCase, type Finding } from "./check";
import { columnsOf, rowFrom } from "./columns";
import { CASE_ID_RE, CASE_SCHEMA, TABLE_NAMES, type CaseRecord, type Row, type Stage, type TableName } from "./schema";
import { canonicalJson, caseToSheets, headerFromSheets, mergeWorkbook, nextRowId, workbookMeta, type MergeResult } from "./workbook";
import { readXlsx, writeXlsx } from "./xlsx";

export class LedgerError extends Error {
  constructor(
    public code: string,
    public findings: Finding[] = [],
  ) {
    super(findings.length ? `${code}: ${findings.map((f) => `${f.code}@${f.path}${f.message ? ` (${f.message})` : ""}`).join("; ")}` : code);
  }
}

export const DEFAULT_ROOT = join(homedir(), "second-root-business");

function realOrSelf(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    const parent = dirname(p);
    return parent === p ? p : join(realOrSelf(parent), p.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)));
  }
}
const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

/** Refuses a root inside any git work tree (walks up looking for .git) or under ~/sr-runs. */
export function assertRootAllowed(root: string, home = homedir()): string {
  const abs = realOrSelf(resolve(root));
  if (inside(abs, realOrSelf(join(home, "sr-runs")))) throw new LedgerError("ROOT_FORBIDDEN_SR_RUNS");
  for (let d = abs; ; d = dirname(d)) {
    if (existsSync(join(d, ".git"))) throw new LedgerError("ROOT_FORBIDDEN_GIT_TREE");
    if (dirname(d) === d) break;
  }
  return abs;
}

export function resolveRoot(flag?: string): string {
  return assertRootAllowed(flag ?? process.env.SR_BUSINESS_ROOT ?? DEFAULT_ROOT);
}

function ensureDir(p: string) {
  mkdirSync(p, { recursive: true, mode: 0o700 });
  chmodSync(p, 0o700);
}

export function initRoot(root: string) {
  ensureDir(root);
  for (const d of ["cases", "templates", "exports"]) ensureDir(join(root, d));
}

const caseDir = (root: string, id: string) => {
  if (!CASE_ID_RE.test(id)) throw new LedgerError("CASE_ID_INVALID");
  return join(root, "cases", id);
};
export const casePath = (root: string, id: string) => join(caseDir(root, id), "case.json");

function atomicWrite(path: string, data: string | Buffer) {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, path);
  chmodSync(path, 0o600);
}

function withLock<T>(path: string, fn: () => T): T {
  const lock = `${path}.lock`;
  let fd: number;
  try {
    fd = openSync(lock, "wx", 0o600);
  } catch {
    throw new LedgerError("CASE_LOCKED");
  }
  try {
    return fn();
  } finally {
    closeSync(fd);
    unlinkSync(lock);
  }
}

export function listCaseIds(root: string): string[] {
  const dir = join(root, "cases");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => CASE_ID_RE.test(n) && existsSync(join(dir, n, "case.json")))
    .sort();
}

export function loadCase(root: string, id: string): CaseRecord {
  const p = casePath(root, id);
  if (!existsSync(p)) throw new LedgerError("CASE_NOT_FOUND");
  const res = validateCase(JSON.parse(readFileSync(p, "utf8")));
  if (!res.record) throw new LedgerError("CASE_FILE_INVALID", res.errors);
  return res.record;
}

/** Validate, bump the revision and write. `expectRevision` guards against a write based on an older read. */
export function saveCase(root: string, next: CaseRecord, opts: { expectRevision?: number; now?: string } = {}): { record: CaseRecord; warnings: Finding[] } {
  const p = casePath(root, next.case_id);
  ensureDir(dirname(p));
  return withLock(p, () => {
    const current = existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as CaseRecord) : null;
    if (opts.expectRevision !== undefined && (current?.revision ?? 0) !== opts.expectRevision) throw new LedgerError("REVISION_CONFLICT");
    const candidate = { ...next, revision: (current?.revision ?? 0) + 1, updated_at: opts.now ?? new Date().toISOString() };
    const res = validateCase(candidate);
    if (!res.ok || !res.record) throw new LedgerError("CASE_INVALID", res.errors);
    atomicWrite(p, canonicalJson(res.record));
    return { record: res.record, warnings: res.warnings };
  });
}

export function nextCaseId(root: string, opened: string, fictional: boolean): string {
  const ym = opened.slice(0, 4) + opened.slice(5, 7);
  const prefix = `CASE${fictional ? "F" : ""}-${ym}-`;
  const used = listCaseIds(root)
    .filter((id) => id.startsWith(prefix))
    .map((id) => Number(id.slice(-3)));
  const n = (used.length ? Math.max(...used) : 0) + 1;
  if (n > 999) throw new LedgerError("CASE_SEQUENCE_FULL");
  return `${prefix}${String(n).padStart(3, "0")}`;
}

export type NewCaseInput = {
  title: string;
  pseudonym: string;
  trade: string;
  opened_on: string;
  fictional?: boolean;
  tax_treatment?: string;
  sales_prospect_id?: string | null;
  sales_outreach_id?: string | null;
  private_csv_ref?: string | null;
  by?: "owner" | "claude";
  now?: string;
};

function newRecord(root: string, input: NewCaseInput): CaseRecord {
  initRoot(root);
  const fictional = input.fictional ?? false;
  const case_id = nextCaseId(root, input.opened_on, fictional);
  const rec = {
    schema: CASE_SCHEMA,
    case_id,
    fictional,
    title: input.title,
    pseudonym: input.pseudonym,
    trade: input.trade,
    stage: "lead",
    stage_history: [{ stage: "lead", on: input.opened_on, by: input.by ?? "owner", note: null }],
    opened_on: input.opened_on,
    links: { sales_prospect_id: input.sales_prospect_id ?? null, sales_outreach_id: input.sales_outreach_id ?? null, private_csv_ref: input.private_csv_ref ?? null },
    tax_treatment: input.tax_treatment ?? "unknown",
    hearing: [],
    materials: [],
    spec_changes: [],
    time_entries: [],
    expenses: [],
    documents: [],
    payments: [],
    improvement_notes: [],
    revision: 0,
    updated_at: input.now ?? new Date().toISOString(),
  } as unknown as CaseRecord;
  return rec;
}

export function createCase(root: string, input: NewCaseInput) {
  const rec = newRecord(root, input);
  const saved = saveCase(root, rec, { expectRevision: 0, now: input.now });
  ensureDir(join(caseDir(root, rec.case_id), "files"));
  return saved;
}

/** Append one row (values as typed: strings are coerced by the column types). Returns the new row id. */
export function addRow(root: string, id: string, table: TableName, values: Record<string, unknown>, opts: { now?: string } = {}) {
  if (!TABLE_NAMES.includes(table)) throw new LedgerError("TABLE_UNKNOWN");
  const known = new Set(columnsOf(table).map((c) => c.key));
  const unknown = Object.keys(values).filter((k) => !known.has(k));
  if (unknown.length) throw new LedgerError("FIELD_UNKNOWN", unknown.map((k) => ({ code: "FIELD_UNKNOWN", path: `${table}.${k}` })));
  if ("id" in values && values.id !== null && values.id !== undefined) throw new LedgerError("ROW_ID_IS_ASSIGNED");
  const rec = loadCase(root, id);
  const row = rowFrom(table, values);
  row.id = nextRowId(table, rec[table] as Row[]);
  const next = { ...rec, [table]: [...(rec[table] as Row[]), row] } as CaseRecord;
  const out = saveCase(root, next, { expectRevision: rec.revision, now: opts.now });
  return { ...out, rowId: String(row.id) };
}

export function setStage(root: string, id: string, stage: Stage, on: string, by: "owner" | "claude", note: string | null, opts: { now?: string } = {}) {
  const rec = loadCase(root, id);
  const next = { ...rec, stage, stage_history: [...rec.stage_history, { stage, on, by, note }] };
  return saveCase(root, next, { expectRevision: rec.revision, now: opts.now });
}

export function workbookPath(root: string, id: string) {
  return join(caseDir(root, id), "case.xlsx");
}

export function writeCaseWorkbook(root: string, id: string, out?: string): string {
  const rec = loadCase(root, id);
  const path = out ?? workbookPath(root, id);
  atomicWrite(path, writeXlsx(caseToSheets(rec, summarizeCase(rec))));
  return path;
}

export function importCaseWorkbook(root: string, id: string, file: string, opts: { acceptEdits?: boolean; dryRun?: boolean; now?: string } = {}): MergeResult & { warnings: Finding[] } {
  const rec = loadCase(root, id);
  const merged = mergeWorkbook(rec, readXlsx(readFileSync(file)), { acceptEdits: opts.acceptEdits });
  if (opts.dryRun) {
    const res = validateCase({ ...merged.record, revision: rec.revision + 1 });
    if (!res.ok) throw new LedgerError("CASE_INVALID", res.errors);
    return { ...merged, warnings: res.warnings };
  }
  const saved = saveCase(root, merged.record, { expectRevision: rec.revision, now: opts.now });
  writeCaseWorkbook(root, id);
  return { ...merged, record: saved.record, warnings: saved.warnings };
}

/** A filled-in blank template → a new case (header from 案件, rows from the table sheets). */
export function importNewCase(root: string, file: string, opts: { now?: string; fictional?: boolean } = {}) {
  const sheets = readXlsx(readFileSync(file));
  const meta = workbookMeta(sheets);
  if (meta.case_id) throw new LedgerError("NOT_A_BLANK_TEMPLATE");
  const h = headerFromSheets(sheets);
  const missing = ["title", "pseudonym", "trade", "opened_on"].filter((k) => !h[k]);
  if (missing.length) throw new LedgerError("TEMPLATE_HEADER_MISSING", missing.map((k) => ({ code: "TEMPLATE_HEADER_MISSING", path: k })));
  const fresh = newRecord(root, {
    title: String(h.title),
    pseudonym: String(h.pseudonym),
    trade: String(h.trade),
    opened_on: String(h.opened_on),
    fictional: opts.fictional ?? h.fictional === true,
    tax_treatment: h.tax_treatment ? String(h.tax_treatment) : undefined,
    sales_prospect_id: (h.sales_prospect_id as string | null) ?? null,
    sales_outreach_id: (h.sales_outreach_id as string | null) ?? null,
    private_csv_ref: (h.private_csv_ref as string | null) ?? null,
    now: opts.now,
  });
  const id = fresh.case_id;
  // rows: the same merge as from-xlsx, with a meta naming the new case (every row is new: no ids). Nothing is written
  // unless the header and every row are valid.
  const withMeta = sheets.map((s) => (s.name === "_meta" ? { ...s, rows: s.rows.map((r) => (r[0] === "case_id" ? ["case_id", id] : r[0] === "revision" ? ["revision", 0] : r)) } : s));
  const merged = mergeWorkbook(fresh, withMeta);
  const saved = saveCase(root, merged.record, { expectRevision: 0, now: opts.now });
  ensureDir(join(caseDir(root, id), "files"));
  writeCaseWorkbook(root, id);
  return { record: saved.record, warnings: saved.warnings, added: merged.added };
}

export function writeTemplate(root: string): string {
  initRoot(root);
  const path = join(root, "templates", "case-ledger-template.xlsx");
  atomicWrite(path, writeXlsx(caseToSheets(null, null)));
  return path;
}

// ---------- CSV export (generated, one-way) ----------

export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  // a cell starting with = + - @ would be a formula in Excel (CSV injection): prefix with '
  if (/^[=+\-@\t\r]/.test(s) && typeof v === "string") s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportCsv(root: string, records: CaseRecord[]): string[] {
  initRoot(root);
  const written: string[] = [];
  for (const t of TABLE_NAMES) {
    const cols = columnsOf(t).map((c) => c.key);
    const lines = [["case_id", ...cols].join(",")];
    for (const r of records) for (const row of r[t] as Row[]) lines.push([r.case_id, ...cols.map((k) => row[k])].map(csvCell).join(","));
    const path = join(root, "exports", `${t}.csv`);
    atomicWrite(path, `﻿${lines.join("\r\n")}\r\n`);
    written.push(path);
  }
  const caseCols = ["case_id", "fictional", "pseudonym", "trade", "stage", "opened_on", "tax_treatment", "sales_prospect_id", "sales_outreach_id", "private_csv_ref", "revision"];
  const lines = [caseCols.join(",")];
  for (const r of records) lines.push([r.case_id, r.fictional, r.pseudonym, r.trade, r.stage, r.opened_on, r.tax_treatment, r.links.sales_prospect_id, r.links.sales_outreach_id, r.links.private_csv_ref, r.revision].map(csvCell).join(","));
  const path = join(root, "exports", "cases.csv");
  atomicWrite(path, `﻿${lines.join("\r\n")}\r\n`);
  written.push(path);
  return written;
}

export function isPrivateMode(root: string): boolean {
  return (statSync(root).mode & 0o077) === 0;
}
