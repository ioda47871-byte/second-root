/**
 * The hearing record in the PRIVATE store, next to the case ledger's record (docs/design/hearing-system.md §3.3):
 *
 *   <root>/cases/<case_id>/case.json               the case ledger (must exist: the hearing is linked to its case id)
 *   <root>/cases/<case_id>/notes/hearing.json      0600  answers (append-only, with history)
 *   <root>/cases/<case_id>/spec.json / spec.md     0600  generated production spec (generate-spec)
 *   <root>/cases/<case_id>/request-message.md      0600  generated material-request message (request-message)
 *
 * The ledger's store guards are reused, not copied: assertRootAllowed (no $HOME, no git work tree, no ~/sr-runs),
 * 0700 directories / 0600 files, atomic write under a lock, a revision check, and the actor (--by / SR_LEDGER_ACTOR).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Actor } from "../case-ledger/actor";
import { applyActor } from "../case-ledger/actor";
import { parseCaseId, type CaseRecord, type HearingItem, type Row } from "../case-ledger/schema";
import { assertRootAllowed, atomicWrite, caseDir, loadCase, saveCase, withLock } from "../case-ledger/store";
import { nextRowId } from "../case-ledger/workbook";
import { loadBank } from "./banks";
import { appendAnswer, checkRecord, HearingError, questionStates, valueText, type AnswerInput } from "./engine";
import { buildRequestMessage, requestMessageProblems } from "./documents";
import { HEARING_SCHEMA, type Bank, type HearingRecord } from "./schema";
import { generateSpec, renderSpecMarkdown, type Spec } from "./spec";

export const HEARING_REL = "notes/hearing.json";
export const hearingPath = (root: string, id: string) => join(caseDir(root, id), HEARING_REL);

function ensureDir(p: string) {
  if (existsSync(p)) return;
  mkdirSync(p, { recursive: true, mode: 0o700 });
  chmodSync(p, 0o700);
}

const canonical = (r: unknown) => JSON.stringify(r, null, 2) + "\n";

export function loadHearing(rootIn: string, id: string): { record: HearingRecord; bank: Bank } {
  const root = assertRootAllowed(rootIn);
  const p = hearingPath(root, id);
  if (!existsSync(p)) throw new HearingError("HEARING_NOT_FOUND", [{ code: "HEARING_NOT_FOUND", path: id, message: "run start first" }]);
  const raw = JSON.parse(readFileSync(p, "utf8")) as { trade?: string };
  const bank = loadBank(String(raw.trade));
  const { record, errors } = checkRecord(raw, bank);
  if (!record) throw new HearingError("HEARING_FILE_INVALID", errors);
  return { record, bank };
}

function saveHearing(root: string, next: HearingRecord, bank: Bank, opts: { expectRevision: number; now: string }): HearingRecord {
  const p = hearingPath(root, next.case_id);
  ensureDir(dirname(p));
  return withLock(p, () => {
    const current = existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as HearingRecord) : null;
    if ((current?.revision ?? 0) !== opts.expectRevision) throw new HearingError("REVISION_CONFLICT");
    const candidate = { ...next, revision: (current?.revision ?? 0) + 1, updated_at: opts.now };
    const { record, errors } = checkRecord(candidate, bank);
    if (!record) throw new HearingError("HEARING_INVALID", errors);
    atomicWrite(p, canonical(record));
    return record;
  });
}

/** The ledger case must exist (the hearing hangs off its case id), not be a sales pool, and match the trade. */
function ledgerCaseFor(root: string, id: string, bank: Bank): CaseRecord {
  const parsed = parseCaseId(id);
  if (!parsed) throw new HearingError("CASE_ID_INVALID");
  if (parsed.pool) throw new HearingError("POOL_HAS_NO_HEARING");
  let ledger: CaseRecord;
  try {
    ledger = loadCase(root, id);
  } catch (e) {
    const code = (e as { code?: string }).code ?? "CASE_NOT_FOUND";
    throw new HearingError(code, [{ code, path: id, message: "create the case first: npx tsx scripts/case-ledger/cli.ts new ..." }]);
  }
  if (bank.ledger_trade && ledger.trade !== bank.ledger_trade)
    throw new HearingError("TRADE_MISMATCH", [{ code: "TRADE_MISMATCH", path: id, message: `the case's trade is ${ledger.trade}; the ${bank.trade} bank needs ${bank.ledger_trade}` }]);
  return ledger;
}

export function startHearing(rootIn: string, input: { case_id: string; trade: string; on: string; actor: Actor; now: string }): HearingRecord {
  const root = assertRootAllowed(rootIn);
  const bank = loadBank(input.trade);
  const ledger = ledgerCaseFor(root, input.case_id, bank);
  if (existsSync(hearingPath(root, input.case_id))) throw new HearingError("HEARING_EXISTS", [{ code: "HEARING_EXISTS", path: input.case_id, message: "resume with next / status" }]);
  const record: HearingRecord = {
    schema: HEARING_SCHEMA,
    case_id: input.case_id,
    fictional: ledger.fictional,
    trade: bank.trade,
    bank_versions: bank.versions,
    started_on: input.on,
    started_by: input.actor,
    answers: [],
    ledger_sync: [],
    revision: 0,
    updated_at: input.now,
  };
  return saveHearing(root, record, bank, { expectRevision: 0, now: input.now });
}

/** answer / edit: one answer, saved at once (a partial hearing is always saved; resume with next). */
export function recordAnswer(rootIn: string, id: string, input: AnswerInput, opts: { actor: Actor; mode: "answer" | "edit"; now: string }): HearingRecord {
  const root = assertRootAllowed(rootIn);
  const { record, bank } = loadHearing(root, id);
  ledgerCaseFor(root, id, bank);
  const next = appendAnswer(bank, record, input, opts.actor, opts.mode, opts.now);
  return saveHearing(root, next, bank, { expectRevision: record.revision, now: opts.now });
}

export function buildSpec(rootIn: string, id: string, opts: { actor: Actor; now: string }): { spec: Spec; message: string; markdown: string } {
  const { record, bank } = loadHearing(assertRootAllowed(rootIn), id);
  const spec = generateSpec(bank, record, { now: opts.now, by: opts.actor });
  const message = buildRequestMessage(spec);
  const problems = requestMessageProblems(message);
  if (problems.length) throw new HearingError("REQUEST_MESSAGE_FORBIDDEN_WORDING", problems.map((code) => ({ code, path: "request-message" })));
  return { spec, message, markdown: renderSpecMarkdown(spec, message) };
}

/** generate-spec: spec.json + spec.md in the case folder (0600). */
export function writeSpec(rootIn: string, id: string, opts: { actor: Actor; now: string }): { spec: Spec; paths: string[] } {
  const root = assertRootAllowed(rootIn);
  const { spec, markdown } = buildSpec(root, id, opts);
  const dir = caseDir(root, id);
  const paths = [join(dir, "spec.json"), join(dir, "spec.md")];
  atomicWrite(paths[0], canonical(spec));
  atomicWrite(paths[1], markdown);
  return { spec, paths };
}

/** request-message: request-message.md in the case folder (0600); also returned for printing. */
export function writeRequestMessage(rootIn: string, id: string, opts: { actor: Actor; now: string }): { message: string; path: string } {
  const root = assertRootAllowed(rootIn);
  const { message } = buildSpec(root, id, opts);
  const path = join(caseDir(root, id), "request-message.md");
  atomicWrite(path, message);
  return { message, path };
}

/**
 * Mirrors the current answers into the case ledger's hearing table, one row per answer revision, so the ledger's
 * counts (confirmed / proposal / unconfirmed) stay the single place for numbers. The ledger row points back to
 * notes/hearing.json; an edited answer's new row supersedes the old one. With actor=claude, confirmed answers are
 * skipped (the ledger refuses them: CONFIRMED_BY_CLAUDE_ACTOR) and reported for the owner to sync.
 */
export function syncLedger(rootIn: string, id: string, opts: { actor: Actor; now: string }): { added: string[]; skipped: string[] } {
  const root = assertRootAllowed(rootIn);
  const { record, bank } = loadHearing(root, id);
  const ledger = ledgerCaseFor(root, id, bank);
  const synced = new Map(record.ledger_sync.map((s) => [s.seq, s.ledger_row]));
  const lastRowOfQuestion = new Map<string, string>();
  for (const a of record.answers) if (synced.has(a.seq)) lastRowOfQuestion.set(a.question_id, synced.get(a.seq)!);
  let rows = [...ledger.hearing] as HearingItem[];
  const newSync: { seq: number; ledger_row: string }[] = [];
  const added: string[] = [];
  const skipped: string[] = [];
  const today = opts.now.slice(0, 10);
  for (const s of questionStates(bank, record)) {
    const a = s.answer;
    if (!s.visible || !a || synced.has(a.seq)) continue;
    if (opts.actor === "claude" && a.status === "confirmed") {
      skipped.push(s.question.id);
      continue;
    }
    const statement = `［ヒアリング ${s.question.id}］${s.question.prompt} → ${valueText(s.question, a.value)}${a.note ? ` ／メモ: ${a.note}` : ""}`.slice(0, 1000);
    const existing = rows.find((r) => r.statement === statement && r.evidence_ref === HEARING_REL && r.superseded_by === null && r.status === a.status);
    let rowId: string;
    if (existing) rowId = existing.id;
    else {
      const row = {
        id: nextRowId("hearing", rows as unknown as Row[]),
        recorded_on: today,
        topic: s.question.topic,
        statement,
        status: a.status,
        source: a.source,
        decided_by: a.decided_by,
        decided_on: a.decided_on,
        evidence_ref: HEARING_REL,
        recorded_by: null,
        superseded_by: null,
      } as unknown as Row;
      const problems = applyActor("hearing", row, opts.actor, true);
      if (problems.length) throw new HearingError("ACTOR_REFUSED", problems.map((code) => ({ code, path: s.question.id })));
      rowId = String(row.id);
      const prev = lastRowOfQuestion.get(s.question.id);
      rows = rows.map((r) => (prev && r.id === prev && r.superseded_by === null ? { ...r, superseded_by: rowId } : r));
      rows.push(row as unknown as HearingItem);
      added.push(rowId);
    }
    newSync.push({ seq: a.seq, ledger_row: rowId });
  }
  if (!newSync.length) return { added, skipped };
  if (added.length) saveCase(root, { ...ledger, hearing: rows }, { expectRevision: ledger.revision, now: opts.now, actor: opts.actor });
  saveHearing(root, { ...record, ledger_sync: [...record.ledger_sync, ...newSync] }, bank, { expectRevision: record.revision, now: opts.now });
  return { added, skipped };
}
