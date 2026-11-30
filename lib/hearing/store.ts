/**
 * The hearing record in the PRIVATE store, next to the case ledger's record (docs/design/hearing-system.md §3.3):
 *
 *   <root>/cases/<case_id>/case.json               the case ledger (must exist: the hearing hangs off its case id)
 *   <root>/cases/<case_id>/notes/hearing.json      0600  answers (append-only, with history)
 *   <root>/cases/<case_id>/spec.json / spec.md     0600  generated production spec (generate-spec)
 *   <root>/cases/<case_id>/request-message.md      0600  generated material-request message (request-message)
 *
 * Guards, reused rather than copied: the root check (assertRootAllowed: no $HOME, no git work tree, no ~/sr-runs),
 * the neutral private-store helpers (0700 / 0600, atomic write, lock; they refuse case.json), the actor and the owner
 * gate of the case ledger (every owner write passes `ownerGate`; customer decisions need the case id retyped), and the
 * ledger's own gated API for the ledger mirror (appendHearingRows). This module never writes case.json.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { OwnerConfirmationError, type OwnerAction } from "../case-ledger/actor";
import { DERIVED_HEARING_REF, parseCaseId, type CaseRecord } from "../case-ledger/schema";
import { appendHearingRows, assertRootAllowed, loadCase, type ActorOpts, type HearingRowInput } from "../case-ledger/store";
import { atomicWritePrivate, ensurePrivateDir, withPrivateLock } from "../private-store/fs";
import { loadBank } from "./banks";
import { buildRequestMessage, requestMessageProblems } from "./documents";
import { appendAnswer, checkRecord, HearingError, latestAnswers, questionStates, valueText, type AnswerInput } from "./engine";
import { HEARING_SCHEMA, type Bank, type HearingRecord } from "./schema";
import { generateSpec, renderSpecMarkdown, type Spec } from "./spec";

export const HEARING_REL = DERIVED_HEARING_REF;

function caseFolder(root: string, id: string): string {
  const parsed = parseCaseId(id);
  if (!parsed) throw new HearingError("CASE_ID_INVALID");
  if (parsed.pool) throw new HearingError("POOL_HAS_NO_HEARING");
  return join(root, "cases", id);
}
export const hearingPath = (root: string, id: string) => join(caseFolder(root, id), HEARING_REL);

const canonical = (r: unknown) => JSON.stringify(r, null, 2) + "\n";
export type HearingWriteOpts = ActorOpts & { now: string };

/** The ledger's rule (store.ts gate): an owner write needs the owner's gate; a missing gate is refused. */
function passGate(opts: ActorOpts, caseId: string, actions: OwnerAction[]) {
  if (opts.actor !== "owner") return;
  if (typeof opts.ownerGate !== "function") throw new OwnerConfirmationError("OWNER_GATE_REQUIRED", "a write by the owner needs the owner's gate");
  opts.ownerGate(caseId, actions);
}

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

/** check → owner gate → lock → revision → atomic write. The owner is never asked to confirm a write that fails. */
function saveHearing(root: string, next: HearingRecord, bank: Bank, opts: HearingWriteOpts & { expectRevision: number; actions: OwnerAction[] }): HearingRecord {
  const p = hearingPath(root, next.case_id);
  const candidate = { ...next, revision: opts.expectRevision + 1, updated_at: opts.now };
  const { record, errors } = checkRecord(candidate, bank);
  if (!record) throw new HearingError("HEARING_INVALID", errors);
  passGate(opts, next.case_id, opts.actions);
  ensurePrivateDir(dirname(p));
  return withPrivateLock(p, () => {
    const current = existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as HearingRecord) : null;
    if ((current?.revision ?? 0) !== opts.expectRevision) throw new HearingError("REVISION_CONFLICT");
    atomicWritePrivate(p, canonical(record));
    return record;
  });
}

/** The ledger case must exist (the hearing hangs off its case id), not be a sales pool, and match the trade. */
function ledgerCaseFor(root: string, id: string, bank: Bank): CaseRecord {
  caseFolder(root, id);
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

export function startHearing(rootIn: string, input: { case_id: string; trade: string; on: string } & HearingWriteOpts): HearingRecord {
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
  return saveHearing(root, record, bank, { ...input, expectRevision: 0, actions: [] });
}

/**
 * The owner-only part of an answer: a confirmed answer the customer decided, or an edit that replaces a confirmed
 * answer (customer_approval → the owner retypes the case id). Ordinary answers: none.
 */
export function answerOwnerActions(record: HearingRecord, input: AnswerInput, mode: "answer" | "edit"): OwnerAction[] {
  const latest = latestAnswers(record).get(input.question_id);
  const reasons: string[] = [];
  if (input.status === "confirmed" && input.decided_by === "customer") reasons.push("customer_approval");
  if (mode === "edit" && latest?.status === "confirmed") reasons.push("replaces_confirmed");
  return reasons.length ? [{ ref: `hearing:${input.question_id}`, reasons: reasons.includes("customer_approval") ? reasons : ["customer_approval", ...reasons], amount_jpy: null }] : [];
}

/** answer / edit: one answer, saved at once (a partial hearing is always saved; resume with next). */
export function recordAnswer(rootIn: string, id: string, input: AnswerInput, opts: HearingWriteOpts & { mode: "answer" | "edit" }): HearingRecord {
  const root = assertRootAllowed(rootIn);
  const { record, bank } = loadHearing(root, id);
  ledgerCaseFor(root, id, bank);
  const next = appendAnswer(bank, record, input, opts.actor, opts.mode, opts.now);
  return saveHearing(root, next, bank, { ...opts, expectRevision: record.revision, actions: answerOwnerActions(record, input, opts.mode) });
}

export function buildSpec(rootIn: string, id: string, opts: { actor: string; now: string }): { spec: Spec; message: string; markdown: string } {
  const root = assertRootAllowed(rootIn);
  const { record, bank } = loadHearing(root, id);
  ledgerCaseFor(root, id, bank);
  const spec = generateSpec(bank, record, { now: opts.now, by: opts.actor });
  const message = buildRequestMessage(spec);
  const problems = requestMessageProblems(message);
  if (problems.length) throw new HearingError("REQUEST_MESSAGE_FORBIDDEN_WORDING", problems.map((code) => ({ code, path: "request-message" })));
  return { spec, message, markdown: renderSpecMarkdown(spec, message) };
}

/** Generates under the hearing record's lock (no answer lands between reading and writing), after the case checks. */
function writeGenerated<T>(rootIn: string, id: string, opts: HearingWriteOpts, write: (root: string, built: ReturnType<typeof buildSpec>) => T): T {
  const root = assertRootAllowed(rootIn);
  const { bank } = loadHearing(root, id);
  ledgerCaseFor(root, id, bank);
  passGate(opts, id, []);
  return withPrivateLock(hearingPath(root, id), () => write(root, buildSpec(root, id, opts)));
}

/** generate-spec: spec.json + spec.md in the case folder (0600). */
export function writeSpec(rootIn: string, id: string, opts: HearingWriteOpts): { spec: Spec; paths: string[] } {
  return writeGenerated(rootIn, id, opts, (root, { spec, markdown }) => {
    const dir = caseFolder(root, id);
    const paths = [join(dir, "spec.json"), join(dir, "spec.md")];
    atomicWritePrivate(paths[0], canonical(spec));
    atomicWritePrivate(paths[1], markdown);
    return { spec, paths };
  });
}

/** request-message: request-message.md in the case folder (0600); also returned for printing. */
export function writeRequestMessage(rootIn: string, id: string, opts: HearingWriteOpts): { message: string; path: string } {
  return writeGenerated(rootIn, id, opts, (root, { message }) => {
    const path = join(caseFolder(root, id), "request-message.md");
    atomicWritePrivate(path, message);
    return { message, path };
  });
}

export type SyncResult = { added: string[]; skipped: { question_id: string; reason: "confirmed_needs_owner" | "owner_row_needs_owner" }[] };

/**
 * Mirrors the hearing into the case ledger's hearing table through the ledger's gated API (appendHearingRows):
 * one DERIVED row per answer revision (evidence_ref notes/hearing.json); an edited answer's row supersedes the old one;
 * a question hidden by a branch gets a closing row that supersedes its mirror. Claude skips (and reports) what is the
 * owner's: confirmed answers, and rows the owner recorded (Claude never supersedes them).
 */
export function syncLedger(rootIn: string, id: string, opts: HearingWriteOpts): SyncResult {
  const root = assertRootAllowed(rootIn);
  const { record, bank } = loadHearing(root, id);
  const ledger = ledgerCaseFor(root, id, bank);
  const ledgerRow = new Map(ledger.hearing.map((r) => [r.id, r]));
  // the newest ledger row standing for each question: mirror / reopened (the answer) or closed (hidden by a branch)
  const current = new Map<string, { row: string; seq: number; kind: "mirror" | "closed" | "reopened" }>();
  for (const s of record.ledger_sync) {
    const a = record.answers.find((x) => x.seq === s.seq)!;
    current.set(a.question_id, { row: s.ledger_row, seq: s.seq, kind: s.kind });
  }
  const today = opts.now.slice(0, 10);
  const items: HearingRowInput[] = [];
  const plan: { seq: number; kind: "mirror" | "closed" | "reopened"; index: number | null; row?: string }[] = [];
  const skipped: SyncResult["skipped"] = [];
  const pendingStatements = new Set<string>();
  for (const s of questionStates(bank, record)) {
    const a = s.answer;
    if (!a) continue;
    const prev = current.get(s.question.id);
    const prevRow = prev ? ledgerRow.get(prev.row) : undefined;
    const prevOpen = prevRow && prevRow.superseded_by === null ? prevRow : undefined;
    const ownerRowBlocks = opts.actor === "claude" && prevOpen?.recorded_by === "owner";
    // reopening: the question came back after a closing row, or (hidden and shown again between two syncs) its
    // current mirror still carries a status other than unconfirmed
    const reopening =
      s.visible && prev?.seq === a.seq && (prev.kind === "closed" || (s.revived && prev.kind === "mirror" && prevOpen !== undefined && prevOpen.status !== "unconfirmed"));
    const needsMirror = s.visible && (!prev || prev.seq !== a.seq || reopening);
    if (needsMirror) {
      // a revived answer (its question came back) is mirrored as unconfirmed until it is answered again
      const status = reopening ? "unconfirmed" : a.status;
      if (opts.actor === "claude" && status === "confirmed") {
        skipped.push({ question_id: s.question.id, reason: "confirmed_needs_owner" });
        continue;
      }
      if (ownerRowBlocks) {
        skipped.push({ question_id: s.question.id, reason: "owner_row_needs_owner" });
        continue;
      }
      const suffix = reopening ? "（分岐で戻った回答。再確認が要る）" : "";
      const statement = `［ヒアリング ${s.question.id}］${s.question.prompt} → ${valueText(s.question, a.value)}${a.note ? ` ／メモ: ${a.note}` : ""}`.slice(0, 1000 - suffix.length) + suffix;
      const kind = reopening ? "reopened" : "mirror";
      const same = ledger.hearing.find((r) => r.statement === statement && r.evidence_ref === HEARING_REL && r.superseded_by === null && r.status === status && !record.ledger_sync.some((x) => x.ledger_row === r.id));
      if (same) {
        plan.push({ seq: a.seq, kind, index: null, row: same.id });
        continue;
      }
      if (pendingStatements.has(statement)) continue;
      pendingStatements.add(statement);
      plan.push({ seq: a.seq, kind, index: items.length });
      items.push({
        values: {
          recorded_on: today,
          topic: s.question.topic,
          statement,
          status,
          source: a.source,
          decided_by: reopening ? null : a.decided_by,
          decided_on: reopening ? null : a.decided_on,
          evidence_ref: HEARING_REL,
          superseded_by: null,
        },
        supersedes: prevOpen?.id ?? null,
      });
    } else if (s.inactive && prev && prev.kind !== "closed" && prevOpen) {
      if (ownerRowBlocks) {
        skipped.push({ question_id: s.question.id, reason: "owner_row_needs_owner" });
        continue;
      }
      plan.push({ seq: prev.seq, kind: "closed", index: items.length });
      items.push({
        values: {
          recorded_on: today,
          topic: "other",
          statement: `［ヒアリング ${s.question.id}］分岐で対象外になった（回答は notes/hearing.json に残す）`,
          status: "unconfirmed",
          source: opts.actor === "claude" ? "claude_draft" : "owner_note",
          decided_by: null,
          decided_on: null,
          evidence_ref: HEARING_REL,
          superseded_by: null,
        },
        supersedes: prevOpen.id,
      });
    }
  }
  if (!plan.length) return { added: [], skipped };
  let rowIds: string[] = [];
  if (items.length) rowIds = appendHearingRows(root, id, items, { ...opts, expectRevision: ledger.revision }).rowIds;
  const newSync = plan.map((p) => ({ seq: p.seq, kind: p.kind, ledger_row: p.index === null ? p.row! : rowIds[p.index] }));
  saveHearing(root, { ...record, ledger_sync: [...record.ledger_sync, ...newSync] }, bank, { ...opts, expectRevision: record.revision, actions: [] });
  return { added: rowIds, skipped };
}
