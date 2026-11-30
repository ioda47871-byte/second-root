/**
 * Who is writing (docs/design/case-ledger-spec.md §4.4). Every write names its actor — `--by owner|claude` on the CLI
 * or SR_LEDGER_ACTOR in the process environment — and the store sets the recorder columns (recorded_by / entered_by /
 * confirmed_by) from it: they are never typed. With actor=claude, the decisions that belong to people are refused
 * outright (a confirmed hearing item, an approval, an amount, a payment, a material verification).
 *
 * These are guards against HONEST MISTAKES (an AI session that fills in what it should leave to the owner). They are
 * not enforcement against a dishonest actor: anyone who runs the CLI can say `--by owner`.
 */
import type { Row, TableName } from "./schema";

export type Actor = "owner" | "claude";
export const ACTORS = ["owner", "claude"] as const;
export const RECORDER_FIELDS = ["recorded_by", "entered_by", "confirmed_by"] as const;

export function parseActor(v: unknown): Actor | null {
  return v === "owner" || v === "claude" ? v : null;
}

/** `--by` wins only when it agrees with SR_LEDGER_ACTOR; no default (ACTOR_REQUIRED / ACTOR_CONFLICT). */
export function resolveActor(flag: string | undefined, env: string | undefined): Actor {
  const f = flag === undefined ? null : parseActor(flag);
  const e = env === undefined || env === "" ? null : parseActor(env);
  if (flag !== undefined && f === null) throw new Error("ACTOR_INVALID");
  if (env !== undefined && env !== "" && e === null) throw new Error("ACTOR_INVALID");
  if (f && e && f !== e) throw new Error("ACTOR_CONFLICT");
  const a = f ?? e;
  if (!a) throw new Error("ACTOR_REQUIRED");
  return a;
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
