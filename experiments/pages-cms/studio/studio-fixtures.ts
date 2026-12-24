/**
 * DEV-380 studio pack: FICTIONAL test content for Second Root's own site (no real shop, person, voice or number). Every
 * name says 架空 / 試験; the ledger's approver is a test name. Writes a repository folder for loadStudio / readLedger.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { solidPng } from "../fixtures";
import { uuidV5 } from "../uuid";
import type { PermissionLedger } from "./studio-check";
import { entrySha256, LEDGER_PATH } from "./studio-check";
import type { Case, Concept, Guide, News } from "./studio-model";
import { STUDIO_COLLECTION_SPECS as S } from "./studio-model";

export const studioId = (collection: string, key: string) => uuidV5(`studio/${collection}/${key}`);

export type StudioFixture = { case: Case[]; concept: Concept[]; guide: Guide[]; news: News[]; ledger: PermissionLedger; media: Record<string, Buffer> };

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
/** Synthetic pictures (solid colours), one per picture the entries name. */
const MEDIA: Record<string, Buffer> = {
  "case-full.png": solidPng(64, 48, [200, 120, 60]),
  "case-partial.png": solidPng(64, 48, [60, 120, 200]),
  "concept-one.png": solidPng(64, 48, [120, 200, 60]),
};

const seo = { seoTitle: "", seoDescription: "" };

export function studioFixture(): StudioFixture {
  const full: Case = {
    id: studioId("case", "full"),
    slug: "kakuu-bakery",
    title: "架空の試験パン店のサイト制作",
    shopName: "架空の試験パン店 ひだまり",
    area: "架空市",
    trade: "パン屋",
    scope: "情報の整理、デザイン、公開まで",
    problem: "営業時間と売り切れの案内が分かりにくかった（試験の文）",
    organized: "営業日の表と、売り切れの出し方を決めた（試験の文）",
    made: "1 ページのサイトと、スマホから更新できる仕組み（試験の文）",
    afterLaunch: "更新を店主が自分で続けている（試験の文）",
    voice: "架空の声：更新が楽になりました",
    numbers: "架空の数字：更新 12 回／月",
    image: "/media/case-full.png",
    imageAlt: "架空の試験パン店のトップ画面",
    publishedAt: "2026-12-01",
    visible: true,
    ...seo,
  };
  const partial: Case = {
    id: studioId("case", "partial"),
    slug: "kakuu-cafe",
    title: "架空の試験カフェのメニュー整理",
    shopName: "架空の試験カフェ こもれび",
    area: "架空町",
    trade: "カフェ",
    scope: "メニューの整理",
    problem: "",
    organized: "季節ごとにメニューを分けた（試験の文）",
    made: "",
    afterLaunch: "",
    voice: "架空の声：許可の無い声",
    numbers: "",
    image: "/media/case-partial.png",
    imageAlt: "架空の試験カフェのメニュー",
    publishedAt: "2026-12-02",
    visible: true,
    ...seo,
  };
  const concept: Concept = {
    id: studioId("concept", "one"),
    slug: "kakuu-ramen",
    title: "架空のラーメン店の自主制作",
    assumedTrade: "ラーメン店",
    theme: "夜の一杯",
    intent: "券売機の前で迷わない構成（試験の文）",
    infoDesign: "",
    craft: "",
    ifRealShop: "実店舗なら、券売機の写真を最初に置く（試験の文）",
    demoPath: "/works/kakuu-ramen/",
    image: "/media/concept-one.png",
    imageAlt: "架空のラーメン店のトップ画面（自主制作）",
    visible: true,
    ...seo,
  };
  const guide: Guide = {
    id: studioId("guide", "one"),
    slug: "first-site",
    title: "はじめてのお店のサイト（試験）",
    category: "はじめて",
    body: "試験用の本文です。",
    publishedAt: "2026-12-03",
    relatedCases: [full.id],
    relatedConcepts: [concept.id],
    relatedPlan: "jisseki",
    visible: true,
    ...seo,
  };
  const news: News = { id: studioId("news", "one"), slug: "opening", title: "試験のお知らせ", publishedAt: "2026-12-04", body: "", visible: true };
  // the owner approved each case as it stands (its whole entry's SHA-256) and the bakery's picture by its bytes
  const ledger: PermissionLedger = {
    schema: "case_permissions_v2",
    cases: {
      [full.id]: { entrySha256: entrySha256(full), allow: ["shopName", "area", "afterLaunch", "voice", "numbers", "image"], imageSha256: sha256(MEDIA["case-full.png"]!), evidence: { voice: "EV-TEST-0001", numbers: "EV-TEST-0002" }, approvedBy: "試験の承認者", approvedAt: "2026-12-01" },
      // the café allowed only its area: its name, its voice and its picture stay out
      [partial.id]: { entrySha256: entrySha256(partial), allow: ["area"], evidence: {}, approvedBy: "試験の承認者", approvedAt: "2026-12-02" },
    },
  };
  return { case: [full, partial], concept: [concept], guide: [guide], news: [news], ledger, media: { ...MEDIA } };
}

export async function writeStudioFixture(dir: string, fx: StudioFixture): Promise<void> {
  const json = (o: unknown) => `${JSON.stringify(o, null, 2)}\n`;
  for (const id of ["case", "concept", "guide", "news"] as const) {
    await mkdir(join(dir, S[id].path), { recursive: true });
    for (const e of fx[id]) await writeFile(join(dir, S[id].path, `${e.id}.json`), json(e));
  }
  await mkdir(join(dir, "media"), { recursive: true });
  for (const [name, bytes] of Object.entries(fx.media)) await writeFile(join(dir, "media", name), bytes);
  await mkdir(join(dir, "permissions"), { recursive: true });
  await writeFile(join(dir, LEDGER_PATH), json(fx.ledger));
}
