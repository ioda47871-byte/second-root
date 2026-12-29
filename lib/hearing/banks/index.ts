/**
 * The question-bank registry: THE EXTENSION POINT for other trades (docs/design/hearing-system.md §6).
 *
 * To add a trade (e.g. beauty):
 *   1. write banks/<trade>.ts as data (`satisfies BankPack`): questions with ids "<trade>.*", sitemap nodes, rules;
 *      take the questions and the structure from docs/design/info-structure-research/<trade>.md §11–§12;
 *   2. add one entry to TRADE_PACKS below.
 * Nothing else changes: the engine, the spec generator, the sheet and the CLI read whatever is registered. Every pack
 * is validated here (validatePack); a pack with problems throws at load, and the unit tests load every pack.
 */
import { HearingError, mergeBank, validatePack, type Finding } from "../engine";
import type { Bank, BankPack } from "../schema";
import { AUTOMOTIVE_PACK } from "./automotive";
import { COMMON_PACK } from "./common";
import { BAKERY_PACK, CAFE_PACK, SWEETS_PACK } from "./food";

export const TRADE_PACKS: Record<string, unknown> = {
  automotive: AUTOMOTIVE_PACK,
  bakery: BAKERY_PACK,
  cafe: CAFE_PACK,
  sweets: SWEETS_PACK, // 焼菓子店・菓子店 (the case ledger's trade: baked_goods)
  // beauty: BEAUTY_PACK,              (not yet: info-structure-research/beauty.md)
  // exterior_builder: EXTERIOR_PACK,  (not yet)
};

function loadCommon(): BankPack {
  const { pack, problems } = validatePack(COMMON_PACK);
  if (!pack || problems.length) throw new HearingError("BANK_INVALID", problems.map((p) => ({ ...p, path: `common.${p.path}` })));
  return pack;
}

export function listTrades(): string[] {
  return Object.keys(TRADE_PACKS).sort();
}

export function loadBank(trade: string): Bank {
  const raw = TRADE_PACKS[trade];
  if (!raw) throw new HearingError("TRADE_NOT_REGISTERED", [{ code: "TRADE_NOT_REGISTERED", path: trade, message: `registered: ${listTrades().join(", ")}` }]);
  const common = loadCommon();
  const { pack, problems } = validatePack(raw, [common]);
  if (!pack || problems.length) throw new HearingError("BANK_INVALID", problems.map((p) => ({ ...p, path: `${trade}.${p.path}` })));
  if (pack.trade !== trade) throw new HearingError("BANK_INVALID", [{ code: "TRADE_KEY_MISMATCH", path: trade }]);
  return mergeBank(common, pack);
}

/** The non-blocking findings of a registered trade's packs (e.g. RETIRED_DEPENDENCY). Shown by `trades` and `sheet`. */
export function bankWarnings(trade: string): Finding[] {
  if (!TRADE_PACKS[trade]) throw new HearingError("TRADE_NOT_REGISTERED", [{ code: "TRADE_NOT_REGISTERED", path: trade }]);
  const common = validatePack(COMMON_PACK);
  const pack = validatePack(TRADE_PACKS[trade], common.pack ? [common.pack] : []);
  return [...common.warnings.map((w) => ({ ...w, path: `common.${w.path}` })), ...pack.warnings.map((w) => ({ ...w, path: `${trade}.${w.path}` }))];
}
