/**
 * Hearing CLI (docs/design/hearing-system.md §7). Offline; reads and writes the PRIVATE store only
 * (default ~/second-root-business, SR_BUSINESS_ROOT or --root; git work trees and ~/sr-runs are refused).
 *
 *   npx tsx scripts/hearing/cli.ts <command> [--root DIR] ...
 *
 *   trades                                   the registered trades
 *   sheet --trade automotive [--phase first_meeting|later_collection]
 *                                            the printable question sheet (Markdown, stdout; no customer data)
 *   start --case ID --trade automotive --on YYYY-MM-DD
 *                                            begin the hearing of an existing ledger case (scripts/case-ledger new)
 *   next --case ID [--phase P] [--limit N]   the next questions, given the answers and the branches
 *   answer --case ID --q QUESTION --value V [--status unconfirmed|producer_proposal|confirmed]
 *          [--source customer_words|owner_note|claude_draft] [--decided-by customer|owner] [--decided-on DATE]
 *          [--note TEXT] [--evidence REF]
 *          V: an option value or label; several with , for multi; free text for text; "-" or 未定 = undecided
 *   edit   --case ID --q QUESTION --value V --reason TEXT [same options]   a new answer that replaces the latest
 *   status --case ID [--history QUESTION] [--json]
 *   generate-spec --case ID                  writes spec.json and spec.md into the case folder
 *   request-message --case ID                writes request-message.md into the case folder and prints it
 *   sync-ledger --case ID                    mirrors the current answers into the case ledger's hearing table
 *
 * Writing commands (start, answer, edit, generate-spec, request-message, sync-ledger) need the actor:
 * --by owner|claude or SR_LEDGER_ACTOR (no default). With claude: no confirmed answer, no replacing a confirmed answer,
 * no draft on the customer's wishes. A guard against honest mistakes, not against a false --by.
 * Exit 0 ok, 1 refused (nothing written), 2 usage.
 */
import { resolveActor, type Actor } from "../../lib/case-ledger/actor";
import { LedgerError, resolveRoot } from "../../lib/case-ledger/store";
import { listTrades, loadBank } from "../../lib/hearing/banks";
import { renderQuestionSheet } from "../../lib/hearing/documents";
import { HearingError, history, nextQuestions, parseValue, progress, questionById, valueText, type AnswerInput } from "../../lib/hearing/engine";
import { ANSWER_SOURCES, PHASE_LABEL, PHASES, type Phase } from "../../lib/hearing/schema";
import { loadHearing, recordAnswer, startHearing, syncLedger, writeRequestMessage, writeSpec } from "../../lib/hearing/store";
import { HEARING_STATUSES, PEOPLE } from "../../lib/case-ledger/schema";

class UsageError extends Error {}
const BOOL_FLAGS = new Set(["json"]);

function parse(argv: string[]) {
  const flags: Record<string, string | true> = {};
  const pos: string[] = [];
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
    } else pos.push(a);
  }
  return { flags, pos };
}

const str = (flags: Record<string, string | true>, k: string): string | undefined => (typeof flags[k] === "string" ? (flags[k] as string) : undefined);
const need = (flags: Record<string, string | true>, k: string): string => {
  const v = str(flags, k);
  if (!v) throw new UsageError(`--${k} is required`);
  return v;
};
const oneOf = <T extends string>(v: string | undefined, allowed: readonly T[], k: string): T | undefined => {
  if (v === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(v)) throw new UsageError(`--${k} must be one of ${allowed.join(" ")}`);
  return v as T;
};
const phaseOf = (v: string | undefined): Phase | undefined => oneOf(v, PHASES, "phase");
const actorOf = (flags: Record<string, string | true>): Actor => {
  try {
    return resolveActor(str(flags, "by"), process.env.SR_LEDGER_ACTOR);
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
};
const now = () => new Date().toISOString();

function answerInput(flags: Record<string, string | true>, trade: string): AnswerInput {
  const bank = loadBank(trade);
  const qid = need(flags, "q");
  const q = questionById(bank, qid);
  if (!q) throw new HearingError("QUESTION_UNKNOWN", [{ code: "QUESTION_UNKNOWN", path: qid }]);
  const raw = str(flags, "value");
  if (raw === undefined) throw new UsageError("--value is required (\"-\" for undecided)");
  return {
    question_id: qid,
    value: parseValue(q, raw),
    status: oneOf(str(flags, "status"), HEARING_STATUSES, "status"),
    source: oneOf(str(flags, "source"), ANSWER_SOURCES, "source"),
    decided_by: oneOf(str(flags, "decided-by"), PEOPLE, "decided-by") ?? null,
    decided_on: str(flags, "decided-on") ?? null,
    note: str(flags, "note") ?? null,
    evidence_ref: str(flags, "evidence") ?? null,
    reason: str(flags, "reason") ?? null,
  };
}

function printQuestions(qs: ReturnType<typeof nextQuestions>) {
  if (!qs.length) {
    console.log("(no open questions)");
    return;
  }
  for (const q of qs) {
    console.log(`[${PHASE_LABEL[q.phase]}] ${q.id}  ${q.prompt}${q.kind === "multi" && !q.prompt.includes("いくつでも") ? "（いくつでも）" : ""}`);
    if (q.help) console.log(`    ※ ${q.help}`);
    if (q.options) console.log(`    ${q.options.map((o) => `${o.value}=${o.label}`).join(" / ")}`);
    else console.log("    (free text)");
    if (q.reserved) console.log("    お客様の言葉で記録（AI は提案しない）");
  }
}

function main(argv: string[]): number {
  const [cmd, ...rest] = argv;
  const { flags } = parse(rest);
  switch (cmd) {
    case "trades":
      for (const t of listTrades()) console.log(`${t}\t${loadBank(t).label}`);
      return 0;
    case "sheet": {
      process.stdout.write(renderQuestionSheet(loadBank(need(flags, "trade")), phaseOf(str(flags, "phase")) ?? "first_meeting"));
      return 0;
    }
    case "start": {
      const actor = actorOf(flags);
      const rec = startHearing(resolveRoot(str(flags, "root")), { case_id: need(flags, "case"), trade: need(flags, "trade"), on: need(flags, "on"), actor, now: now() });
      console.log(`started ${rec.case_id} (${rec.trade}) revision ${rec.revision}`);
      printQuestions(nextQuestions(loadBank(rec.trade), rec, { limit: 3 }));
      return 0;
    }
    case "next": {
      const { record, bank } = loadHearing(resolveRoot(str(flags, "root")), need(flags, "case"));
      const limit = str(flags, "limit") ? Number(str(flags, "limit")) : 5;
      if (!Number.isInteger(limit) || limit < 1) throw new UsageError("--limit must be a positive integer");
      printQuestions(nextQuestions(bank, record, { phase: phaseOf(str(flags, "phase")), limit }));
      return 0;
    }
    case "answer":
    case "edit": {
      const actor = actorOf(flags);
      const root = resolveRoot(str(flags, "root"));
      const id = need(flags, "case");
      const { record } = loadHearing(root, id);
      if (cmd === "edit" && !str(flags, "reason")) throw new UsageError("edit needs --reason");
      const input = answerInput(flags, record.trade);
      const saved = recordAnswer(root, id, input, { actor, mode: cmd, now: now() });
      const a = saved.answers[saved.answers.length - 1];
      console.log(`${cmd === "edit" ? "edited" : "answered"} ${a.question_id} seq ${a.seq} (${a.status}) revision ${saved.revision}`);
      const nextQs = nextQuestions(loadBank(saved.trade), saved, { limit: 3 });
      if (nextQs.length) {
        console.log("next:");
        printQuestions(nextQs);
      }
      return 0;
    }
    case "status": {
      const { record, bank } = loadHearing(resolveRoot(str(flags, "root")), need(flags, "case"));
      const h = str(flags, "history");
      if (h) {
        const q = questionById(bank, h);
        if (!q) throw new HearingError("QUESTION_UNKNOWN", [{ code: "QUESTION_UNKNOWN", path: h }]);
        for (const a of history(record, h))
          console.log(`seq ${a.seq}  ${a.recorded_at}  by ${a.recorded_by}  ${a.status}  ${valueText(q, a.value)}${a.replaces ? `  (replaces ${a.replaces}: ${a.reason})` : ""}`);
        return 0;
      }
      const p = progress(bank, record);
      if (flags.json) {
        console.log(JSON.stringify({ case_id: record.case_id, revision: record.revision, ...p }, null, 2));
        return 0;
      }
      console.log(`${record.case_id} ${bank.label} revision ${record.revision}, ${record.answers.length} answers (${p.edits} edits)`);
      for (const ph of p.phases)
        console.log(`  ${PHASE_LABEL[ph.phase]}: ${ph.answered}/${ph.visible} answered — 確定 ${ph.confirmed}・提案 ${ph.producer_proposal}・未確認 ${ph.unconfirmed}（うち未定 ${ph.pending_null}）・未回答 ${ph.unanswered}`);
      if (p.inactive.length) console.log(`  inactive (hidden by a branch): ${p.inactive.join(", ")}`);
      return 0;
    }
    case "generate-spec": {
      const actor = actorOf(flags);
      const { spec, paths } = writeSpec(resolveRoot(str(flags, "root")), need(flags, "case"), { actor, now: now() });
      console.log(`wrote ${paths.join(" ")}`);
      console.log(`labels: 確定 ${spec.counts.確定} 提案 ${spec.counts.提案} 未確認 ${spec.counts.未確認}; pages ${spec.pages.length}`);
      return 0;
    }
    case "request-message": {
      const actor = actorOf(flags);
      const { message, path } = writeRequestMessage(resolveRoot(str(flags, "root")), need(flags, "case"), { actor, now: now() });
      process.stdout.write(message);
      console.error(`wrote ${path}`);
      return 0;
    }
    case "sync-ledger": {
      const actor = actorOf(flags);
      const r = syncLedger(resolveRoot(str(flags, "root")), need(flags, "case"), { actor, now: now() });
      console.log(`ledger rows added: ${r.added.join(" ") || "(none)"}`);
      if (r.skipped.length) console.log(`skipped (confirmed answers; the owner syncs them): ${r.skipped.join(" ")}`);
      return 0;
    }
    default:
      throw new UsageError(`unknown command ${cmd ?? "(none)"}`);
  }
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  if (e instanceof UsageError) {
    console.error(`usage: ${e.message}`);
    process.exitCode = 2;
  } else if (e instanceof HearingError || e instanceof LedgerError) {
    console.error(`refused: ${e.message}`);
    process.exitCode = 1;
  } else throw e;
}
