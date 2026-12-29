/**
 * What is next on every case, and whose turn it is: derived from the ledger only (nothing is stored, nothing is written).
 * A rule fires on what the rows say; when the ledger does not say, it says so instead of guessing.
 */
import { currentContracts, isAddition } from "./aggregate";
import type { Finding } from "./check";
import type { CaseRecord } from "./schema";

/** owner = 自分がする, customer = お客様の返事や入金を待つ, production = 制作 (Claude can go on). */
export type Turn = "owner" | "customer" | "production";
export type Todo = { turn: Turn; text: string; since: string | null; days: number | null; due: string | null; late: boolean };

/** After this many days without an answer, the owner asks again. */
export const ASK_AGAIN_DAYS = 7;
export const ENDED_STAGES = ["closed", "lost", "cancelled"] as const;
export const isEnded = (r: Pick<CaseRecord, "stage">) => (ENDED_STAGES as readonly string[]).includes(r.stage);

const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const earliest = (xs: (string | null)[]) => xs.filter((x): x is string => x !== null).sort()[0] ?? null;
const yen = (n: number) => `${n.toLocaleString("en-US")}円`;

export function todosOf(r: CaseRecord, today: string, errors: Finding[] = []): Todo[] {
  if (isEnded(r)) return [];
  const out: Todo[] = [];
  const add = (turn: Turn, text: string, since: string | null = null, due: string | null = null) => {
    const d = since === null ? null : Math.max(0, days(since, today));
    out.push({ turn, text, since, days: d, due, late: due !== null ? due < today : turn === "customer" && d !== null && d >= ASK_AGAIN_DAYS });
  };
  if (errors.length > 0) add("owner", `台帳の記録を直す（${errors.length}件）`);

  const stageOn = r.stage_history[r.stage_history.length - 1].on;
  const docs = (kind: string, ...st: string[]) => r.documents.filter((d) => d.kind === kind && st.includes(d.status));
  const paidOn = (id: string) => r.payments.filter((p) => p.invoice_id === id).reduce((s, p) => s + p.amount_jpy, 0);
  const main = currentContracts(r.documents).filter((d) => !isAddition(d));

  // before the contract
  if (main.length === 0) {
    const contract = docs("contract", "sent", "accepted").filter((d) => !isAddition(d));
    const accepted = docs("quote", "accepted");
    const sent = docs("quote", "sent");
    if (contract.length > 0) add("customer", "契約書のお返事", earliest(contract.map((d) => d.issued_on)));
    else if (accepted.length > 0) add("owner", "契約書を渡す", earliest(accepted.map((d) => d.issued_on)));
    else if (sent.length > 0) add("customer", "見積書のお返事", earliest(sent.map((d) => d.issued_on)));
    else if (r.stage === "lead") add("owner", "会う日を決める", stageOn);
    else if (r.stage === "meeting" || r.stage === "proposal") add("owner", "見積書を渡す", stageOn);
    else add("owner", "契約書の記録が無い。台帳に入れる", stageOn);
  }

  // money: every invoice that is out, and the first one that is missing
  const out_ = docs("invoice", "sent", "accepted");
  for (const d of out_) {
    const rest = (d.amount_jpy_tax_included ?? 0) - paidOn(d.id);
    if (d.amount_jpy_tax_included === null) add("owner", `請求書 ${d.id} の金額を台帳に入れる`, d.issued_on);
    else if (rest > 0) add("customer", `${d.label ?? "請求書"}のご入金 ${yen(rest)}`, d.issued_on, d.due_on);
  }
  if (main.length > 0) {
    const asked = [...out_, ...docs("invoice", "paid")];
    if (r.stage === "contracted" && asked.length === 0) add("owner", "最初の請求書を出す", stageOn);
    for (const c of currentContracts(r.documents).filter(isAddition)) if (!asked.some((d) => isAddition(d) && d.label?.slice(0, 9) === c.label?.slice(0, 9)) && ["delivered", "invoiced", "paid"].includes(r.stage)) add("owner", `${c.label}の請求書を出す`, c.issued_on);
  }

  // materials, open questions and changes
  const mats = r.materials;
  const asked = mats.filter((m) => m.status === "requested");
  if (asked.length > 0) add("customer", `素材 ${asked.length}点：${asked[0].description}${asked.length > 1 ? " など" : ""}`, earliest(asked.map((m) => m.requested_on)));
  const got = mats.filter((m) => m.status === "received");
  if (got.length > 0) add("owner", `届いた素材を確かめる ${got.length}点：${got[0].description}${got.length > 1 ? " など" : ""}`, earliest(got.map((m) => m.received_on)));
  const rights = mats.filter((m) => m.status === "verified" && (m.rights_holder === "unknown" || m.usage_consent === "none" || m.people_in_material === "unknown" || (m.people_in_material === "yes" && m.person_consent === "none")));
  if (rights.length > 0) add("owner", `素材を使ってよいか確かめる ${rights.length}点：${rights[0].description}`, earliest(rights.map((m) => m.verified_on)));
  const open = r.hearing.filter((h) => !h.superseded_by && h.status === "unconfirmed");
  if (open.length > 0) add("customer", `確認中の事 ${open.length}件：${open[0].statement}`, earliest(open.map((h) => h.recorded_on)));
  const ideas = r.hearing.filter((h) => !h.superseded_by && h.status === "producer_proposal");
  if (ideas.length > 0 && main.length > 0) add("owner", `こちらの案を、決めてよいか確かめる ${ideas.length}件：${ideas[0].statement}`, earliest(ideas.map((h) => h.recorded_on)));
  for (const c of r.spec_changes) {
    if (c.status === "proposed") add("owner", `${c.scope === "unknown" ? "契約の中か外かを決める" : c.scope === "out_of_scope" ? "追加として、受けるか決める" : "直しを受けるか決める"}：${c.summary}`, c.requested_on);
    else if (c.status === "approved" && !["paid"].includes(r.stage)) add("production", `直し：${c.summary}`, c.approved_on);
  }

  // the stage itself
  if (main.length > 0) {
    const paidAll = out_.every((d) => d.amount_jpy_tax_included !== null && paidOn(d.id) >= d.amount_jpy_tax_included);
    if (r.stage === "contracted" && paidAll && (out_.length > 0 || docs("invoice", "paid").length > 0)) add("production", "制作を始める", stageOn);
    if (r.stage === "production") {
      // the balance is invoiced before the site goes public (unpaidForDelivery refuses the hand-over without it)
      const owed = main.reduce((s, d) => s + (d.amount_jpy_tax_included ?? 0), 0) - [...out_, ...docs("invoice", "paid")].filter((d) => !isAddition(d)).reduce((s, d) => s + (d.amount_jpy_tax_included ?? 0), 0);
      add("production", `制作と検査を進める${owed > 0 ? `（公開の前に、残り ${yen(owed)}の請求書を出す）` : ""}`, stageOn);
    }
    if (["delivered", "invoiced", "paid"].includes(r.stage) && out.every((t) => t.turn === "production")) add("owner", "お店の様子を伺って、案件を閉じる", stageOn);
  }
  const rank = (t: Todo) => (t.late ? 0 : t.turn === "owner" ? 1 : t.turn === "customer" ? 2 : 3);
  return out.sort((a, b) => rank(a) - rank(b) || (b.days ?? -1) - (a.days ?? -1));
}
