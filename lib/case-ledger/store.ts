/**
 * The private case store (docs/design/case-ledger-spec.md §3):
 *
 *   <root>/                      0700  default ~/second-root-business (SR_BUSINESS_ROOT or --root)
 *     cases/<case_id>/case.json  0600  CANONICAL (one file per case; CASE-POOL-YYYYMM = the month's sales pool)
 *     cases/<case_id>/case.xlsx  0600  generated view + input channel (to-xlsx / from-xlsx)
 *     cases/<case_id>/files/     0700  private evidence (photos, mails, signed PDFs) referenced by *_ref
 *     templates/case-ledger-template.xlsx   blank workbook (no data)
 *     exports/*.csv              generated, all cases, for machines (one-way)
 *
 * The root must not be $HOME, inside a git work tree, nor under ~/sr-runs (ROOT_FORBIDDEN_*): real customer data
 * never reaches the public repo or the design worker's run directory. Every entry point checks it. Every write names
 * its actor (actor.ts), validates first (check.ts) and replaces the file atomically under a lock (CASE_LOCKED).
 */
import { AmountFromError, resolveAmountFrom } from "./amount-from";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, chmodSync, writeSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { applyActor, OwnerConfirmationError, ownerOnlyActions, RECORDER_FIELDS, type Actor, type OwnerAction, type OwnerGate } from "./actor";
import { summarizeCase } from "./aggregate";
import { CLAUDE_FORBIDDEN_STAGES, stageEntryProblem, validateCase, type Finding } from "./check";
import { columnsOf, rowFrom } from "./columns";
import { CASE_ID_RE, CASE_SCHEMA, isDerivedHearingRow, parseCaseId, TABLE_NAMES, type CaseRecord, type Row, type Stage, type TableName } from "./schema";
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
/** Workbooks larger than this are refused before they are read (XLSX_FILE_TOO_LARGE). */
export const MAX_INPUT_BYTES = 20 * 1024 * 1024;

function realOrSelf(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    const parent = dirname(p);
    return parent === p ? p : join(realOrSelf(parent), p.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)));
  }
}
const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

/** Refuses $HOME itself, any git work tree (walks up looking for .git) and ~/sr-runs. Returns the real path. */
export function assertRootAllowed(root: string, home = homedir()): string {
  const abs = realOrSelf(resolve(root));
  if (abs === realOrSelf(home)) throw new LedgerError("ROOT_FORBIDDEN_HOME");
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

/** Creates a directory 0700; an existing directory (e.g. a root the owner made) is left as it is. */
function ensureDir(p: string) {
  if (existsSync(p)) return;
  mkdirSync(p, { recursive: true, mode: 0o700 });
  chmodSync(p, 0o700);
}

export function initRoot(rootIn: string): string {
  const root = assertRootAllowed(rootIn);
  ensureDir(root);
  for (const d of ["cases", "templates", "exports"]) ensureDir(join(root, d));
  return root;
}

const caseDir = (root: string, id: string) => {
  if (!CASE_ID_RE.test(id)) throw new LedgerError("CASE_ID_INVALID");
  return join(root, "cases", id);
};
export const casePath = (root: string, id: string) => join(caseDir(root, id), "case.json");

/** Write a temp file, fsync it, rename it over the target, fsync the directory (survives a crash or power loss). */
function atomicWrite(path: string, data: string | Buffer) {
  const tmp = `${path}.tmp-${process.pid}`;
  // a stale temp file (or a symlink planted there) is removed, then the temp file is created exclusively
  try {
    unlinkSync(tmp);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const fd = openSync(tmp, "wx", 0o600);
  try {
    writeSync(fd, typeof data === "string" ? Buffer.from(data, "utf8") : data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
  chmodSync(path, 0o600);
  try {
    const dfd = openSync(dirname(path), "r");
    try {
      fsyncSync(dfd);
    } finally {
      closeSync(dfd);
    }
  } catch {
    // some filesystems (e.g. a Windows drive under WSL) cannot fsync a directory; the file itself is synced
  }
}

/** A warning when the root can be read by the group or others (the owner made it; it is not changed for them). */
export function rootModeWarning(rootIn: string): string | null {
  const root = assertRootAllowed(rootIn);
  if (!existsSync(root)) return null;
  const mode = statSync(root).mode & 0o777;
  return mode & 0o077 ? `ROOT_MODE_OPEN: ${root} is ${mode.toString(8)}; chmod 700 it (customer data)` : null;
}

/**
 * An exclusive lock file next to the case (`case.json.lock`, holding the pid and the time). Only "the file already
 * exists" is CASE_LOCKED; the message names the lock. A lock left by a crashed process: check that the pid in it is
 * not running (`ps -p <pid>`), then delete the .lock file by hand.
 */
function withLock<T>(path: string, fn: () => T): T {
  const lock = `${path}.lock`;
  let fd: number;
  try {
    fd = openSync(lock, "wx", 0o600);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") {
      let holder = "";
      try {
        holder = readFileSync(lock, "utf8").trim();
      } catch {
        holder = "unreadable";
      }
      throw new LedgerError("CASE_LOCKED", [{ code: "CASE_LOCKED", path: lock, message: `held by ${holder || "unknown"}; if that pid is not running, delete the lock file` }]);
    }
    throw e;
  }
  try {
    writeSync(fd, `pid=${process.pid} at=${new Date().toISOString()}\n`);
    return fn();
  } finally {
    closeSync(fd);
    unlinkSync(lock);
  }
}

export function listCaseIds(rootIn: string): string[] {
  const root = assertRootAllowed(rootIn);
  const dir = join(root, "cases");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => CASE_ID_RE.test(n) && existsSync(join(dir, n, "case.json")))
    .sort();
}

export function loadCase(rootIn: string, id: string): CaseRecord {
  const root = assertRootAllowed(rootIn);
  const p = casePath(root, id);
  if (!existsSync(p)) throw new LedgerError("CASE_NOT_FOUND");
  const res = validateCase(JSON.parse(readFileSync(p, "utf8")));
  if (!res.record) throw new LedgerError("CASE_FILE_INVALID", res.errors);
  return res.record;
}

const LOCAL_REF = /^(files|mail|docs|notes)\//;
/** Evidence refs of rows that are new or changed in this write and written by Claude must exist under cases/<id>/. */
function missingEvidence(root: string, current: CaseRecord | null, next: CaseRecord, actor: Actor | undefined): Finding[] {
  const out: Finding[] = [];
  for (const t of TABLE_NAMES) {
    const before = new Map(((current?.[t] ?? []) as Row[]).map((r) => [String(r.id), JSON.stringify(r)]));
    (next[t] as Row[]).forEach((row, i) => {
      if (before.get(String(row.id)) === JSON.stringify(row)) return;
      const byClaude = actor === "claude" || RECORDER_FIELDS.some((f) => row[f] === "claude");
      if (!byClaude) return;
      for (const [k, v] of Object.entries(row)) {
        if (k.endsWith("_ref") && typeof v === "string" && LOCAL_REF.test(v) && !existsSync(join(caseDir(root, next.case_id), v))) {
          out.push({ code: "EVIDENCE_FILE_MISSING", path: `${t}[${i}].${k}`, message: v });
        }
      }
    });
  }
  return out;
}

/**
 * Warnings shown after a write. PRIVATE_TERMS_EMPTY on a fictional case is left to `validate` (it would otherwise
 * repeat on every add and import); on a real case it is an error and never reaches here.
 */
export function writeWarnings(ws: Finding[]): Finding[] {
  return ws.filter((w) => w.code !== "PRIVATE_TERMS_EMPTY");
}

/** Validate, bump the revision and write. `expectRevision` guards against a write based on an older read. */
function saveCase(rootIn: string, next: CaseRecord, opts: { expectRevision?: number; now?: string; actor?: Actor } = {}): { record: CaseRecord; warnings: Finding[] } {
  const root = assertRootAllowed(rootIn);
  const p = casePath(root, next.case_id);
  ensureDir(dirname(p));
  return withLock(p, () => {
    const current = existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as CaseRecord) : null;
    if (opts.expectRevision !== undefined && (current?.revision ?? 0) !== opts.expectRevision) throw new LedgerError("REVISION_CONFLICT");
    const candidate = { ...next, revision: (current?.revision ?? 0) + 1, updated_at: opts.now ?? new Date().toISOString() };
    const res = validateCase(candidate);
    if (!res.ok || !res.record) throw new LedgerError("CASE_INVALID", res.errors);
    const missing = missingEvidence(root, current, res.record, opts.actor);
    if (missing.length) throw new LedgerError("CASE_INVALID", missing);
    atomicWrite(p, canonicalJson(res.record));
    return { record: res.record, warnings: writeWarnings(res.warnings) };
  });
}

export function nextCaseId(rootIn: string, opened: string, fictional: boolean): string {
  const ym = opened.slice(0, 4) + opened.slice(5, 7);
  const prefix = `CASE${fictional ? "F" : ""}-${ym}-`;
  const used = listCaseIds(rootIn)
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
  private_terms?: string[];
  sales_prospect_id?: string | null;
  sales_outreach_id?: string | null;
  private_csv_ref?: string | null;
  source_sha256?: string | null;
  now?: string;
  /** Internal: a fixed id (sales pools). */
  case_id?: string;
} & ActorOpts;

/**
 * Who writes, and for the owner the gate every owner write passes (spec §4.5): the CLI's terminal confirmation, or an
 * explicit trusted gate in tests. An owner write without a gate is refused (OWNER_GATE_REQUIRED), so a library caller
 * cannot write as the owner by forgetting it.
 */
export type ActorOpts = { actor: "claude"; ownerGate?: OwnerGate } | { actor: "owner"; ownerGate: OwnerGate };
export type WriteOpts = ActorOpts & { now?: string };

function gate(opts: { actor: Actor; ownerGate?: OwnerGate }, caseId: string, actions: OwnerAction[]) {
  if (opts.actor !== "owner") return;
  if (typeof opts.ownerGate !== "function") throw new OwnerConfirmationError("OWNER_GATE_REQUIRED", "a write by the owner needs the owner's gate");
  opts.ownerGate(caseId, actions);
}

/** The date in Japan at `now` (ISO, default: the present). */
const japanDate = (now?: string) => new Date((now ? Date.parse(now) : Date.now()) + 9 * 3600_000).toISOString().slice(0, 10);

/** The checks saveCase will make, run BEFORE the gate, so the owner is never asked to confirm a write that fails. */
function precheck(root: string, current: CaseRecord | null, next: CaseRecord, actor: Actor, now?: string) {
  const res = validateCase({ ...next, revision: (current?.revision ?? 0) + 1 });
  if (!res.ok || !res.record) throw new LedgerError("CASE_INVALID", res.errors);
  // only NEW stage entries: a case already delivered in an older store stays writable
  const past = current?.stage_history.length ?? 0;
  const early = next.stage_history.slice(past).flatMap((_, i) => {
    const problem = stageEntryProblem(next, past + i, japanDate(now));
    return problem ? [{ ...problem, path: `stage_history[${past + i}]` }] : [];
  });
  if (early.length) throw new LedgerError("CASE_INVALID", early);
  const missing = missingEvidence(root, current, res.record, actor);
  if (missing.length) throw new LedgerError("CASE_INVALID", missing);
}

function newRecord(root: string, input: NewCaseInput): CaseRecord {
  initRoot(root);
  const fictional = input.fictional ?? false;
  const case_id = input.case_id ?? nextCaseId(root, input.opened_on, fictional);
  return {
    schema: CASE_SCHEMA,
    case_id,
    fictional,
    title: input.title,
    pseudonym: input.pseudonym,
    private_terms: input.private_terms ?? [],
    trade: input.trade,
    stage: "lead",
    stage_history: [{ stage: "lead", on: input.opened_on, by: input.actor, note: null }],
    opened_on: input.opened_on,
    links: {
      sales_prospect_id: input.sales_prospect_id ?? null,
      sales_outreach_id: input.sales_outreach_id ?? null,
      private_csv_ref: input.private_csv_ref ?? null,
      source_sha256: input.source_sha256 ?? null,
    },
    tax_treatment: input.tax_treatment ?? "unknown",
    hearing: [],
    materials: [],
    spec_changes: [],
    time_entries: [],
    expenses: [],
    documents: [],
    payments: [],
    improvement_notes: [],
    imports: [],
    revision: 0,
    updated_at: input.now ?? new Date().toISOString(),
  } as unknown as CaseRecord;
}

/**
 * A new case. Initial private terms are not an owner-only action: they only make publication stricter, and removing
 * one later is owner-only (`terms`, gated). Spec §4.5.
 */
export function createCase(rootIn: string, input: NewCaseInput) {
  const root = assertRootAllowed(rootIn);
  const rec = newRecord(root, input);
  precheck(root, null, rec, input.actor);
  gate(input, rec.case_id, []);
  const saved = saveCase(root, rec, { expectRevision: 0, now: input.now, actor: input.actor });
  ensureDir(join(caseDir(root, rec.case_id), "files"));
  return saved;
}

/** The month's sales pool (CASE-POOL-YYYYMM): created on first use, returned as it is afterwards. */
export function ensurePool(rootIn: string, month: string, opts: WriteOpts & { fictional?: boolean }): CaseRecord {
  const root = assertRootAllowed(rootIn);
  const m = /^(20\d{2})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) throw new LedgerError("POOL_MONTH_INVALID");
  const id = `CASE${opts.fictional ? "F" : ""}-POOL-${m[1]}${m[2]}`;
  if (existsSync(casePath(root, id))) return loadCase(root, id);
  return createCase(root, {
    case_id: id,
    title: `営業プール ${month}`,
    pseudonym: `pool-${m[1]}${m[2]}`,
    trade: "other",
    opened_on: `${month}-01`,
    fictional: opts.fictional,
    ...actorOf(opts),
    now: opts.now,
  }).record;
}

const actorOf = (o: ActorOpts): ActorOpts => (o.actor === "owner" ? { actor: "owner", ownerGate: o.ownerGate } : { actor: "claude" });

/** Append one row (values as typed: strings are coerced by the column types). Returns the new row id. */
export function addRow(rootIn: string, id: string, table: TableName, values: Record<string, unknown>, opts: WriteOpts) {
  const root = assertRootAllowed(rootIn);
  if (!TABLE_NAMES.includes(table)) throw new LedgerError("TABLE_UNKNOWN");
  const known = new Set(columnsOf(table).map((c) => c.key));
  const unknown = Object.keys(values).filter((k) => !known.has(k));
  if (unknown.length) throw new LedgerError("FIELD_UNKNOWN", unknown.map((k) => ({ code: "FIELD_UNKNOWN", path: `${table}.${k}` })));
  if ("id" in values && values.id !== null && values.id !== undefined) throw new LedgerError("ROW_ID_IS_ASSIGNED");
  const rec = loadCase(root, id);
  let resolved: Record<string, unknown>;
  try {
    resolved = resolveAmountFrom(rec, table, values);
  } catch (e) {
    if (e instanceof AmountFromError) throw new LedgerError("AMOUNT_FROM_REFUSED", [{ code: "AMOUNT_FROM_REFUSED", path: table, message: e.message }]);
    throw e;
  }
  const row = rowFrom(table, resolved);
  if (table === "hearing" && isDerivedHearingRow(row)) throw new LedgerError("DERIVED_ROW_VIA_ADD", [{ code: "DERIVED_ROW_VIA_ADD", path: table, message: "rows pointing at notes/hearing.json come from scripts/hearing sync-ledger" }]);
  const problems = applyActor(table, row, opts.actor, true);
  if (problems.length) throw new LedgerError("ACTOR_REFUSED", problems.map((code) => ({ code, path: table })));
  row.id = nextRowId(table, rec[table] as Row[]);
  const next = { ...rec, [table]: [...(rec[table] as Row[]), row] } as CaseRecord;
  precheck(root, rec, next, opts.actor);
  gate(opts, rec.case_id, ownerOnlyActions(table, row, `${table}:${row.id}`));
  const out = saveCase(root, next, { expectRevision: rec.revision, now: opts.now, actor: opts.actor });
  return { ...out, rowId: String(row.id) };
}

/**
 * Overloads (spec §4.5 item 4): actor "claude" needs no gate; actor "owner" — or an actor only known at run time —
 * must pass `ownerGate`, as with ActorOpts. Without one an owner write is refused at run time too (OWNER_GATE_REQUIRED).
 */
export function setStage(rootIn: string, id: string, stage: Stage, on: string, actor: "claude", note: string | null, opts?: { now?: string; ownerGate?: OwnerGate }): ReturnType<typeof saveCase>;
export function setStage(rootIn: string, id: string, stage: Stage, on: string, actor: Actor, note: string | null, opts: { now?: string; ownerGate: OwnerGate }): ReturnType<typeof saveCase>;
export function setStage(rootIn: string, id: string, stage: Stage, on: string, actor: Actor, note: string | null, opts: { now?: string; ownerGate?: OwnerGate } = {}) {
  const root = assertRootAllowed(rootIn);
  const decisive = (CLAUDE_FORBIDDEN_STAGES as readonly string[]).includes(stage);
  if (actor === "claude" && decisive) throw new LedgerError("STAGE_BY_CLAUDE_ACTOR");
  const rec = loadCase(root, id);
  const next = { ...rec, stage, stage_history: [...rec.stage_history, { stage, on, by: actor, note }] };
  precheck(root, rec, next, actor, opts.now);
  gate({ actor, ownerGate: opts.ownerGate }, rec.case_id, decisive ? [{ ref: `stage:${stage}`, reasons: ["stage"], amount_jpy: null }] : []);
  return saveCase(root, next, { expectRevision: rec.revision, now: opts.now, actor });
}

/** Owner only: add / remove private terms (the words that must never appear in a public learning). */
export function setPrivateTerms(rootIn: string, id: string, change: { add?: string[]; remove?: string[] }, actor: "claude", opts?: { now?: string; ownerGate?: OwnerGate }): ReturnType<typeof saveCase>;
export function setPrivateTerms(rootIn: string, id: string, change: { add?: string[]; remove?: string[] }, actor: Actor, opts: { now?: string; ownerGate: OwnerGate }): ReturnType<typeof saveCase>;
export function setPrivateTerms(rootIn: string, id: string, change: { add?: string[]; remove?: string[] }, actor: Actor, opts: { now?: string; ownerGate?: OwnerGate } = {}) {
  const root = assertRootAllowed(rootIn);
  if (actor !== "owner") throw new LedgerError("TERMS_BY_CLAUDE_ACTOR");
  const rec = loadCase(root, id);
  const remove = new Set((change.remove ?? []).map((t) => t.trim()));
  const missing = [...remove].filter((t) => !rec.private_terms.includes(t));
  if (missing.length) throw new LedgerError("TERM_NOT_FOUND", missing.map((t) => ({ code: "TERM_NOT_FOUND", path: "private_terms", message: `${t.length} chars` })));
  const kept = rec.private_terms.filter((t) => !remove.has(t));
  const terms = [...new Set([...kept, ...(change.add ?? []).map((t) => t.trim()).filter(Boolean)])];
  const next = { ...rec, private_terms: terms };
  precheck(root, rec, next, actor);
  gate({ actor, ownerGate: opts.ownerGate }, rec.case_id, [{ ref: `terms:+${(change.add ?? []).length}/-${remove.size}`, reasons: ["terms"], amount_jpy: null }]);
  return saveCase(root, next, { expectRevision: rec.revision, now: opts.now, actor });
}

export type HearingRowInput = {
  /** The row's values (no id, no recorded_by: set here). Must be a DERIVED row (evidence_ref = DERIVED_HEARING_REF). */
  values: Record<string, unknown>;
  /** An existing derived row this one replaces (its superseded_by is set to the new row). */
  supersedes?: string | null;
};

/**
 * The ONLY way another module adds rows to the ledger (lib/hearing sync-ledger): derived hearing rows, appended in one
 * write, each optionally superseding an earlier derived row. Same path as addRow: recorder from the actor
 * (applyActor, strict) → validate → owner gate (ownerOnlyActions: a confirmed item the customer decided is a
 * customer_approval) → revision → lock → atomic write. Refused: a non-derived row (NOT_DERIVED_ROW), superseding a row
 * that is not derived, unknown or already superseded (SUPERSEDE_INVALID), and Claude superseding a row the owner
 * recorded (SUPERSEDE_OWNER_ROW_BY_CLAUDE).
 */
/** A mirror row's statement names the hearing question it mirrors (lib/hearing sync-ledger). */
const DERIVED_STATEMENT_RE = /^［ヒアリング [a-z][a-z0-9]*(\.[a-z][a-z0-9_]*){1,3}］/;

export function appendHearingRows(rootIn: string, id: string, items: HearingRowInput[], opts: WriteOpts & { expectRevision?: number }): { record: CaseRecord; warnings: Finding[]; rowIds: string[] } {
  const root = assertRootAllowed(rootIn);
  const rec = loadCase(root, id);
  if (opts.expectRevision !== undefined && rec.revision !== opts.expectRevision) throw new LedgerError("REVISION_CONFLICT");
  let rows = [...(rec.hearing as Row[])];
  const problems: Finding[] = [];
  const actions: OwnerAction[] = [];
  const rowIds: string[] = [];
  const known = new Set(columnsOf("hearing").map((c) => c.key));
  items.forEach((item, i) => {
    const p = `hearing+${i}`;
    const unknown = Object.keys(item.values).filter((k) => !known.has(k) || k === "id");
    if (unknown.length) problems.push({ code: "FIELD_UNKNOWN", path: p, message: unknown.join(",") });
    if (item.values.superseded_by !== null && item.values.superseded_by !== undefined) problems.push({ code: "SUPERSEDED_BY_ON_INPUT", path: p, message: "a new row is never superseded; pass `supersedes` for the row it replaces" });
    const row = rowFrom("hearing", item.values);
    if (!isDerivedHearingRow(row)) problems.push({ code: "NOT_DERIVED_ROW", path: p });
    if (typeof row.statement !== "string" || !DERIVED_STATEMENT_RE.test(row.statement)) problems.push({ code: "DERIVED_STATEMENT_PREFIX", path: p, message: "a mirror row starts with ［ヒアリング <question id>］" });
    for (const code of applyActor("hearing", row, opts.actor, true)) problems.push({ code, path: p });
    row.id = nextRowId("hearing", rows);
    if (item.supersedes) {
      const old = rows.find((r) => r.id === item.supersedes);
      if (!old || !isDerivedHearingRow(old) || old.superseded_by !== null) problems.push({ code: "SUPERSEDE_INVALID", path: p, message: item.supersedes });
      else if (opts.actor === "claude" && old.recorded_by === "owner") problems.push({ code: "SUPERSEDE_OWNER_ROW_BY_CLAUDE", path: p, message: item.supersedes });
      else {
        rows = rows.map((r) => (r.id === item.supersedes ? { ...r, superseded_by: row.id } : r));
        // replacing a decision the customer made is itself a customer decision (the owner retypes the case id)
        if (old.status === "confirmed" && old.decided_by === "customer") actions.push({ ref: `hearing:${old.id}`, reasons: ["customer_approval", "supersedes_confirmed"], amount_jpy: null });
      }
    }
    rows.push(row);
    rowIds.push(String(row.id));
    actions.push(...ownerOnlyActions("hearing", row, `hearing:${row.id}`));
  });
  if (problems.length) throw new LedgerError("ACTOR_REFUSED", problems);
  const next = { ...rec, hearing: rows } as CaseRecord;
  precheck(root, rec, next, opts.actor);
  gate(opts, rec.case_id, actions);
  const out = saveCase(root, next, { expectRevision: rec.revision, now: opts.now, actor: opts.actor });
  return { ...out, rowIds };
}

export function workbookPath(rootIn: string, id: string) {
  return join(caseDir(assertRootAllowed(rootIn), id), "case.xlsx");
}

/** Writes the case workbook (default: next to case.json). `out` is checked like a root (no git tree, no ~/sr-runs). */
export function writeCaseWorkbook(rootIn: string, id: string, out?: string): string {
  const root = assertRootAllowed(rootIn);
  const rec = loadCase(root, id);
  let path = workbookPath(root, id);
  if (out) {
    path = join(assertRootAllowed(dirname(resolve(out))), basename(out));
  }
  atomicWrite(path, writeXlsx(caseToSheets(rec, summarizeCase(rec))));
  return path;
}

function readInput(file: string): Buffer {
  const st = statSync(file);
  if (!st.isFile()) throw new LedgerError("INPUT_NOT_A_FILE");
  if (st.size > MAX_INPUT_BYTES) throw new LedgerError("XLSX_FILE_TOO_LARGE");
  return readFileSync(file);
}

/** After a successful save, the workbook is regenerated; a failure there is reported, not thrown (the JSON is saved). */
function regenerate(root: string, id: string): string | null {
  try {
    writeCaseWorkbook(root, id);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message.split("\n")[0] : "unknown error";
  }
}

function importEntry(m: MergeResult, actor: Actor, now?: string) {
  return {
    token: m.token,
    imported_at: now ?? new Date().toISOString(),
    by: actor,
    added: Object.values(m.added).flatMap((ids) => ids ?? []),
    edited: Object.values(m.edited).flatMap((rows) => rows ?? []),
  };
}

export type ImportResult = Omit<MergeResult, "warnings"> & { warnings: Finding[]; unchanged: boolean; workbookError: string | null };

/**
 * The owner-only actions of an import: rows added or edited that hold one, and the accepted edits themselves. An
 * edited row counts when it holds an owner-only part before OR after the edit; a changed amount shows before → after.
 */
export function importOwnerActions(m: Pick<MergeResult, "record" | "added" | "edited">, acceptEdits: boolean, before: CaseRecord | null = null): OwnerAction[] {
  const out: OwnerAction[] = [];
  for (const t of TABLE_NAMES) {
    const added = new Set(m.added[t] ?? []);
    const edited = new Set((m.edited[t] ?? []).map((e) => e.id));
    for (const row of m.record[t] as Row[]) {
      const rid = String(row.id);
      const ref = `${t}:${rid}`;
      if (added.has(rid)) out.push(...ownerOnlyActions(t, row, ref));
      if (!edited.has(rid)) continue;
      const old = ((before?.[t] ?? []) as Row[]).find((r) => String(r.id) === rid);
      const [a] = ownerOnlyActions(t, row, ref);
      const [b] = old ? ownerOnlyActions(t, old, ref) : [];
      if (!a && !b) continue;
      const action: OwnerAction = { ref, reasons: [...new Set([...(a?.reasons ?? []), ...(b?.reasons ?? [])])], amount_jpy: a?.amount_jpy ?? null };
      if (b && b.amount_jpy !== action.amount_jpy) action.before_amount_jpy = b.amount_jpy;
      out.push(action);
    }
  }
  const edited = Object.values(m.edited).flatMap((rows) => (rows ?? []).map((e) => e.id));
  if (acceptEdits && edited.length) out.unshift({ ref: `accept-edits:${edited.join(",")}`, reasons: ["accept_edits"], amount_jpy: null });
  return out;
}

export function importCaseWorkbook(rootIn: string, id: string, file: string, opts: WriteOpts & { acceptEdits?: boolean; dryRun?: boolean }): ImportResult {
  const root = assertRootAllowed(rootIn);
  const rec = loadCase(root, id);
  const merged = mergeWorkbook(rec, readXlsx(readInput(file)), { actor: opts.actor, acceptEdits: opts.acceptEdits });
  const mergeWarnings: Finding[] = merged.warnings.map((w) => ({ code: w.code, path: `${w.sheet}:${w.row}`, message: w.detail }));
  const derivedAdded = (merged.added.hearing ?? []).filter((rid) => merged.record.hearing.some((h) => h.id === rid && isDerivedHearingRow(h)));
  if (derivedAdded.length) throw new LedgerError("DERIVED_ROW_VIA_IMPORT", derivedAdded.map((rid) => ({ code: "DERIVED_ROW_VIA_IMPORT", path: `hearing:${rid}`, message: "rows pointing at notes/hearing.json come from scripts/hearing sync-ledger" })));
  const derivedEdits = (merged.edited.hearing ?? []).filter((e) => rec.hearing.some((h) => h.id === e.id && isDerivedHearingRow(h)));
  if (derivedEdits.length) throw new LedgerError("DERIVED_ROW_EDIT", derivedEdits.map((e) => ({ code: "DERIVED_ROW_EDIT", path: `hearing:${e.id}`, message: "a mirror of notes/hearing.json; edit the hearing (scripts/hearing edit) and sync again" })));
  const unchanged = Object.keys(merged.added).length === 0 && Object.keys(merged.edited).length === 0;
  if (unchanged) return { ...merged, record: rec, warnings: mergeWarnings, unchanged, workbookError: null };
  const withImport = { ...merged.record, imports: [...merged.record.imports, importEntry(merged, opts.actor, opts.now)] };
  if (opts.dryRun) {
    const res = validateCase({ ...withImport, revision: rec.revision + 1 });
    if (!res.ok) throw new LedgerError("CASE_INVALID", res.errors);
    return { ...merged, warnings: [...mergeWarnings, ...writeWarnings(res.warnings)], unchanged, workbookError: null };
  }
  precheck(root, rec, withImport, opts.actor);
  gate(opts, rec.case_id, importOwnerActions(merged, opts.acceptEdits === true, rec));
  const saved = saveCase(root, withImport, { expectRevision: rec.revision, now: opts.now, actor: opts.actor });
  return { ...merged, record: saved.record, warnings: [...mergeWarnings, ...saved.warnings], unchanged, workbookError: regenerate(root, id) };
}

/** A filled-in blank template → a new case (header from 案件, rows from the table sheets). The same file only once. */
export function importNewCase(rootIn: string, file: string, opts: WriteOpts & { fictional?: boolean }) {
  const root = assertRootAllowed(rootIn);
  const buf = readInput(file);
  const source = createHash("sha256").update(buf).digest("hex");
  const sheets = readXlsx(buf);
  const meta = workbookMeta(sheets);
  if (meta.case_id) throw new LedgerError("NOT_A_BLANK_TEMPLATE");
  const repeated = listCaseIds(root).find((cid) => loadCase(root, cid).links.source_sha256 === source);
  if (repeated) throw new LedgerError("IMPORT_NEW_REPEATED", [{ code: "IMPORT_NEW_REPEATED", path: repeated }]);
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
    private_terms: h.private_terms ? String(h.private_terms).split(/[;；]/).map((t) => t.trim()).filter(Boolean) : [],
    sales_prospect_id: (h.sales_prospect_id as string | null) ?? null,
    sales_outreach_id: (h.sales_outreach_id as string | null) ?? null,
    private_csv_ref: (h.private_csv_ref as string | null) ?? null,
    source_sha256: source,
    ...actorOf(opts),
    now: opts.now,
  });
  const id = fresh.case_id;
  // rows: the same merge as from-xlsx, with a meta naming the new case (every row is new: no ids). Nothing is written
  // unless the header and every row are valid.
  const withMeta = sheets.map((s) => (s.name === "_meta" ? { ...s, rows: s.rows.map((r) => (r[0] === "case_id" ? ["case_id", id] : r[0] === "revision" ? ["revision", 0] : r)) } : s));
  const merged = mergeWorkbook(fresh, withMeta, { actor: opts.actor });
  if (merged.record.hearing.some(isDerivedHearingRow)) throw new LedgerError("DERIVED_ROW_VIA_IMPORT");
  const rec = { ...merged.record, imports: [importEntry(merged, opts.actor, opts.now)] };
  precheck(root, null, rec, opts.actor);
  gate(opts, id, importOwnerActions(merged, false));
  const saved = saveCase(root, rec, { expectRevision: 0, now: opts.now, actor: opts.actor });
  ensureDir(join(caseDir(root, id), "files"));
  return { record: saved.record, warnings: saved.warnings, added: merged.added, workbookError: regenerate(root, id) };
}

export function writeTemplate(rootIn: string): string {
  const root = initRoot(rootIn);
  const path = join(root, "templates", "case-ledger-template.xlsx");
  atomicWrite(path, writeXlsx(caseToSheets(null, null)));
  return path;
}

// ---------- CSV export (generated, one-way) ----------

/** RFC 4180 quoting; a text cell starting with = + - @ gets a leading ' so Excel does not run it as a formula. */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && typeof v === "string") s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportCsv(rootIn: string, records: CaseRecord[]): string[] {
  const root = initRoot(rootIn);
  const written: string[] = [];
  for (const t of TABLE_NAMES) {
    const cols = columnsOf(t).map((c) => c.key);
    const lines = [["case_id", ...cols].join(",")];
    for (const r of records) for (const row of r[t] as Row[]) lines.push([r.case_id, ...cols.map((k) => row[k])].map(csvCell).join(","));
    const path = join(root, "exports", `${t}.csv`);
    atomicWrite(path, `﻿${lines.join("\r\n")}\r\n`);
    written.push(path);
  }
  const caseCols = ["case_id", "fictional", "sales_pool", "pseudonym", "trade", "stage", "opened_on", "tax_treatment", "sales_prospect_id", "sales_outreach_id", "private_csv_ref", "revision"];
  const lines = [caseCols.join(",")];
  for (const r of records)
    lines.push(
      [r.case_id, r.fictional, parseCaseId(r.case_id)?.pool ?? false, r.pseudonym, r.trade, r.stage, r.opened_on, r.tax_treatment, r.links.sales_prospect_id, r.links.sales_outreach_id, r.links.private_csv_ref, r.revision]
        .map(csvCell)
        .join(","),
    );
  const path = join(root, "exports", "cases.csv");
  atomicWrite(path, `﻿${lines.join("\r\n")}\r\n`);
  written.push(path);
  return written;
}
