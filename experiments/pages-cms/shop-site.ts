/**
 * Second Root's list of every fictional shop of the experiment (a page: site-type.ts ShopPage, defined at the end of each
 * shop's own page code). `fixtures` is the site's fictional Q1 test content. Second Root only: a delivery repository gets
 * a generated shop-site.ts with its one shop (export-delivery.ts shopSiteOf), so no other shop's code reaches a customer.
 */
import { autoFixtures } from "./auto-fixtures";
import { AUTO_PAGE } from "./auto-site";
import { BAKERY_PAGE } from "./bakery-site";
import { cafeFixtures } from "./cafe-fixtures";
import { CAFE_PAGE } from "./cafe-site";
import { q1Fixtures, type Fixture } from "./fixtures";
import type { ShopPage } from "./site-type";

export type ShopSite = ShopPage & { fixtures: () => Record<string, Fixture> };

export const BAKERY_SITE: ShopSite = { ...BAKERY_PAGE, fixtures: q1Fixtures };
export const CAFE_SITE: ShopSite = { ...CAFE_PAGE, fixtures: cafeFixtures };
export const AUTO_SITE: ShopSite = { ...AUTO_PAGE, fixtures: autoFixtures };

/** In report order. */
export const SHOP_SITES: readonly ShopSite[] = [BAKERY_SITE, CAFE_SITE, AUTO_SITE];
