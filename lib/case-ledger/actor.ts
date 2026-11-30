/**
 * Who is writing (docs/design/case-ledger-spec.md §4.4). Every write names its actor — `--by owner|claude` on the CLI
 * or SR_LEDGER_ACTOR in the process environment — and the store sets the recorder columns (recorded_by / entered_by /
 * confirmed_by) from it: they are never typed. With actor=claude, the decisions that belong to people are refused
 * outright (a confirmed hearing item, an approval, an amount, a payment, a material verification).
 *
 * These are guards against HONEST MISTAKES (an AI session that fills in what it should leave to the owner). They are
 * not enforcement against a dishonest actor: anyone who runs the CLI can say `--by owner`.
 *
 * Two more layers (spec §4.5), neither of them authentication: in a Claude Code session (CLAUDECODE /
 * CLAUDE_CODE_ENTRYPOINT set) the actor is forced to claude and an owner claim is refused; and owner-only actions
 * (amounts, payments, contracts, customer approvals, --accept-edits, terms, closing stages) need the owner to retype
 * the case id and the amounts on a real terminal (makeOwnerGate).
 */
import type { Row, TableName } from "./schema";

export type Actor = "owner" | "claude";
export const ACTORS = ["owner", "claude"] as const;
export const RECORDER_FIELDS = ["recorded_by", "entered_by", "confirmed_by"] as const;

export function parseActor(v: unknown): Actor | null {
  return v === "owner" || v === "claude" ? v : null;
}

/**
 * A Claude Code session (spec §4.4): Claude Code sets CLAUDECODE=1 (and CLAUDE_CODE_ENTRYPOINT) in the environment
 * of the commands its Bash tool runs. A HINT, not authentication: a process can unset them. It only makes the
 * honest default safe (the actor is claude without anyone typing --by); the owner-only gate (`makeOwnerGate`) does
 * not rely on it.
 */
export function isClaudeSession(env: Record<string, string | undefined>): boolean {
  return Boolean(env.CLAUDECODE) || Boolean(env.CLAUDE_CODE_ENTRYPOINT);
}

/**
 * `--by` wins only when it agrees with SR_LEDGER_ACTOR; no default (ACTOR_REQUIRED / ACTOR_CONFLICT).
 * In a Claude Code session (`claudeSession`) the actor is claude: `--by` is not needed, and a claim to be the owner
 * (`--by owner` or SR_LEDGER_ACTOR=owner) is refused (OWNER_CLAIM_FROM_CLAUDE_SESSION).
 */
export function resolveActor(flag: string | undefined, env: string | undefined, opts: { claudeSession?: boolean } = {}): Actor {
  const f = flag === undefined ? null : parseActor(flag);
  const e = env === undefined || env === "" ? null : parseActor(env);
  if (flag !== undefined && f === null) throw new Error("ACTOR_INVALID");
  if (env !== undefined && env !== "" && e === null) throw new Error("ACTOR_INVALID");
  if (opts.claudeSession) {
    if (f === "owner" || e === "owner") throw new Error("OWNER_CLAIM_FROM_CLAUDE_SESSION");
    return "claude";
  }
  if (f && e && f !== e) throw new Error("ACTOR_CONFLICT");
  const a = f ?? e;
  if (!a) throw new Error("ACTOR_REQUIRED");
  return a;
}

// ---------- owner-only actions: an interactive confirmation on a real terminal (spec §4.5) ----------

/**
 * One owner-only thing a write would do. `amount_jpy` set → the owner retypes that amount. `before_amount_jpy`: an
 * accepted edit changes an amount (shown as before → after; the owner retypes the new one).
 */
export type OwnerAction = { ref: string; reasons: string[]; amount_jpy: number | null; before_amount_jpy?: number | null };
/**
 * Called by the store before EVERY write by actor=owner (spec §4.5); throws to refuse. `actions` empty → an ordinary
 * write (the CLI's gate still needs a terminal, but asks nothing).
 */
export type OwnerGate = (caseId: string, actions: OwnerAction[]) => void;

export type OwnerConfirmationCode = "OWNER_CONFIRMATION_NEEDS_TTY" | "OWNER_CONFIRMATION_MISMATCH" | "OWNER_CONFIRMATION_ABORTED" | "OWNER_GATE_REQUIRED";
export class OwnerConfirmationError extends Error {
  constructor(
    public code: OwnerConfirmationCode,
    detail = "",
  ) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

/** Document states that record a customer's decision (a quote accepted, a contract signed, an invoice paid). */
export const CUSTOMER_APPROVAL_DOC_STATUSES = ["accepted", "signed", "paid"] as const;
/** A contract may be drafted by Claude; any later state (sent, signed, rejected, void...) is the owner's to record. */
export const CONTRACT_DRAFT_STATUSES = ["not_started", "drafted"] as const;
export function isCustomerApprovalDoc(row: Row): boolean {
  return (CUSTOMER_APPROVAL_DOC_STATUSES as readonly unknown[]).includes(row.status) || (row.kind === "contract" && !(CONTRACT_DRAFT_STATUSES as readonly unknown[]).includes(row.status));
}

const num = (v: unknown) => (typeof v === "number" ? v : null);

/**
 * The owner-only parts of one row: an amount, a payment, a contract, a customer's approval (a quote accepted, a
 * contract past its draft, an invoice paid, a hearing item the customer decided, a spec change approved). Empty for an
 * ordinary row.
 */
export function ownerOnlyActions(table: TableName, row: Row, ref = `${table}:${String(row.id ?? "new")}`): OwnerAction[] {
  const reasons: string[] = [];
  let amount: number | null = null;
  if (table === "payments") {
    reasons.push("payment");
    amount = num(row.amount_jpy);
  }
  if (table === "documents") {
    if (row.amount_jpy_tax_included !== null && row.amount_jpy_tax_included !== undefined) {
      reasons.push("amount");
      amount = num(row.amount_jpy_tax_included);
    }
    if (row.kind === "contract") reasons.push("contract");
    if (isCustomerApprovalDoc(row)) reasons.push("customer_approval");
  }
  if (table === "hearing" && row.status === "confirmed" && row.decided_by === "customer") reasons.push("customer_approval");
  if (table === "spec_changes" && (row.status === "approved" || row.status === "done" || (row.approved_by !== null && row.approved_by !== undefined))) reasons.push("approval");
  return reasons.length ? [{ ref, reasons, amount_jpy: amount }] : [];
}

export type ConfirmIO = {
  stdinIsTTY: boolean;
  stdoutIsTTY: boolean;
  /** Prints the prompt and reads one line; null at end of input. */
  ask: (prompt: string) => string | null;
  say: (line: string) => void;
};

const normAmount = (s: string) => s.normalize("NFKC").replace(/[,\s円¥]/g, "");

const yen = (n: number | null | undefined) => (n === null || n === undefined ? "なし" : `${n.toLocaleString("en-US")} 円`);
function describeAction(a: OwnerAction): string {
  const amount = a.before_amount_jpy !== undefined && a.before_amount_jpy !== a.amount_jpy ? `  ${yen(a.before_amount_jpy)} → ${yen(a.amount_jpy)}` : a.amount_jpy !== null ? `  ${yen(a.amount_jpy)}` : "";
  return `  ${a.ref}  ${a.reasons.join(", ")}${amount}`;
}

/**
 * The CLI's gate. EVERY write by actor=owner needs a real terminal (stdin AND stdout are TTYs), ordinary rows
 * included; ordinary rows ask nothing more. Owner-only actions are listed and the owner retypes the case id and every
 * amount shown. No terminal → OWNER_CONFIRMATION_NEEDS_TTY (so a Claude Bash tool, which has no TTY, cannot write as
 * the owner even with CLAUDECODE removed). This raises the bar; it is not authentication: a process that fakes a
 * terminal can answer. The owner's review stays the real control.
 */
export function makeOwnerGate(io: ConfirmIO): OwnerGate {
  return (caseId, actions) => {
    if (!io.stdinIsTTY || !io.stdoutIsTTY)
      throw new OwnerConfirmationError("OWNER_CONFIRMATION_NEEDS_TTY", actions.length ? `${actions.length} owner-only item(s); run this yourself in a terminal` : "a write by the owner runs in the owner's own terminal");
    if (!actions.length) return;
    io.say(`owner confirmation for ${caseId} — owner-only items:`);
    for (const a of actions) io.say(describeAction(a));
    const id = io.ask("retype the case id to confirm: ");
    if (id === null) throw new OwnerConfirmationError("OWNER_CONFIRMATION_ABORTED");
    if (id.normalize("NFKC").trim() !== caseId) throw new OwnerConfirmationError("OWNER_CONFIRMATION_MISMATCH", "case id");
    for (const a of actions) {
      if (a.amount_jpy === null) continue;
      const typed = io.ask(`retype the amount of ${a.ref} (円): `);
      if (typed === null) throw new OwnerConfirmationError("OWNER_CONFIRMATION_ABORTED");
      if (normAmount(typed) !== String(a.amount_jpy)) throw new OwnerConfirmationError("OWNER_CONFIRMATION_MISMATCH", a.ref);
    }
  };
}

/**
 * Sets the recorder columns of a NEW row from the actor and returns the problems. `strict` (CLI key=value): any
 * recorder value given is refused. Not strict (workbook): a blank is filled, a value equal to the actor is kept,
 * any other value is refused (RECORDER_OVERRIDE).
 */
export function applyActor(table: TableName, row: Row, actor: Actor, strict: boolean): string[] {
  const problems: string[] = [];
  for (const f of RECORDER_FIELDS) {
    if (!(f in row)) continue;
    const want = f === "confirmed_by" ? "owner" : actor;
    if (row[f] !== null && (strict || row[f] !== want)) problems.push(strict ? "RECORDER_FIELD_IS_SET_BY_ACTOR" : "RECORDER_OVERRIDE");
    row[f] = want;
  }
  if (actor === "claude") {
    if (table === "payments") problems.push("PAYMENT_BY_CLAUDE_ACTOR");
    if (table === "materials" && (row.verified_by !== null || row.status === "verified")) problems.push("VERIFIED_BY_CLAUDE_ACTOR");
    if (table === "documents" && row.amount_jpy_tax_included !== null) problems.push("AMOUNT_BY_CLAUDE_ACTOR");
    if (table === "documents" && isCustomerApprovalDoc(row)) problems.push("CUSTOMER_APPROVAL_BY_CLAUDE_ACTOR");
    if (table === "hearing" && row.status === "confirmed") problems.push("CONFIRMED_BY_CLAUDE_ACTOR");
    if (table === "spec_changes" && (row.status === "approved" || row.status === "done" || row.approved_by !== null)) problems.push("APPROVAL_BY_CLAUDE_ACTOR");
  }
  return problems;
}

/** An owner's accepted edit of an existing row: the recorder becomes the owner (the edit is theirs). */
export function stampOwnerEdit(row: Row): Row {
  for (const f of ["recorded_by", "entered_by"]) if (f in row) row[f] = "owner";
  return row;
}
