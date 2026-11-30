/**
 * Who writes a new row (the case ledger's actor rules, lib/case-ledger/actor.ts, applied to the research tables).
 * The recorder column (recorded_by / entered_by) is set from the actor, never typed. With actor=claude: contact
 * results, the DNC hand check, case links, owner decisions and hypothesis resolutions are refused; evaluations and the
 * comparison arm are computed by the store and refused when typed. A guard against honest mistakes, not against a
 * false `--by owner` (case-ledger-spec.md §4.4).
 */
import { assignComparisonArm } from "../sales/targeting/cross-trade-evaluator";
import type { Actor } from "../case-ledger/actor";
import { OWNER_ONLY_TABLES, type RRow, type RTable } from "./schema";

const OWNER_ONLY_CODE: Record<(typeof OWNER_ONLY_TABLES)[number], string> = {
  contacts: "CONTACT_BY_CLAUDE_ACTOR",
  dnc_checks: "DNC_CHECK_BY_CLAUDE_ACTOR",
  case_links: "CASE_LINK_BY_CLAUDE_ACTOR",
  decisions: "DECISION_BY_CLAUDE_ACTOR",
};

/**
 * Sets the recorder column (and, for a candidate, the comparison arm) of a NEW row and returns the problems.
 * `strict` (CLI key=value): a typed recorder / arm is refused. Not strict (workbook): a blank is filled, a value equal
 * to what the store would set is kept, anything else is refused.
 */
export function applyResearchActor(table: RTable, row: RRow, actor: Actor, strict: boolean): string[] {
  const problems: string[] = [];
  if (table === "evaluations") return ["EVALUATION_IS_COMPUTED"];
  const ownerOnly = (OWNER_ONLY_TABLES as readonly string[]).includes(table);
  if (ownerOnly && actor !== "owner") problems.push(OWNER_ONLY_CODE[table as (typeof OWNER_ONLY_TABLES)[number]]);
  for (const f of ["recorded_by", "entered_by"]) {
    if (!(f in row)) continue;
    const want = ownerOnly ? "owner" : actor;
    if (row[f] !== null && (strict || row[f] !== want)) problems.push(strict ? "RECORDER_FIELD_IS_SET_BY_ACTOR" : "RECORDER_OVERRIDE");
    row[f] = want;
  }
  if (table === "hypotheses") {
    if (row.status === null || row.status === undefined) row.status = "open"; // a new hypothesis is open by default
    if (row.status !== "open" && actor !== "owner") problems.push("RESOLUTION_BY_CLAUDE_ACTOR");
  }
  return problems;
}

/** The arm of a new candidate (after its id is known). A typed arm that differs is refused (ARM_IS_ASSIGNED). */
export function applyArm(row: RRow, salt: string, strict: boolean): string[] {
  const arm = assignComparisonArm(String(row.id), salt);
  const typed = row.comparison_arm;
  row.comparison_arm = arm;
  return typed !== null && typed !== undefined && (strict || typed !== arm) ? ["ARM_IS_ASSIGNED"] : [];
}
