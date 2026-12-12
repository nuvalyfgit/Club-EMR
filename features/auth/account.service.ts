import "server-only";

import { eq, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { AppError, isUniqueViolation } from "@/lib/errors";
import { hashPassword, verifyPassword } from "@/lib/auth/passwords";
import { EMAIL_CODE_CLEARED } from "./email-code-rules";

const WRONG_PASSWORD = "That password is not right.";

/** Asked before a staff member edits their own profile. Throws when the password is wrong. */
export async function checkOwnPassword(tx: Tx, userId: string, password: string): Promise<void> {
  const [user] = await tx.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new AppError("Account not found.");
  if (!(await verifyPassword(user.passwordHash, password))) throw new AppError(WRONG_PASSWORD, { currentPassword: WRONG_PASSWORD });
}

/**
 * A staff member's own name, mobile and email, saved only with their current
 * password. A new email is confirmed again with a code (when email is set up)
 * and ends their other sessions; the new session version is returned so this
 * one can continue.
 */
export async function updateOwnStaffProfile(
  tx: Tx,
  input: { userId: string; currentPassword: string; firstName: string; lastName: string; phone: string | null; email: string },
): Promise<{ changed: string[]; emailChanged: boolean; sessionVersion: number }> {
  const [user] = await tx.select().from(users).where(eq(users.id, input.userId)).for("update").limit(1);
  if (!user) throw new AppError("Account not found.");
  if (!(await verifyPassword(user.passwordHash, input.currentPassword))) throw new AppError(WRONG_PASSWORD, { currentPassword: WRONG_PASSWORD });

  const email = input.email.trim().toLowerCase();
  const next = { firstName: input.firstName.trim(), lastName: input.lastName.trim(), phone: input.phone?.trim() || null, email };
  const changed = (Object.keys(next) as (keyof typeof next)[]).filter((k) => (k === "email" ? email !== user.email.toLowerCase() : (next[k] ?? null) !== (user[k] ?? null)));
  const emailChanged = changed.includes("email");
  if (changed.length === 0) return { changed, emailChanged, sessionVersion: user.sessionVersion };
  try {
    const [row] = await tx
      .update(users)
      .set({
        ...next,
        // A new address is confirmed again, and the other devices sign in again with it.
        ...(emailChanged ? { emailVerifiedAt: null, ...EMAIL_CODE_CLEARED, sessionVersion: sql`${users.sessionVersion} + 1` } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, input.userId))
      .returning({ sv: users.sessionVersion });
    return { changed, emailChanged, sessionVersion: row.sv };
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("Another staff account at this club already uses this email.", { email: "Already in use" });
    throw error;
  }
}

/**
 * Changes a staff member's own password. Ends their other sessions and returns
 * the new session version so the current session can continue.
 */
export async function changeOwnPassword(
  tx: Tx,
  input: { userId: string; currentPassword: string; newPassword: string },
): Promise<number> {
  const [user] = await tx.select().from(users).where(eq(users.id, input.userId)).limit(1);
  if (!user) throw new AppError("Account not found.");
  if (!(await verifyPassword(user.passwordHash, input.currentPassword))) {
    throw new AppError("Your current password is incorrect.");
  }
  if (input.currentPassword === input.newPassword) {
    throw new AppError("Choose a password different from the current one.");
  }
  if (input.newPassword.toLowerCase().includes(user.email.split("@")[0].toLowerCase())) {
    throw new AppError("Don't use your email name in your password.");
  }

  const [row] = await tx
    .update(users)
    .set({
      passwordHash: await hashPassword(input.newPassword),
      mustChangePassword: false,
      passwordChangedAt: new Date(),
      sessionVersion: sql`${users.sessionVersion} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(users.id, input.userId))
    .returning({ sv: users.sessionVersion });

  return row.sv;
}
