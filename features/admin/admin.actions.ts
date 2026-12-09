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
import { checkbox, emailField, idField, passwordChangeSchema, requiredText, stringList } from "@/lib/validation";
import { changeAdminPassword, createAdmin, resetAdminPassword, setAdminStatus, updateAdmin } from "./admins.service";
import { CLUB_SELECTION_COOKIE } from "./club-selection";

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
      if (error.code === "org_suspended") return fail("Your organisation's account is suspended. Please contact NuvaLyf support.");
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
});

export const createAdminAction = adminAction({ name: "admin.users.create", ownerOnly: true, schema: adminSchema }, async ({ admin, db, audit }, input) => {
  assertClubs(admin, input.clubIds);
  return db(async (tx) => {
    const created = await createAdmin(tx, admin.organizationId, input, admin.id);
    await audit(tx, { action: "ADMIN_CREATED", targetType: "admin", targetId: created.id, details: { isOwner: input.isOwner, allClubs: input.allClubs, clubs: input.clubIds.length } });
    return { oneTimePassword: created.oneTimePassword, email: input.email };
  });
});

export const updateAdminAction = adminAction({ name: "admin.users.update", ownerOnly: true, schema: adminSchema.extend({ adminId: idField }) }, async ({ admin, db, audit }, input) => {
  assertClubs(admin, input.clubIds);
  const { adminId, ...fields } = input;
  await db(async (tx) => {
    await updateAdmin(tx, admin.organizationId, adminId, fields);
    await audit(tx, { action: "ADMIN_UPDATED", targetType: "admin", targetId: adminId, details: { isOwner: fields.isOwner, allClubs: fields.allClubs, clubs: fields.clubIds.length } });
  });
});

export const setAdminStatusAction = adminAction(
  { name: "admin.users.status", ownerOnly: true, schema: z.object({ adminId: idField, status: z.enum(["active", "disabled"]) }) },
  async ({ admin, db, audit }, input) => {
    if (input.adminId === admin.id) throw new AppError("You cannot disable your own account.");
    await db(async (tx) => {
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
