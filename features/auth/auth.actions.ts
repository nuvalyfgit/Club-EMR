"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { AuthError, CredentialsSignin } from "next-auth";
import { clinicSignIn, clinicSignOut, updateClinicSession } from "@/lib/auth/clinic-auth";
import { sessionProof } from "@/lib/auth/session-proof";
import { withAppConnection } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { AppError } from "@/lib/errors";
import { clinicAction } from "@/lib/auth/actions";
import { fail, ok, type ActionResult } from "@/lib/action-result";
import { STAFF_PASSWORD_MIN } from "@/lib/auth/passwords";
import { emailField, nameField, optionalPhone, passwordChangeSchema } from "@/lib/validation";
import { changeOwnPassword, checkOwnPassword, updateOwnStaffProfile } from "./account.service";
import { beginMfaSetup, finishMfaSetup, newMfaRecoveryCodes, turnOffMfa } from "./mfa.service";
import { clinicMfaRequired } from "./mfa";
import { confirmStaffEmailCode, sendStaffEmailCode } from "./email-verification.service";

const signInSchema = z.object({
  clinicCode: z.string().trim().min(1, "Enter your club code"),
  email: z.string().trim().min(1, "Enter your email"),
  password: z.string().min(1, "Enter your password"),
  code: z.string().trim().max(20).optional(),
  /** "Don't ask again on this computer today" checkbox. */
  remember: z.literal("on").optional(),
});

const REFUSALS: Record<string, string> = {
  rate_limited: "Too many sign-in attempts. Wait 15 minutes and try again.",
  clinic_suspended: "This club's account is suspended. Contact your head office.",
  account_disabled: "Your account is disabled. Contact your head office.",
};

/** The form shows the code box when it sees a "code" field error. */
const MFA_PROMPTS: Record<string, string> = {
  mfa_required: "Enter the 6-digit code from your authenticator app.",
  mfa_invalid: "That code is not right. Enter the newest code, or one of your recovery codes.",
};

export async function clinicSignInAction(formData: FormData): Promise<ActionResult> {
  const parsed = signInSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Enter your sign-in details.");

  try {
    await clinicSignIn("clinic", { ...parsed.data, redirect: false });
  } catch (error) {
    if (error instanceof CredentialsSignin) {
      if (MFA_PROMPTS[error.code]) return fail(MFA_PROMPTS[error.code], { code: MFA_PROMPTS[error.code] });
      return fail(REFUSALS[error.code] ?? "Incorrect club code, email or password.");
    }
    if (error instanceof AuthError) return fail("Incorrect club code, email or password.");
    throw error;
  }
  return ok();
}

const codeField = z.object({ code: z.string({ message: "Enter the code" }).trim().min(6, "Enter the 6-digit code").max(20) });

export const beginMfaSetupAction = clinicAction(
  { name: "account.beginTwoStep", permission: null, schema: z.object({}), allowPendingMfa: true },
  async ({ session, db }) => db((tx) => beginMfaSetup(tx, session.userId)),
);

export const finishMfaSetupAction = clinicAction(
  { name: "account.finishTwoStep", permission: null, schema: codeField, allowPendingMfa: true },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const result = await finishMfaSetup(tx, session.userId, input.code);
      await audit(tx, { action: "MFA_ENABLED", targetType: "user", targetId: session.userId });
      return result;
    }),
);

export const newMfaRecoveryCodesAction = clinicAction(
  { name: "account.newRecoveryCodes", permission: null, schema: codeField },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const result = await newMfaRecoveryCodes(tx, session.userId, input.code);
      await audit(tx, { action: "MFA_RECOVERY_CODES_RENEWED", targetType: "user", targetId: session.userId });
      return result;
    }),
);

export const turnOffMfaAction = clinicAction(
  { name: "account.turnOffTwoStep", permission: null, schema: codeField },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await turnOffMfa(tx, session.userId, input.code, clinicMfaRequired(session.roleKeys));
      await audit(tx, { action: "MFA_DISABLED", targetType: "user", targetId: session.userId, severity: "warning" });
    }),
);

// --- Confirming the email address (once, at first sign-in) -------------------

export const sendEmailCodeAction = clinicAction(
  { name: "account.sendEmailCode", permission: null, schema: z.object({}), allowPendingEmail: true },
  async ({ session, db, audit }) =>
    db(async (tx) => {
      const result = await sendStaffEmailCode(tx, session.clinicId, session.userId);
      if (result.status === "sent") await audit(tx, { action: "EMAIL_CODE_SENT", targetType: "user", targetId: session.userId });
      return result;
    }),
);

export const confirmEmailCodeAction = clinicAction(
  { name: "account.confirmEmail", permission: null, schema: codeField, allowPendingEmail: true },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const result = await confirmStaffEmailCode(tx, session.userId, input.code);
      await audit(
        tx,
        result.verified
          ? { action: "EMAIL_VERIFIED", targetType: "user", targetId: session.userId }
          : { action: "EMAIL_CODE_FAILED", targetType: "user", targetId: session.userId, outcome: "denied", severity: "warning" },
      );
      return result;
    }),
);

export async function clinicSignOutAction() {
  await clinicSignOut({ redirect: false });
  redirect("/login");
}

// --- Editing your own profile (after confirming the password) ----------------

const currentPassword = z.string({ message: "Enter your password" }).min(1, "Enter your password").max(200);

/** Counted outside the transaction: a wrong password rolls that back. */
async function passwordTries(userId: string) {
  const { allowed } = await withAppConnection((conn) => rateLimit(conn, `password-confirm:clinic:${userId}`, { limit: 5, windowMs: 15 * 60_000 }));
  if (!allowed) throw new AppError("Too many attempts. Wait 15 minutes and try again.");
}

export const confirmOwnPasswordAction = clinicAction(
  { name: "account.confirmPassword", permission: null, schema: z.object({ currentPassword }) },
  async ({ session, db, audit }, input) => {
    await passwordTries(session.userId);
    try {
      await db((tx) => checkOwnPassword(tx, session.userId, input.currentPassword));
    } catch (error) {
      await db((tx) => audit(tx, { action: "PASSWORD_CONFIRM_FAILED", targetType: "user", targetId: session.userId, outcome: "denied", severity: "warning" }));
      throw error;
    }
    return { confirmed: true };
  },
);

export const updateOwnProfileAction = clinicAction(
  {
    name: "account.updateProfile",
    permission: null,
    schema: z.object({ currentPassword, firstName: nameField, lastName: nameField, phone: optionalPhone, email: emailField }),
  },
  async ({ session, db, audit }, input) => {
    await passwordTries(session.userId);
    const result = await db(async (tx) => {
      const r = await updateOwnStaffProfile(tx, { userId: session.userId, currentPassword: input.currentPassword, firstName: input.firstName, lastName: input.lastName, phone: input.phone ?? null, email: input.email });
      if (r.changed.length) await audit(tx, { action: "PROFILE_UPDATED", targetType: "user", targetId: session.userId, details: { changed: r.changed } });
      return r;
    });
    // A new email ends the other sessions; this one continues.
    if (result.emailChanged) await updateClinicSession({ sv: result.sessionVersion, proof: sessionProof(process.env.AUTH_SECRET, session.userId, result.sessionVersion) });
    return { changed: result.changed, emailChanged: result.emailChanged };
  },
);

export const changeOwnPasswordAction = clinicAction(
  {
    name: "account.changePassword",
    permission: null,
    schema: passwordChangeSchema(STAFF_PASSWORD_MIN),
    allowPendingPasswordChange: true,
  },
  async ({ session, db, audit }, input) => {
    // Counted outside the transaction: a wrong password rolls that back.
    const { allowed } = await withAppConnection((conn) => rateLimit(conn, `password-change:clinic:${session.userId}`, { limit: 5, windowMs: 15 * 60_000 }));
    if (!allowed) throw new AppError("Too many attempts. Wait 15 minutes and try again.");
    const sessionVersion = await db(async (tx) => {
      const sv = await changeOwnPassword(tx, {
        userId: session.userId,
        currentPassword: input.currentPassword,
        newPassword: input.newPassword,
      });
      await audit(tx, { action: "PASSWORD_CHANGED", targetType: "user", targetId: session.userId });
      return sv;
    });
    // Other sessions end; this one continues on the new version.
    await updateClinicSession({ sv: sessionVersion, proof: sessionProof(process.env.AUTH_SECRET, session.userId, sessionVersion) });
    return { home: session.home };
  },
);
