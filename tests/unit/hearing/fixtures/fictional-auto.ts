/**
 * A FICTIONAL automotive hearing (CASEF only). No real shop: every free-text answer is invented for tests and says so.
 * `by` is who records the answer; owner-recorded `confirmed` answers stand for what the (fictional) customer decided.
 */
import type { AnswerInput } from "@/lib/hearing/engine";
import type { Actor } from "@/lib/case-ledger/actor";

export const FICTIONAL_CASE_ID = "CASEF-202612-001";
export const FICTIONAL_TEXT_TOKEN = "架空回答トークンQX7";

const confirmed = (decided_on = "2026-12-03") => ({ status: "confirmed" as const, decided_by: "customer" as const, decided_on });

export const FICTIONAL_AUTO_ANSWERS: { by: Actor; input: AnswerInput }[] = [
  { by: "owner", input: { question_id: "common.purpose", value: ["new_inquiries", "show_works"], ...confirmed() } },
  { by: "claude", input: { question_id: "common.target", value: `近くで車を大事にしている方（${FICTIONAL_TEXT_TOKEN}・架空）` } },
  { by: "owner", input: { question_id: "common.existing_site", value: "has", ...confirmed() } },
  { by: "owner", input: { question_id: "common.keep_from_site", value: ["domain", "photos"], ...confirmed() } },
  { by: "owner", input: { question_id: "common.contact_channels", value: ["tel", "form", "line"], ...confirmed() } },
  { by: "owner", input: { question_id: "common.line_account", value: "wants", ...confirmed() } },
  { by: "owner", input: { question_id: "common.line_use", value: ["photo_consult"], status: "producer_proposal", source: "owner_note" } },
  { by: "owner", input: { question_id: "common.price_display", value: "range", ...confirmed() } },
  { by: "owner", input: { question_id: "common.tax_notation", value: null } },
  { by: "owner", input: { question_id: "common.address_public", value: "full", ...confirmed() } },
  { by: "owner", input: { question_id: "common.updater", value: "shop", ...confirmed() } },
  { by: "owner", input: { question_id: "common.update_items", value: ["works", "news"], ...confirmed() } },
  { by: "owner", input: { question_id: "automotive.services", value: ["coating", "bodywork"], ...confirmed() } },
  { by: "owner", input: { question_id: "automotive.coating_axis", value: ["grade"], ...confirmed() } },
  { by: "claude", input: { question_id: "automotive.bodywork_axis", value: ["damage", "part"] } },
  { by: "owner", input: { question_id: "automotive.insurance_explain", value: "yes", ...confirmed() } },
  { by: "owner", input: { question_id: "automotive.works_fields", value: ["model", "work", "before_after", "duration"], ...confirmed() } },
  { by: "owner", input: { question_id: "automotive.customer_cars", value: "with_consent", ...confirmed() } },
  { by: "owner", input: { question_id: "automotive.consent_method", value: "written", ...confirmed() } },
  { by: "owner", input: { question_id: "automotive.plate", value: "hide", ...confirmed() } },
  { by: "owner", input: { question_id: "automotive.photo_estimate", value: "line", ...confirmed() } },
];
