import "server-only";

// Two-step sign-in for Admin panel users (head office). Sign-in already
// checks the code (admin-login.service.ts); this is setting it up, new
// recovery codes and switching it off. Runs in the admin's organisation scope.
import { eq } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { admins } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { otpauthQr } from "@/lib/auth/totp-qr";
import { confirmEnrollment, disableOwn, regenerateRecoveryCodes, startEnrollment, type MfaRow } from "@/features/auth/mfa";

async function row(tx: Tx, id: string): Promise<MfaRow & { email: string; isOwner: boolean }> {
  const [admin] = await tx
    .select({ email: admins.email, isOwner: admins.isOwner, mfaSecret: admins.mfaSecret, mfaPendingSecret: admins.mfaPendingSecret, mfaEnabledAt: admins.mfaEnabledAt, mfaLastStep: admins.mfaLastStep, mfaRecoveryHashes: admins.mfaRecoveryHashes })
    .from(admins)
    .where(eq(admins.id, id))
    .limit(1);
  if (!admin) throw new AppError("Account not found.");
  return admin;
}

export async function adminMfaStatus(tx: Tx, id: string) {
  const r = await row(tx, id);
  return { enabled: Boolean(r.mfaEnabledAt), enabledAt: r.mfaEnabledAt, recoveryLeft: r.mfaRecoveryHashes.length };
}

export async function beginAdminMfaSetup(tx: Tx, id: string) {
  const r = await row(tx, id);
  if (r.mfaEnabledAt) throw new AppError("Two-step sign-in is already on.");
  const { secret, uri, update } = startEnrollment(r.email);
  await tx.update(admins).set({ ...update, updatedAt: new Date() }).where(eq(admins.id, id));
  return { secret, uri, qr: await otpauthQr(uri) };
}

export async function finishAdminMfaSetup(tx: Tx, id: string, code: string, now = new Date()) {
  const r = await row(tx, id);
  if (r.mfaEnabledAt) throw new AppError("Two-step sign-in is already on.");
  const { recoveryCodes, update } = confirmEnrollment(r, code, now);
  await tx.update(admins).set({ ...update, updatedAt: now }).where(eq(admins.id, id));
  return { recoveryCodes };
}

export async function newAdminRecoveryCodes(tx: Tx, id: string, code: string, now = new Date()) {
  const { recoveryCodes, update } = regenerateRecoveryCodes(await row(tx, id), code, now);
  await tx.update(admins).set({ ...update, updatedAt: now }).where(eq(admins.id, id));
  return { recoveryCodes };
}

/** The admin switches their own two-step sign-in off; needs a current code. */
export async function turnOffAdminMfa(tx: Tx, id: string, code: string, now = new Date()) {
  const update = disableOwn(await row(tx, id), code, now, false);
  await tx.update(admins).set({ ...update, updatedAt: now }).where(eq(admins.id, id));
}
