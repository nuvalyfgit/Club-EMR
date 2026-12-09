import "server-only";

// Console operators confirm their email address once, at their first sign-in.
// Same rules as clinic staff (features/auth/email-code-rules.ts), with the
// console's own secret.
import { eq } from "drizzle-orm";
import type { Queryable, Tx } from "@/lib/db";
import { operators } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { maskEmail } from "@/lib/email/config";
import { sendEmail } from "@/lib/email/mailer";
import { rateLimit } from "@/lib/rate-limit";
import { EMAIL_CODE_MESSAGES, checkEmailCode, issueEmailCode, resendWait, verificationEmail } from "@/features/auth/email-code-rules";
import type { ConfirmCodeResult, SendCodeResult } from "@/features/auth/email-verification.service";

function secret(): string {
  const value = process.env.PLATFORM_AUTH_SECRET;
  if (!value) throw new Error("PLATFORM_AUTH_SECRET is not set");
  return value;
}

export async function sendOperatorEmailCode(db: Queryable, operatorId: string, now = new Date()): Promise<SendCodeResult> {
  const [operator] = await db
    .select({ email: operators.email, emailVerifiedAt: operators.emailVerifiedAt, emailCodeSentAt: operators.emailCodeSentAt })
    .from(operators)
    .where(eq(operators.id, operatorId))
    .limit(1);
  if (!operator) throw new AppError("Operator not found.");
  const to = maskEmail(operator.email);
  if (operator.emailVerifiedAt) return { status: "verified", to, waitSeconds: 0 };
  const wait = resendWait(operator, now);
  if (wait > 0) return { status: "wait", to, waitSeconds: wait };

  const { allowed } = await rateLimit(db, `email-code:platform:${operatorId}`, { limit: 8, windowMs: 60 * 60_000 });
  if (!allowed) throw new AppError("Too many codes sent in the last hour. Try again later.");

  const { code, update } = issueEmailCode(secret(), operatorId, now);
  try {
    await sendEmail({ to: operator.email, ...verificationEmail(code, "the NuvaLyf operations console") });
  } catch {
    throw new AppError(`The email to ${to} could not be sent. Try again in a minute, or check the server's email settings.`);
  }
  // Stored only once sent, so a failed send leaves no code behind.
  await db.update(operators).set(update).where(eq(operators.id, operatorId));
  return { status: "sent", to, waitSeconds: 0 };
}

export async function confirmOperatorEmailCode(db: Queryable, operatorId: string, code: string, now = new Date()): Promise<ConfirmCodeResult> {
  // Locked, so two guesses at once both count.
  return db.transaction((tx) => confirmLocked(tx, operatorId, code, now));
}

async function confirmLocked(db: Tx, operatorId: string, code: string, now: Date): Promise<ConfirmCodeResult> {
  const [row] = await db
    .select({
      emailVerifiedAt: operators.emailVerifiedAt,
      emailCodeHash: operators.emailCodeHash,
      emailCodeExpiresAt: operators.emailCodeExpiresAt,
      emailCodeSentAt: operators.emailCodeSentAt,
      emailCodeAttempts: operators.emailCodeAttempts,
    })
    .from(operators)
    .where(eq(operators.id, operatorId))
    .for("update")
    .limit(1);
  if (!row) throw new AppError("Operator not found.");
  if (row.emailVerifiedAt) return { verified: true };
  const check = checkEmailCode(secret(), operatorId, row, code, now);
  if (check.update) await db.update(operators).set({ ...check.update, updatedAt: now }).where(eq(operators.id, operatorId));
  if (check.result === "verified") return { verified: true };
  const message = check.result === "wrong" ? `${EMAIL_CODE_MESSAGES.wrong} ${check.attemptsLeft} ${check.attemptsLeft === 1 ? "try" : "tries"} left.` : EMAIL_CODE_MESSAGES[check.result];
  return { verified: false, message };
}
