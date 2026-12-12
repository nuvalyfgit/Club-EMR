"use server";

// Admin panel: sign-in, own account, the club selection, and admin users.
import { z } from "zod";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AuthError, CredentialsSignin } from "next-auth";
import { adminSignIn, adminSignOut, updateAdminSession } from "@/lib/auth/admin-auth";
import { adminAction } from "@/lib/auth/actions";
import { assertClubs, getAdminSession } from "@/lib/auth/admin-session";
import { sessionProof } from "@/lib/auth/session-proof";
import { STAFF_PASSWORD_MIN } from "@/lib/auth/passwords";
import { fail, ok, type ActionResult } from "@/lib/action-result";
import { withAppConnection } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { rateLimit } from "@/lib/rate-limit";
import { checkbox, emailField, idField, passwordChangeSchema, passwordField, requiredText, stringList } from "@/lib/validation";
import { getRequestMeta } from "@/lib/request";
import { appOrigin } from "@/lib/app-url";
import { activeAdminCount, changeAdminPassword, checkAdminPassword, createAdmin, resetAdminMfa, resetAdminPassword, setAdminStatus, updateAdmin, updateOwnProfile } from "./admins.service";
import { beginAdminMfaSetup, finishAdminMfaSetup, newAdminRecoveryCodes, turnOffAdminMfa } from "./admin-mfa.service";
import { completeAdminPasswordReset, requestAdminPasswordReset } from "./admin-password-reset.service";
import { CLUB_SELECTION_COOKIE } from "./club-selection";
import { suspendedMessage } from "@/features/platform/support-contact";

const signInSchema = z.object({
  email: z.string().trim().min(1).max(255),
  password: z.string().min(1).max(200),
  code: z.string().trim().max(20).optional(),
  remember: z.string().optional(),
});

export async function adminSignInAction(formData: FormData): Promise<ActionResult> {
  const parsed = signInSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail("Enter your email and password.");
  try {
    await adminSignIn("admin", { ...parsed.data, redirect: false });
  } catch (error) {
    if (error instanceof CredentialsSignin) {
      if (error.code === "mfa_required") return fail("Enter the 6-digit code from your authenticator app.", { code: "Enter the 6-digit code from your authenticator app." });
      if (error.code === "mfa_invalid") return fail("That code is not right. Enter the newest code, or one of your recovery codes.", { code: "That code is not right." });
      if (error.code === "rate_limited") return fail("Too many attempts. Wait 15 minutes and try again.");
      if (error.code === "account_disabled") return fail("This admin account is disabled. Ask your organisation's owner.");
      if (error.code === "org_suspended") return fail(suspendedMessage());
      return fail("Incorrect email or password.");
    }
    if (error instanceof AuthError) return fail("Incorrect email or password.");
    throw error;
  }
  return ok();
}

export async function adminSignOutAction() {
  await adminSignOut({ redirect: false });
  redirect("/admin/login");
}

export const changeAdminPasswordAction = adminAction(
  { name: "admin.changeOwnPassword", schema: passwordChangeSchema(STAFF_PASSWORD_MIN), allowPendingPasswordChange: true },
  async ({ admin, db, audit }, input) => {
    const { allowed } = await withAppConnection((conn) => rateLimit(conn, `password-change:admin:${admin.id}`, { limit: 5, windowMs: 15 * 60_000 }));
    if (!allowed) throw new AppError("Too many attempts. Wait 15 minutes and try again.");
    const sv = await db(async (tx) => {
      const version = await changeAdminPassword(tx, { id: admin.id, currentPassword: input.currentPassword, newPassword: input.newPassword });
      await audit(tx, { action: "ADMIN_PASSWORD_CHANGED", targetType: "admin", targetId: admin.id });
      return version;
    });
    await updateAdminSession({ sv, proof: sessionProof(process.env.ADMIN_AUTH_SECRET, admin.id, sv) });
  },
);

/** Saves which clubs the panel shows. Empty or "all" = every club. */
export async function setClubSelectionAction(input: { clubIds: string[] }): Promise<ActionResult> {
  const state = await getAdminSession();
  if (state.status !== "ok") return fail("Your session has ended. Please sign in again.");
  const ids = Array.isArray(input?.clubIds) ? input.clubIds.filter((v): v is string => typeof v === "string") : [];
  try {
    assertClubs(state.ctx, ids);
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Unknown club.");
  }
  const jar = await cookies();
  const all = ids.length === 0 || ids.length === state.ctx.clubs.length;
  jar.set(CLUB_SELECTION_COOKIE, all ? "all" : ids.join(","), { httpOnly: true, sameSite: "strict", secure: (process.env.AUTH_URL ?? "").startsWith("https://"), path: "/admin", maxAge: 180 * 86400 });
  return ok();
}

// ---------------------------------------------------------------------------
// Admin users (owner only)
// ---------------------------------------------------------------------------

const adminSchema = z.object({
  name: requiredText(200, "Name"),
  email: emailField,
  isOwner: checkbox,
  allClubs: checkbox,
  canViewNutrition: checkbox,
  clubIds: stringList,
  permissions: stringList,
});

export const createAdminAction = adminAction({ name: "admin.users.create", ownerOnly: true, schema: adminSchema }, async ({ admin, db, audit }, input) => {
  assertClubs(admin, input.clubIds);
  return db(async (tx) => {
    if (admin.maxAdmins !== null && (await activeAdminCount(tx)) >= admin.maxAdmins) {
      throw new AppError(`Your plan allows ${admin.maxAdmins} admin user${admin.maxAdmins === 1 ? "" : "s"}. Disable one, or contact NuvaLyf to add more.`);
    }
    const created = await createAdmin(tx, admin.organizationId, input, admin.id);
    await audit(tx, { action: "ADMIN_CREATED", targetType: "admin", targetId: created.id, details: { isOwner: input.isOwner, allClubs: input.allClubs, clubs: input.clubIds.length, permissions: input.isOwner ? "all" : input.permissions } });
    return { oneTimePassword: created.oneTimePassword, email: input.email };
  });
});

export const updateAdminAction = adminAction({ name: "admin.users.update", ownerOnly: true, schema: adminSchema.extend({ adminId: idField }) }, async ({ admin, db, audit }, input) => {
  assertClubs(admin, input.clubIds);
  const { adminId, ...fields } = input;
  await db(async (tx) => {
    await updateAdmin(tx, admin.organizationId, adminId, fields);
    await audit(tx, { action: "ADMIN_UPDATED", targetType: "admin", targetId: adminId, details: { isOwner: fields.isOwner, allClubs: fields.allClubs, clubs: fields.clubIds.length, permissions: fields.isOwner ? "all" : fields.permissions } });
  });
});

export const setAdminStatusAction = adminAction(
  { name: "admin.users.status", ownerOnly: true, schema: z.object({ adminId: idField, status: z.enum(["active", "disabled"]) }) },
  async ({ admin, db, audit }, input) => {
    if (input.adminId === admin.id) throw new AppError("You cannot disable your own account.");
    await db(async (tx) => {
      if (input.status === "active" && admin.maxAdmins !== null && (await activeAdminCount(tx)) >= admin.maxAdmins) {
        throw new AppError(`Your plan allows ${admin.maxAdmins} active admin user${admin.maxAdmins === 1 ? "" : "s"}. Disable another one first.`);
      }
      await setAdminStatus(tx, input.adminId, input.status);
      await audit(tx, { action: input.status === "active" ? "ADMIN_ENABLED" : "ADMIN_DISABLED", targetType: "admin", targetId: input.adminId });
    });
  },
);

export const resetAdminPasswordAction = adminAction({ name: "admin.users.reset_password", ownerOnly: true, schema: z.object({ adminId: idField }) }, async ({ admin, db, audit }, input) => {
  if (input.adminId === admin.id) throw new AppError("Change your own password from My account.");
  return db(async (tx) => {
    const result = await resetAdminPassword(tx, input.adminId);
    await audit(tx, { action: "ADMIN_PASSWORD_RESET", targetType: "admin", targetId: input.adminId });
    return result;
  });
});

/** Turns off another admin's two-step sign-in (lost phone). */
export const resetAdminMfaAction = adminAction({ name: "admin.users.reset_mfa", ownerOnly: true, schema: z.object({ adminId: idField }) }, async ({ admin, db, audit }, input) => {
  if (input.adminId === admin.id) throw new AppError("Turn your own two-step sign-in off from My account.");
  await db(async (tx) => {
    await resetAdminMfa(tx, input.adminId);
    await audit(tx, { action: "ADMIN_MFA_RESET", targetType: "admin", targetId: input.adminId });
  });
});

// ---------------------------------------------------------------------------
// My account: profile and two-step sign-in
// ---------------------------------------------------------------------------

const currentPassword = z.string({ message: "Enter your password" }).min(1, "Enter your password").max(200);

/** Counted outside the transaction: a wrong password rolls that back. */
async function passwordTries(adminId: string) {
  const { allowed } = await withAppConnection((conn) => rateLimit(conn, `password-confirm:admin:${adminId}`, { limit: 5, windowMs: 15 * 60_000 }));
  if (!allowed) throw new AppError("Too many attempts. Wait 15 minutes and try again.");
}

export const confirmAdminPasswordAction = adminAction(
  { name: "admin.account.confirmPassword", allowReadOnly: true, schema: z.object({ currentPassword }) },
  async ({ admin, db, audit }, input) => {
    await passwordTries(admin.id);
    try {
      await db((tx) => checkAdminPassword(tx, admin.id, input.currentPassword));
    } catch (error) {
      await db((tx) => audit(tx, { action: "PASSWORD_CONFIRM_FAILED", targetType: "admin", targetId: admin.id, outcome: "denied" }));
      throw error;
    }
    return { confirmed: true };
  },
);

export const updateOwnProfileAction = adminAction(
  { name: "admin.account.profile", allowReadOnly: true, schema: z.object({ currentPassword, name: requiredText(200, "Name"), email: emailField }) },
  async ({ admin, db, audit }, input) => {
    await passwordTries(admin.id);
    const result = await db(async (tx) => {
      const r = await updateOwnProfile(tx, admin.id, input);
      await audit(tx, { action: "ADMIN_PROFILE_UPDATED", targetType: "admin", targetId: admin.id, details: { emailChanged: r.emailChanged } });
      return r;
    });
    // A new email ends the other sessions; keep this one.
    if (result.emailChanged) await updateAdminSession({ sv: result.sessionVersion, proof: sessionProof(process.env.ADMIN_AUTH_SECRET, admin.id, result.sessionVersion) });
    return { emailChanged: result.emailChanged };
  },
);

const codeField = z.object({ code: z.string({ message: "Enter the code" }).trim().min(6, "Enter the 6-digit code").max(20) });

export const beginAdminMfaSetupAction = adminAction({ name: "admin.account.begin_two_step", allowReadOnly: true, schema: z.object({}) }, async ({ admin, db }) => db((tx) => beginAdminMfaSetup(tx, admin.id)));

export const finishAdminMfaSetupAction = adminAction({ name: "admin.account.finish_two_step", allowReadOnly: true, schema: codeField }, async ({ admin, db, audit }, input) =>
  db(async (tx) => {
    const result = await finishAdminMfaSetup(tx, admin.id, input.code);
    await audit(tx, { action: "MFA_ENABLED", targetType: "admin", targetId: admin.id });
    return result;
  }),
);

export const newAdminRecoveryCodesAction = adminAction({ name: "admin.account.recovery_codes", allowReadOnly: true, schema: codeField }, async ({ admin, db, audit }, input) =>
  db(async (tx) => {
    const result = await newAdminRecoveryCodes(tx, admin.id, input.code);
    await audit(tx, { action: "MFA_RECOVERY_CODES_RENEWED", targetType: "admin", targetId: admin.id });
    return result;
  }),
);

export const turnOffAdminMfaAction = adminAction({ name: "admin.account.turn_off_two_step", allowReadOnly: true, schema: codeField }, async ({ admin, db, audit }, input) =>
  db(async (tx) => {
    await turnOffAdminMfa(tx, admin.id, input.code);
    await audit(tx, { action: "MFA_DISABLED", targetType: "admin", targetId: admin.id });
  }),
);

// ---------------------------------------------------------------------------
// Forgot password (before sign-in)
// ---------------------------------------------------------------------------

/** Public: emails a reset link if the address belongs to an active admin. The reply is the same either way. */
export async function requestAdminPasswordResetAction(formData: FormData): Promise<ActionResult> {
  const parsed = z.object({ email: emailField }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail("Enter your email address.", { email: "Enter a valid email address" });
  try {
    await requestAdminPasswordReset({ email: parsed.data.email, origin: await appOrigin(), meta: await getRequestMeta() });
  } catch (error) {
    if (error instanceof AppError) return fail(error.message);
    throw error;
  }
  return ok();
}

const resetSchema = z
  .object({ token: z.string().max(100), newPassword: passwordField(STAFF_PASSWORD_MIN), confirmPassword: z.string({ message: "Confirm the new password" }) })
  .refine((v) => v.newPassword === v.confirmPassword, { message: "Passwords do not match", path: ["confirmPassword"] });

/** Public: sets a new password from a reset link (once, within 30 minutes). */
export async function completeAdminPasswordResetAction(formData: FormData): Promise<ActionResult> {
  const parsed = resetSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0] ?? "newPassword")] ??= issue.message;
    return fail("Check the highlighted fields.", fieldErrors);
  }
  try {
    await completeAdminPasswordReset({ token: parsed.data.token, newPassword: parsed.data.newPassword, meta: await getRequestMeta() });
  } catch (error) {
    if (error instanceof AppError) return fail(error.message);
    throw error;
  }
  return ok();
}
