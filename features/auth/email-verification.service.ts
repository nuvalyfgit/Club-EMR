import "server-only";

// Clinic staff confirm their email address once, at their first sign-in (and
// again after an administrator changes it). See email-code-rules.ts.
import { eq } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { clinicSettings, users } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { maskEmail } from "@/lib/email/config";
import { sendEmail } from "@/lib/email/mailer";
import { rateLimit } from "@/lib/rate-limit";
import { EMAIL_CODE_MESSAGES, checkEmailCode, issueEmailCode, resendWait, verificationEmail } from "./email-code-rules";

/** Codes are bound to this deployment's clinic secret. */
function secret(): string {
  const value = process.env.AUTH_SECRET;
  if (!value) throw new Error("AUTH_SECRET is not set");
  return value;
}

export type SendCodeResult = { status: "sent" | "wait" | "verified"; to: string; waitSeconds: number };

export async function sendStaffEmailCode(tx: Tx, clinicId: string, userId: string, now = new Date()): Promise<SendCodeResult> {
  const [user] = await tx
    .select({ email: users.email, emailVerifiedAt: users.emailVerifiedAt, emailCodeSentAt: users.emailCodeSentAt })
    .from(users)
    .where(eq(users.id, userId))
    .for("update")
    .limit(1);
  if (!user) throw new AppError("Account not found.");
  const to = maskEmail(user.email);
  if (user.emailVerifiedAt) return { status: "verified", to, waitSeconds: 0 };
  const wait = resendWait(user, now);
  if (wait > 0) return { status: "wait", to, waitSeconds: wait };

  const { allowed } = await rateLimit(tx, `email-code:clinic:${userId}`, { limit: 8, windowMs: 60 * 60_000 });
  if (!allowed) throw new AppError("Too many codes sent in the last hour. Try again later, or ask your administrator to check your email address.");

  const [settings] = await tx.select({ name: clinicSettings.displayName }).from(clinicSettings).where(eq(clinicSettings.clinicId, clinicId)).limit(1);
  const { code, update } = issueEmailCode(secret(), userId, now);
  await tx.update(users).set(update).where(eq(users.id, userId));
  try {
    await sendEmail({ to: user.email, ...verificationEmail(code, settings?.name ?? "your clinic") });
  } catch {
    // Throwing rolls the new code back: nothing is stored that was not sent.
    throw new AppError(`The email to ${to} could not be sent. Try again in a minute, or ask your administrator to check the address.`);
  }
  return { status: "sent", to, waitSeconds: 0 };
}

export type ConfirmCodeResult = { verified: true } | { verified: false; message: string };

/** Saves the outcome either way, so wrong attempts count. Never throws for a wrong code. */
export async function confirmStaffEmailCode(tx: Tx, userId: string, code: string, now = new Date()): Promise<ConfirmCodeResult> {
  const [row] = await tx
    .select({
      emailVerifiedAt: users.emailVerifiedAt,
      emailCodeHash: users.emailCodeHash,
      emailCodeExpiresAt: users.emailCodeExpiresAt,
      emailCodeSentAt: users.emailCodeSentAt,
      emailCodeAttempts: users.emailCodeAttempts,
    })
    .from(users)
    .where(eq(users.id, userId))
    .for("update")
    .limit(1);
  if (!row) throw new AppError("Account not found.");
  if (row.emailVerifiedAt) return { verified: true };
  const check = checkEmailCode(secret(), userId, row, code, now);
  if (check.update) await tx.update(users).set({ ...check.update, updatedAt: now }).where(eq(users.id, userId));
  if (check.result === "verified") return { verified: true };
  const message = check.result === "wrong" ? `${EMAIL_CODE_MESSAGES.wrong} ${check.attemptsLeft} ${check.attemptsLeft === 1 ? "try" : "tries"} left.` : EMAIL_CODE_MESSAGES[check.result];
  return { verified: false, message };
}
