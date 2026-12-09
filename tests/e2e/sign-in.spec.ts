// Sign-in conveniences: the show/hide password button, and two-step sign-in
// asked once a day per browser rather than at every sign-in.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADMIN_EMAIL, ADMIN_PASSWORD, enterTwoStepCode, operatorSignIn } from "./helpers";

test.describe.configure({ mode: "serial" });

async function signOut(page: Page) {
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/platform/login");
}

/** Email and password only; returns whether the code box appeared. */
async function passwordStep(page: Page): Promise<boolean> {
  await page.goto("/platform/login");
  await page.getByLabel("Email").fill(ADMIN_EMAIL);
  await page.getByLabel("Password").fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Sign in to console" }).click();
  const box = page.getByLabel("Code from your authenticator app");
  await Promise.race([box.waitFor({ state: "visible" }), page.waitForURL("**/platform")]);
  return box.isVisible();
}

const freshPage = async (browser: Browser) => (await browser.newContext()).newPage();

test("the password can be shown and hidden again", async ({ page }) => {
  await page.goto("/login");
  const password = page.getByLabel("Password");
  await password.fill("Teal-Harbour-2026");
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show what you typed" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue("Teal-Harbour-2026");
  await page.getByRole("button", { name: "Hide what you typed" }).click();
  await expect(password).toHaveAttribute("type", "password");
});

test("two-step: the code once, then not again on this browser today", async ({ browser }) => {
  test.setTimeout(180_000);
  // Make sure two-step is on for the Super Admin (an earlier spec may have done it).
  const setup = await freshPage(browser);
  await operatorSignIn(setup);
  await setup.context().close();

  const page = await freshPage(browser);
  expect(await passwordStep(page)).toBe(true);
  await enterTwoStepCode(page, ADMIN_EMAIL, "**/platform"); // "Don't ask again today" is ticked by default
  await signOut(page);

  // Same browser, same day: the password is enough.
  expect(await passwordStep(page)).toBe(false);
  await expect(page).toHaveURL(/\/platform$/);

  // Another browser has not passed two-step today.
  const other = await freshPage(browser);
  expect(await passwordStep(other)).toBe(true);
  // Unticked (a shared computer): asked again next time.
  await enterTwoStepCode(other, ADMIN_EMAIL, "**/platform", false);
  await signOut(other);
  expect(await passwordStep(other)).toBe(true);
});
