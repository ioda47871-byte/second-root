import { expect, test, type Page } from "@playwright/test";
import { ensureUsers, removeUsers, usersFor } from "./support/admin-users";

// Business Radar SNS search on the real Next server, fictional data only:
// anonymous and non-admin users are refused; the admin can search, results
// are not stored and disappear on reload. No real SNS API is configured in CI.

test.describe.configure({ mode: "serial" });

let USERS: ReturnType<typeof usersFor>;

test.beforeAll(async ({}, testInfo) => {
  USERS = usersFor(`sns-${testInfo.project.name}`);
  await ensureUsers(`sns-${testInfo.project.name}`);
});
test.afterAll(async ({}, testInfo) => {
  await removeUsers(`sns-${testInfo.project.name}`);
});

async function login(page: Page, email: string, password: string) {
  await page.goto("/admin/login");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill(password);
  await page.getByRole("button", { name: "ログイン" }).click();
}

test("an anonymous visitor is sent to the login page", async ({ page }) => {
  await page.goto("/admin/sales/radar/sns");
  await expect(page).toHaveURL(/\/admin\/login/);
});

test("a signed-in user who is not on the allowlist is refused", async ({ page }) => {
  await login(page, USERS.outsider.email, USERS.outsider.password);
  await expect(page.getByRole("heading", { name: "権限がありません" })).toBeVisible();
  await page.goto("/admin/sales/radar/sns");
  await expect(page.getByRole("heading", { name: "SNS検索（Business Radar）" })).toHaveCount(0);
});

test("the admin searches fictional data; nothing is stored and a reload clears it", async ({ page }) => {
  const external: string[] = [];
  page.on("request", (r) => {
    const host = new URL(r.url()).hostname;
    if (/threads\.(net|com)|x\.com|twitter\.com|instagram\.com/.test(host)) external.push(host);
  });
  await login(page, USERS.admin.email, USERS.admin.password);
  await expect(page).toHaveURL(/\/admin\/sales$/);
  await page.goto("/admin/sales/radar");
  await page.getByRole("link", { name: /SNS検索/ }).click();
  await expect(page.getByRole("heading", { name: "SNS検索（Business Radar）" })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("架空データ");

  await page.getByRole("button", { name: "検索", exact: true }).click();
  await expect(page.getByRole("heading", { name: /2\. 要確認の候補/ })).toBeVisible();
  const card = page.getByTestId("sns-candidate").first();
  await expect(card).toContainText("架空");
  await expect(card.getByText("最初の連絡方法")).toHaveCount(0);
  await card.getByRole("button", { name: /原典で、事業者自身の明示的な依頼・募集だと確認した/ }).click();
  await expect(card.getByText("最初の連絡方法")).toBeVisible();
  await expect(card.getByRole("link")).toHaveCount(0);
  await card.getByRole("button", { name: "該当", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);

  // Switching the profile clears the shown results.
  await page.getByLabel("対象の事業者").selectOption("bonitoworks");
  await expect(page.getByRole("heading", { name: /2\. 要確認の候補/ })).toHaveCount(0);

  const stored = await page.evaluate(() => ({ ls: Object.keys(localStorage).filter((k) => /sns/i.test(k)).length, ss: sessionStorage.length }));
  expect(stored).toEqual({ ls: 0, ss: 0 });
  await page.reload();
  await expect(page.getByText("まだ検索していません。")).toBeVisible();
  expect(external).toEqual([]);
});
