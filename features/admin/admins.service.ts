import "server-only";

// Admin panel users (the client's head office): own password, other admins
// (owner only), and which clubs each admin may open.
import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { adminClubs, admins } from "@/lib/db/schema";
import { generateOneTimePassword, hashPassword, verifyPassword } from "@/lib/auth/passwords";
import { AppError, isUniqueViolation } from "@/lib/errors";
import { cleanAdminPermissions, type AdminPermission } from "@/lib/access/admin-permissions";

export async function changeAdminPassword(tx: Tx, input: { id: string; currentPassword: string; newPassword: string }): Promise<number> {
  const [admin] = await tx.select().from(admins).where(eq(admins.id, input.id)).limit(1);
  if (!admin) throw new AppError("Account not found.");
  if (!(await verifyPassword(admin.passwordHash, input.currentPassword))) throw new AppError("Your current password is incorrect.");
  if (input.currentPassword === input.newPassword) throw new AppError("Choose a password different from the current one.");
  const [row] = await tx
    .update(admins)
    .set({ passwordHash: await hashPassword(input.newPassword), mustChangePassword: false, sessionVersion: sql`${admins.sessionVersion} + 1`, updatedAt: new Date() })
    .where(eq(admins.id, input.id))
    .returning({ sv: admins.sessionVersion });
  return row.sv;
}

export type AdminRow = { id: string; name: string; email: string; status: string; isOwner: boolean; allClubs: boolean; canViewNutrition: boolean; lastLoginAt: Date | null; clubIds: string[]; mfa: boolean; permissions: AdminPermission[] };

export async function listAdmins(tx: Tx): Promise<AdminRow[]> {
  const rows = await tx.select().from(admins).orderBy(asc(admins.name));
  const links = await tx.select().from(adminClubs);
  return rows.map((a) => ({
    id: a.id,
    name: a.name,
    email: a.email,
    status: a.status,
    isOwner: a.isOwner,
    allClubs: a.allClubs,
    canViewNutrition: a.canViewNutrition,
    lastLoginAt: a.lastLoginAt,
    mfa: Boolean(a.mfaEnabledAt),
    clubIds: links.filter((l) => l.adminId === a.id).map((l) => l.clinicId),
    permissions: cleanAdminPermissions(Array.isArray(a.permissions) ? a.permissions : []),
  }));
}

export type AdminInput = { name: string; email: string; isOwner: boolean; allClubs: boolean; canViewNutrition: boolean; clubIds: string[]; permissions: string[] };

async function setClubs(tx: Tx, organizationId: string, adminId: string, input: AdminInput) {
  await tx.delete(adminClubs).where(eq(adminClubs.adminId, adminId));
  if (!input.allClubs && !input.isOwner && input.clubIds.length) {
    await tx.insert(adminClubs).values(input.clubIds.map((clinicId) => ({ organizationId, adminId, clinicId })));
  }
}

export async function createAdmin(tx: Tx, organizationId: string, input: AdminInput, actorId: string): Promise<{ id: string; oneTimePassword: string }> {
  if (!input.allClubs && !input.isOwner && input.clubIds.length === 0) throw new AppError("Choose at least one club, or give access to all clubs.");
  const oneTimePassword = generateOneTimePassword();
  try {
    const [row] = await tx
      .insert(admins)
      .values({
        organizationId,
        name: input.name.trim(),
        email: input.email.trim().toLowerCase(),
        passwordHash: await hashPassword(oneTimePassword),
        isOwner: input.isOwner,
        allClubs: input.allClubs || input.isOwner,
        canViewNutrition: input.canViewNutrition || input.isOwner,
        permissions: input.isOwner ? [] : cleanAdminPermissions(input.permissions),
        mustChangePassword: true,
        createdBy: actorId,
      })
      .returning({ id: admins.id });
    await setClubs(tx, organizationId, row.id, input);
    return { id: row.id, oneTimePassword };
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("An admin with this email already exists.");
    throw error;
  }
}

async function assertAnotherOwner(tx: Tx, adminId: string) {
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(admins).where(and(eq(admins.isOwner, true), eq(admins.status, "active"), ne(admins.id, adminId)));
  if (Number(row?.n ?? 0) === 0) throw new AppError("The organisation must keep at least one active owner.");
}

export async function updateAdmin(tx: Tx, organizationId: string, adminId: string, input: AdminInput) {
  const [current] = await tx.select().from(admins).where(eq(admins.id, adminId)).for("update").limit(1);
  if (!current) throw new AppError("Admin not found.");
  if (current.isOwner && !input.isOwner) await assertAnotherOwner(tx, adminId);
  if (!input.allClubs && !input.isOwner && input.clubIds.length === 0) throw new AppError("Choose at least one club, or give access to all clubs.");
  try {
    await tx
      .update(admins)
      .set({
        name: input.name.trim(),
        email: input.email.trim().toLowerCase(),
        isOwner: input.isOwner,
        allClubs: input.allClubs || input.isOwner,
        canViewNutrition: input.canViewNutrition || input.isOwner,
        permissions: input.isOwner ? [] : cleanAdminPermissions(input.permissions),
        // Narrower access takes effect at once: other sessions sign in again.
        sessionVersion: sql`${admins.sessionVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(admins.id, adminId));
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("An admin with this email already exists.");
    throw error;
  }
  await setClubs(tx, organizationId, adminId, input);
}

export async function setAdminStatus(tx: Tx, adminId: string, status: "active" | "disabled") {
  const [current] = await tx.select().from(admins).where(eq(admins.id, adminId)).for("update").limit(1);
  if (!current) throw new AppError("Admin not found.");
  if (status === "disabled" && current.isOwner) await assertAnotherOwner(tx, adminId);
  await tx.update(admins).set({ status, sessionVersion: sql`${admins.sessionVersion} + 1`, updatedAt: new Date() }).where(eq(admins.id, adminId));
  return current;
}

export async function resetAdminPassword(tx: Tx, adminId: string): Promise<{ oneTimePassword: string; email: string }> {
  const oneTimePassword = generateOneTimePassword();
  const [row] = await tx
    .update(admins)
    .set({ passwordHash: await hashPassword(oneTimePassword), mustChangePassword: true, sessionVersion: sql`${admins.sessionVersion} + 1`, updatedAt: new Date() })
    .where(eq(admins.id, adminId))
    .returning({ email: admins.email });
  if (!row) throw new AppError("Admin not found.");
  return { oneTimePassword, email: row.email };
}

/** Active admins in the organisation (for the plan's admin limit). Org scope. */
export async function activeAdminCount(tx: Tx): Promise<number> {
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(admins).where(eq(admins.status, "active"));
  return Number(row?.n ?? 0);
}

/** An admin's own name and sign-in email (My account). Other sessions sign in again when the email changes. */
const WRONG_PASSWORD = "That password is not right.";

/** Asked before an admin edits their own profile. Throws when the password is wrong. */
export async function checkAdminPassword(tx: Tx, adminId: string, password: string): Promise<void> {
  const [admin] = await tx.select({ passwordHash: admins.passwordHash }).from(admins).where(eq(admins.id, adminId)).limit(1);
  if (!admin) throw new AppError("Account not found.");
  if (!(await verifyPassword(admin.passwordHash, password))) throw new AppError(WRONG_PASSWORD, { currentPassword: WRONG_PASSWORD });
}

/** The admin's own name and email, saved only with their current password. */
export async function updateOwnProfile(tx: Tx, adminId: string, input: { name: string; email: string; currentPassword: string }): Promise<{ emailChanged: boolean; sessionVersion: number }> {
  const [current] = await tx.select().from(admins).where(eq(admins.id, adminId)).for("update").limit(1);
  if (!current) throw new AppError("Account not found.");
  if (!(await verifyPassword(current.passwordHash, input.currentPassword))) throw new AppError(WRONG_PASSWORD, { currentPassword: WRONG_PASSWORD });
  const email = input.email.trim().toLowerCase();
  const emailChanged = email !== current.email.toLowerCase();
  try {
    const [row] = await tx
      .update(admins)
      .set({ name: input.name.trim(), email, ...(emailChanged ? { sessionVersion: sql`${admins.sessionVersion} + 1` } : {}), updatedAt: new Date() })
      .where(eq(admins.id, adminId))
      .returning({ sv: admins.sessionVersion });
    return { emailChanged, sessionVersion: row.sv };
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("Another admin already uses this email.", { email: "Already in use" });
    throw error;
  }
}

/** Turns off another admin's two-step sign-in (lost phone). They set it up again at their next sign-in. */
export async function resetAdminMfa(tx: Tx, adminId: string) {
  const [row] = await tx
    .update(admins)
    .set({ mfaSecret: null, mfaPendingSecret: null, mfaEnabledAt: null, mfaLastStep: null, mfaRecoveryHashes: [], sessionVersion: sql`${admins.sessionVersion} + 1`, updatedAt: new Date() })
    .where(eq(admins.id, adminId))
    .returning({ id: admins.id });
  if (!row) throw new AppError("Admin not found.");
}
