/**
 * FICTIONAL hearing records for the admin screen prototype (docs/design/hearing-admin-ui.md §6). CASEF only, built in
 * memory with the engine (appendAnswer): nothing is read from or written to a store. Every free-text answer is
 * invented and says so (架空).
 *
 *   CASEF-202612-001  the full fictional automotive hearing (fictional-auto.ts) + an edit with a reason, a branch
 *                     switched off and on again (a revived answer) and some later-collection answers
 *   CASEF-202612-002  part of the first meeting (stopped half way: partial save), one answer hidden by a branch
 *   CASEF-202612-003  just started (nothing answered)
 */
import type { Actor } from "@/lib/case-ledger/actor";
import { loadBank } from "@/lib/hearing/banks";
import { appendAnswer, type AnswerInput } from "@/lib/hearing/engine";
import { HEARING_SCHEMA, type Bank, type HearingRecord } from "@/lib/hearing/schema";
import { FICTIONAL_AUTO_ANSWERS } from "./fictional-auto";

type Step = { by: Actor; input: AnswerInput; mode?: "answer" | "edit"; at: string };

const customer = (decided_on: string) => ({ status: "confirmed" as const, decided_by: "customer" as const, decided_on });

function build(bank: Bank, case_id: string, started_on: string, steps: Step[]): HearingRecord {
  let r: HearingRecord = {
    schema: HEARING_SCHEMA,
    case_id,
    fictional: true,
    trade: bank.trade,
    bank_versions: bank.versions,
    started_on,
    started_by: "owner",
    answers: [],
    ledger_sync: [],
    revision: 1,
    updated_at: `${started_on}T09:00:00Z`,
  };
  for (const s of steps) {
    r = appendAnswer(bank, r, s.input, s.by, s.mode ?? "answer", s.at);
    r = { ...r, revision: r.revision + 1, updated_at: s.at };
  }
  return r;
}

export function fictionalAdminCases(bank: Bank = loadBank("automotive")): { bank: Bank; record: HearingRecord }[] {
  const at = (day: string, i: number) => `2026-12-${day}T${String(10 + Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:00Z`;
  const first: Step[] = FICTIONAL_AUTO_ANSWERS.map((a, i) => ({ ...a, at: at("03", i) }));
  const case1: Step[] = [
    ...first,
    // an edit with its reason (a confirmed answer: the owner's, with the case id retyped in the real flow)
    { by: "owner", mode: "edit", at: at("05", 0), input: { question_id: "automotive.photo_estimate", value: "both", ...customer("2026-12-05"), reason: "フォームでも受けたいと言われた（架空）" } },
    // a branch switched off and on again: common.keep_from_site comes back as a revived answer (re-check needed)
    { by: "owner", mode: "edit", at: at("05", 1), input: { question_id: "common.existing_site", value: "none", ...customer("2026-12-05"), reason: "今のサイトは閉じていたと聞き違えた（架空）" } },
    { by: "owner", mode: "edit", at: at("05", 2), input: { question_id: "common.existing_site", value: "has", ...customer("2026-12-05"), reason: "やはりサイトはあると確かめた（架空）" } },
    // later collection: Claude writes the customer's words down as unconfirmed; one undecided
    { by: "claude", at: at("08", 0), input: { question_id: "automotive.warranty", value: "施工後の点検の案内がある（架空の店の説明・架空）" } },
    { by: "owner", at: at("08", 1), input: { question_id: "automotive.payment", value: ["cash", "card"], ...customer("2026-12-08") } },
    { by: "owner", at: at("08", 2), input: { question_id: "automotive.pickup", value: null } },
  ];
  const case2: Step[] = [
    ...FICTIONAL_AUTO_ANSWERS.slice(0, 6).map((a, i) => ({ ...a, at: at("04", i) })),
    // the LINE branch hides common.line_use once the account answer changes (kept as an inactive answer)
    { by: "owner", at: at("04", 10), input: { question_id: "common.line_use", value: ["booking_confirm"], status: "producer_proposal", source: "owner_note" } },
    { by: "owner", mode: "edit", at: at("04", 11), input: { question_id: "common.line_account", value: "none", ...customer("2026-12-04"), reason: "LINE は使わないことになった（架空）" } },
  ];
  return [
    { bank, record: build(bank, "CASEF-202612-001", "2026-12-03", case1) },
    { bank, record: build(bank, "CASEF-202612-002", "2026-12-04", case2) },
    { bank, record: build(bank, "CASEF-202612-003", "2026-12-06", []) },
  ];
}
