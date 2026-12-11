import "server-only";

// "Forgot password" for Admin panel users. The link is opened before anyone is
// signed in, so it lives in sys.admin_password_resets: only the SHA-256 of the
// token is kept, a link works once, for 30 minutes, and asking for a new link
// cancels the old ones. The reply never says whether the email exists.
import { createHash, randomBytes } from "crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { withAppConnection, withOrg, type Tx } from "@/lib/db";
import { adminPasswordResets, admins, organizations } from "@/lib/db/schema";
import { recordOrgAudit } from "@/lib/audit";
import { hashPassword } from "@/lib/auth/passwords";
import { sendEmail } from "@/lib/email/mailer";
import { emailEnabled } from "@/lib/email/config";
import { rateLimit } from "@/lib/rate-limit";
import { AppError } from "@/lib/errors";
import type { RequestMeta } from "@/lib/request";

export const RESET_LINK_MINUTES = 30;

export function hashResetToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** A token is 32 random bytes, base64url (43 characters). */
export function isResetTokenShape(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}

export function resetEmail(link: string, name: string): { subject: string; text: string; html: string } {
  const safeName = name.replace(/[<>&"]/g, "");
  const text = `Hello ${safeName},\n\nSomeone asked to reset the password of your NuvaLyf Admin account. To choose a new password, open this link within ${RESET_LINK_MINUTES} minutes:\n\n${link}\n\nIf it was not you, ignore this email: your password stays the same.\n\nNuvaLyf`;
  const html = `<p>Hello ${safeName},</p><p>Someone asked to reset the password of your NuvaLyf Admin account. To choose a new password, open this link within ${RESET_LINK_MINUTES} minutes:</p><p><a href="${link}">Choose a new password</a></p><p>If it was not you, ignore this email: your password stays the same.</p><p>NuvaLyf</p>`;
  return { subject: "Reset your NuvaLyf Admin password", text, html };
}

/**
 * Sends a reset link when the email belongs to an active admin of an active
 * organisation. Always resolves the same way for the caller.
 */
export async function requestAdminPasswordReset(input: { email: string; origin: string; meta: RequestMeta }): Promise<void> {
  const email = input.email.trim().toLowerCase();
  if (!emailEnabled()) throw new AppError("Email is not set up for this site. Ask your organisation's owner to issue a new password.");
  const found = await withAppConnection(async (db) => {
    const byEmail = await rateLimit(db, `admin-reset:${email}`, { limit: 3, windowMs: 60 * 60_000 });
    const byIp = await rateLimit(db, `admin-reset-ip:${input.meta.ipAddress ?? "unknown"}`, { limit: 20, windowMs: 60 * 60_000 });
    if (!byEmail.allowed || !byIp.allowed) return "limited" as const;
    const rows = await db.execute<{ admin_id: string; organization_id: string }>(sql`select * from org.find_admin_for_login(${email})`);
    return rows[0] ?? null;
  });
  if (found === "limited") throw new AppError("Too many requests. Wait an hour and try again.");
  if (!found) return;

  const token = randomBytes(32).toString("base64url");
  const sent = await withOrg({ organizationId: found.organization_id }, async (tx) => {
    const [admin] = await tx.select({ id: admins.id, name: admins.name, email: admins.email, status: admins.status }).from(admins).where(eq(admins.id, found.admin_id)).limit(1);
    const [org] = await tx.select({ status: organizations.status }).from(organizations).where(eq(organizations.id, found.organization_id)).limit(1);
    if (!admin || admin.status !== "active" || org?.status !== "active") return null;
    // Older links stop working.
    await tx.update(adminPasswordResets).set({ usedAt: new Date() }).where(and(eq(adminPasswordResets.adminId, admin.id), isNull(adminPasswordResets.usedAt)));
    await tx.insert(adminPasswordResets).values({ organizationId: found.organization_id, adminId: admin.id, tokenHash: hashResetToken(token), expiresAt: new Date(Date.now() + RESET_LINK_MINUTES * 60_000) });
    await recordOrgAudit(tx, { organizationId: found.organization_id, adminId: admin.id, action: "ADMIN_PASSWORD_RESET_REQUESTED", targetType: "admin", targetId: admin.id, meta: input.meta });
    return admin;
  });
  if (!sent) return;
  try {
    await sendEmail({ to: sent.email, ...resetEmail(`${input.origin}/admin/reset-password/${token}`, sent.name) });
  } catch {
    throw new AppError("The email could not be sent. Try again in a few minutes.");
  }
}

/** Whether a reset link can still be used (for the page, before the form). */
export async function resetLinkUsable(token: string): Promise<boolean> {
  if (!isResetTokenShape(token)) return false;
  return withAppConnection(async (db) => {
    const [row] = await db
      .select({ id: adminPasswordResets.id })
      .from(adminPasswordResets)
      .where(and(eq(adminPasswordResets.tokenHash, hashResetToken(token)), isNull(adminPasswordResets.usedAt), gt(adminPasswordResets.expiresAt, new Date())))
      .limit(1);
    return Boolean(row);
  });
}

/** Sets the new password from a reset link: once, within the time limit. Signs out every session. */
export async function completeAdminPasswordReset(input: { token: string; newPassword: string; meta: RequestMeta }): Promise<void> {
  const invalid = new AppError("This link has expired or was already used. Ask for a new one.");
  if (!isResetTokenShape(input.token)) throw invalid;
  const { allowed } = await withAppConnection((db) => rateLimit(db, `admin-reset-use-ip:${input.meta.ipAddress ?? "unknown"}`, { limit: 20, windowMs: 15 * 60_000 }));
  if (!allowed) throw new AppError("Too many attempts. Wait 15 minutes and try again.");
  const passwordHash = await hashPassword(input.newPassword);
  const claimed = await withAppConnection(async (db) => {
    // Claiming the row and checking it are one statement: a link cannot be used twice.
    const [row] = await db
      .update(adminPasswordResets)
      .set({ usedAt: new Date() })
      .where(and(eq(adminPasswordResets.tokenHash, hashResetToken(input.token)), isNull(adminPasswordResets.usedAt), gt(adminPasswordResets.expiresAt, new Date())))
      .returning({ adminId: adminPasswordResets.adminId, organizationId: adminPasswordResets.organizationId });
    return row ?? null;
  });
  if (!claimed) throw invalid;
  await withOrg({ organizationId: claimed.organizationId }, async (tx) => {
    const [admin] = await tx
      .update(admins)
      .set({ passwordHash, mustChangePassword: false, sessionVersion: sql`${admins.sessionVersion} + 1`, updatedAt: new Date() })
      .where(and(eq(admins.id, claimed.adminId), eq(admins.status, "active")))
      .returning({ id: admins.id });
    if (!admin) throw invalid;
    await recordOrgAudit(tx, { organizationId: claimed.organizationId, adminId: admin.id, action: "ADMIN_PASSWORD_RESET_COMPLETED", targetType: "admin", targetId: admin.id, meta: input.meta });
  });
}

/**
 * SA-4 (for the invite email): a one-time "choose your password" link for a
 * new admin, made inside the caller's transaction (any older link stops
 * working). The page at /admin/reset-password/<token> completes it. Returns
 * the raw token; only its hash is stored.
 */
export async function issueAdminPasswordToken(tx: Tx, input: { organizationId: string; adminId: string; validMinutes?: number }): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const minutes = Math.min(Math.max(input.validMinutes ?? 72 * 60, 5), 7 * 24 * 60);
  await tx.update(adminPasswordResets).set({ usedAt: new Date() }).where(and(eq(adminPasswordResets.adminId, input.adminId), isNull(adminPasswordResets.usedAt)));
  await tx.insert(adminPasswordResets).values({ organizationId: input.organizationId, adminId: input.adminId, tokenHash: hashResetToken(token), expiresAt: new Date(Date.now() + minutes * 60_000) });
  return token;
}
