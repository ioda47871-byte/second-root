/**
 * DEV-380 (2026-12-10, CMS integration design v1 §2): the registry of content collections — where each lives, which
 * field is its title, which holds its picture(s). One table instead of paths written out in the loader, the fixtures
 * and the CMS configuration; a new pack (a trade, or the studio pack for Second Root's own site) declares its
 * collections in the same shape. Data only: no schema, no I/O (content-model.ts keeps the zod schemas and the limits,
 * and imports this file, so this file imports nothing of it).
 *
 * The shop collections below are a pure replacement of the earlier literals: every path is the one the loader, the
 * fixture writer and pages-config.ts used before, so every export is byte-identical.
 */
export type CollectionImage = { field: string; list: boolean; max: number };
export type CollectionSpec = {
  /** the collection's name in .pages.yml and admin/config.yml */
  id: string;
  /** the folder of its JSON files, relative to the repository root */
  path: string;
  /** the field shown as the entry's title (Pages CMS / Sveltia list view, the page's <h3>) */
  titleField: string;
  /** where its pictures are; absent for a collection without pictures */
  image?: CollectionImage;
};

/** The shop site's collections (content-model.ts ShopContent). */
export const SHOP_COLLECTION_SPECS = {
  categories: { id: "categories", path: "content/categories", titleField: "name" },
  menu: { id: "menu", path: "content/menu", titleField: "name", image: { field: "image", list: false, max: 1 } },
  news: { id: "news", path: "content/news", titleField: "title" },
  works: { id: "works", path: "content/works", titleField: "vehicle", image: { field: "photos", list: true, max: 4 } },
} as const satisfies Record<string, CollectionSpec>;
export type ShopCollectionId = keyof typeof SHOP_COLLECTION_SPECS;

/** The path parts of a collection's folder ("content/menu" → ["content", "menu"]), for path.join. */
export const collectionDir = (spec: CollectionSpec): string[] => spec.path.split("/");

/** The collection that holds a shop's main pictures: works when the site shows works, else the menu. */
export const mainPictureCollection = (collections: readonly string[]): CollectionSpec => (collections.includes("works") ? SHOP_COLLECTION_SPECS.works : SHOP_COLLECTION_SPECS.menu);
