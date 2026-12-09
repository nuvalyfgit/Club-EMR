import { expect, type Page } from "@playwright/test";
import dotenv from "dotenv";
import postgres from "postgres";
import { databaseSsl } from "../../lib/db/ssl";
import { totpCode, totpStep } from "../../lib/auth/totp";
import { EMAIL_CODE_TTL_MS, hashEmailCode } from "../../features/auth/email-code-rules";

dotenv.config({ path: [".env.local", ".env"], quiet: true });

/** Two-step secrets set up during this run, and the last time step each used. */
const secrets = new Map<string, { secret: string; lastStep: number }>();

/** A fresh code: waits for the next 30-second step if this one was already used. */
async function freshCode(email: string): Promise<string> {
  const entry = secrets.get(email)!;
  while (totpStep(Date.now()) <= entry.lastStep) await new Promise((r) => setTimeout(r, 500));
  entry.lastStep = totpStep(Date.now());
  return totpCode(entry.secret, Date.now());
}

/** Sets up two-step sign-in on the setup page, as a person with an authenticator app would. */
export async function enrolTwoStep(page: Page, email: string, landing: string) {
  await page.getByRole("button", { name: "Set up two-step sign-in" }).click();
  // The key sits in the collapsed "Can't scan it?" panel, so read its text, not what is rendered.
  const secret = ((await page.getByLabel("Setup key").textContent()) ?? "").replace(/\s/g, "");
  secrets.set(email, { secret, lastStep: totpStep(Date.now()) });
  await page.getByLabel("2. Enter the 6-digit code it now shows").fill(totpCode(secret, Date.now()));
  await page.getByRole("button", { name: "Turn on two-step sign-in" }).click();
  await expect(page.getByText("Shown once.")).toBeVisible();
  await page.getByLabel("I have saved these codes").check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(landing);
}

/** The seeded Super Admin's two-step setup from an earlier run is unknown to this one: start it afresh. */
async function clearOperatorTwoStep(email: string) {
  const url = process.env.DATABASE_OWNER_URL;
  if (!url) return;
  const sql = postgres(url, { max: 1, onnotice: () => {}, ssl: databaseSsl(url) });
  try {
    await sql`update platform.operators set mfa_secret = null, mfa_pending_secret = null, mfa_enabled_at = null, mfa_last_step = null, mfa_recovery_hashes = '[]'::jsonb where lower(email) = ${email.toLowerCase()}`;
  } finally {
    await sql.end();
  }
}

/** The code typed on the email confirmation page in these tests. */
const EMAIL_TEST_CODE = "246810";

/**
 * When the server sends people to confirm their email (EMAIL_DRIVER=log or real
 * SMTP), the test cannot read the inbox: once the page says the code went out,
 * a known code replaces it in the database, and the test types that.
 */
export async function confirmEmailIfAsked(page: Page, panel: "clinic" | "platform", email: string): Promise<boolean> {
  if (!new URL(page.url()).pathname.endsWith("/verify-email")) return false;
  await expect(page.getByText(/We sent a 6-digit code to/)).toBeVisible();
  const url = process.env.DATABASE_OWNER_URL;
  const secret = panel === "clinic" ? process.env.AUTH_SECRET : process.env.PLATFORM_AUTH_SECRET;
  expect(url && secret, "DATABASE_OWNER_URL and the auth secrets are needed to confirm an email in tests").toBeTruthy();
  const sql = postgres(url!, { max: 1, onnotice: () => {}, ssl: databaseSsl(url!) });
  try {
    const table = panel === "clinic" ? sql`app.users` : sql`platform.operators`;
    const rows = await sql`select id from ${table} where lower(email) = ${email.toLowerCase()} and email_verified_at is null`;
    for (const row of rows) {
      await sql`update ${table} set email_code_hash = ${hashEmailCode(secret!, row.id, EMAIL_TEST_CODE)}, email_code_expires_at = ${new Date(Date.now() + EMAIL_CODE_TTL_MS)}, email_code_attempts = 0 where id = ${row.id}`;
    }
  } finally {
    await sql.end();
  }
  await page.getByLabel("Code from the email").fill(EMAIL_TEST_CODE); // six digits confirm by themselves
  await page.waitForURL((u) => !u.pathname.endsWith("/verify-email"));
  return true;
}

export const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? process.env.PLATFORM_ADMIN_EMAIL ?? "";
export const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? process.env.PLATFORM_ADMIN_PASSWORD ?? "";

/** Six digits submit the sign-in form by themselves. */
export async function enterTwoStepCode(page: Page, email: string, landing: string, remember = true) {
  const box = page.getByLabel("Code from your authenticator app");
  await expect(box).toBeVisible();
  if (!remember) await page.getByLabel(/Don.t ask again on this computer today/).uncheck();
  await box.fill(await freshCode(email));
  await page.waitForURL(landing);
}

export async function operatorSignIn(page: Page) {
  expect(ADMIN_EMAIL, "Set E2E_ADMIN_EMAIL / PLATFORM_ADMIN_EMAIL").not.toBe("");
  if (!secrets.has(ADMIN_EMAIL)) await clearOperatorTwoStep(ADMIN_EMAIL);
  await page.goto("/platform/login");
  await page.getByLabel("Email").fill(ADMIN_EMAIL);
  await page.getByLabel("Password").fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Sign in to console" }).click();
  const signedIn = (u: URL) => u.pathname !== "/platform/login";
  if (secrets.has(ADMIN_EMAIL)) {
    // Two-step is on: the code box appears after the password, unless this
    // browser already passed it today.
    const box = page.getByLabel("Code from your authenticator app");
    await Promise.race([box.waitFor({ state: "visible" }), page.waitForURL(signedIn)]);
    if (await box.isVisible()) await box.fill(await freshCode(ADMIN_EMAIL));
  }
  await page.waitForURL(signedIn);
  // The browser can pass through /platform on its way to the email step: let it settle.
  await page.waitForLoadState("networkidle");
  await confirmEmailIfAsked(page, "platform", ADMIN_EMAIL);
  await page.waitForURL("**/platform");
  if (secrets.has(ADMIN_EMAIL)) return;
  // Optional: the console opens on the password alone. Turn two-step on from
  // the account page, so every later sign-in in this run uses a code.
  await page.goto("/platform/account/two-step");
  await enrolTwoStep(page, ADMIN_EMAIL, "**/platform");
}

/** Signs a clinic user in with a one-time password and sets a permanent one. */
export async function clinicFirstSignIn(
  page: Page,
  clinicCode: string,
  email: string,
  oneTimePassword: string,
  newPassword: string,
  landing = "**/today",
) {
  await page.goto("/login");
  await page.getByLabel("Clinic code").fill(clinicCode);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(oneTimePassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/change-password");
  await page.getByLabel("Current password").fill(oneTimePassword);
  await page.getByLabel("New password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm new password").fill(newPassword);
  await page.getByRole("button", { name: "Save password" }).click();
  // If a role were made to require two-step sign-in, the browser would pass
  // through the home page on its way to setup, so let it settle first.
  await page.waitForURL((url) => url.pathname !== "/change-password");
  await page.waitForLoadState("networkidle");
  // With email on, the address is confirmed once, right after the new password.
  if (await confirmEmailIfAsked(page, "clinic", email)) await page.waitForLoadState("networkidle");
  if (new URL(page.url()).pathname === "/two-step") await enrolTwoStep(page, email, landing);
  else await page.waitForURL(landing);
}

export async function readOneTimePassword(page: Page): Promise<string> {
  await expect(page.getByText("Shown once")).toBeVisible();
  const secret = (await page.locator("code").first().innerText()).trim();
  await page.getByRole("button", { name: "I have saved it" }).click();
  return secret;
}
