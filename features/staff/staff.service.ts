import "server-only";

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { roles, userRoles, users } from "@/lib/db/schema";
import { AppError, isUniqueViolation } from "@/lib/errors";
import { generateOneTimePassword, hashPassword } from "@/lib/auth/passwords";
import { EMAIL_CODE_CLEARED } from "@/features/auth/email-code-rules";
import { assertSeatsFor } from "./seats.service";

export type StaffInput = {
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  title?: string;
  roleKeys: string[];
};

export type StaffListItem = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  title: string | null;
  phone: string | null;
  status: string;
  mustChangePassword: boolean;
  mfaEnabled: boolean;
  /** Confirmed with a code sent to the address. */
  emailVerified: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  roles: { key: string; name: string }[];
};

export async function listStaff(tx: Tx): Promise<StaffListItem[]> {
  // Named columns: the two-step secrets are never read (or decrypted) for a list.
  const rows = await tx
    .select({
      id: users.id,
      email: users.email,
      firstName: users.firstName,
      lastName: users.lastName,
      title: users.title,
      phone: users.phone,
      status: users.status,
      mustChangePassword: users.mustChangePassword,
      mfaEnabledAt: users.mfaEnabledAt,
      emailVerifiedAt: users.emailVerifiedAt,
      lastLoginAt: users.lastLoginAt,
      createdAt: users.createdAt,
    })
    .from(users)
    .orderBy(asc(users.firstName), asc(users.lastName));
  const grants = await tx
    .select({ userId: userRoles.userId, key: roles.key, name: roles.name })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId));

  return rows.map((u) => ({
    id: u.id,
    email: u.email,
    firstName: u.firstName,
    lastName: u.lastName,
    title: u.title,
    phone: u.phone,
    status: u.status,
    mustChangePassword: u.mustChangePassword,
    mfaEnabled: Boolean(u.mfaEnabledAt),
    emailVerified: Boolean(u.emailVerifiedAt),
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
    roles: grants.filter((g) => g.userId === u.id).map(({ key, name }) => ({ key, name })),
  }));
}

export async function getStaff(tx: Tx, id: string): Promise<StaffListItem | null> {
  const all = await listStaff(tx);
  return all.find((s) => s.id === id) ?? null;
}

async function resolveRoleIds(tx: Tx, clinicId: string, roleKeys: string[]): Promise<Map<string, string>> {
  if (roleKeys.length === 0) throw new AppError("Give the account at least one role.");
  // Filtered by club too: RLS does it for the app role, but the provisioner sees every club.
  const rows = await tx.select({ id: roles.id, key: roles.key }).from(roles).where(and(eq(roles.clinicId, clinicId), inArray(roles.key, roleKeys)));
  const map = new Map(rows.map((r) => [r.key, r.id]));
  for (const key of roleKeys) {
    if (!map.has(key)) throw new AppError(`Unknown role "${key}".`);
  }
  return map;
}

function profileValues(input: StaffInput) {
  return {
    firstName: input.firstName,
    lastName: input.lastName,
    email: input.email,
    phone: input.phone ?? null,
    title: input.title ?? null,
  };
}

export async function createStaff(
  tx: Tx,
  clinicId: string,
  input: StaffInput,
  actorId: string,
): Promise<{ id: string; oneTimePassword: string }> {
  const roleIds = await resolveRoleIds(tx, clinicId, input.roleKeys);
  // The plan's account limit for each role (a new account is active).
  await assertSeatsFor(tx, input.roleKeys);
  const oneTimePassword = generateOneTimePassword();

  let userId: string;
  try {
    const [row] = await tx
      .insert(users)
      .values({
        clinicId,
        ...profileValues(input),
        passwordHash: await hashPassword(oneTimePassword),
        mustChangePassword: true,
        createdBy: actorId,
      })
      .returning({ id: users.id });
    userId = row.id;
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("A staff account with this email already exists at this club.");
    throw error;
  }

  await tx.insert(userRoles).values([...roleIds.values()].map((roleId) => ({ clinicId, userId, roleId })));
  return { id: userId, oneTimePassword };
}

export async function updateStaff(
  tx: Tx,
  clinicId: string,
  userId: string,
  input: StaffInput,
): Promise<{ rolesChanged: boolean }> {
  const current = await getStaff(tx, userId);
  if (!current) throw new AppError("Staff member not found.");

  const roleIds = await resolveRoleIds(tx, clinicId, input.roleKeys);
  // A role newly given to an active account takes one of that role's places.
  if (current.status === "active") {
    const held = new Set(current.roles.map((r) => r.key));
    await assertSeatsFor(tx, input.roleKeys.filter((key) => !held.has(key)));
  }

  try {
    await tx
      .update(users)
      .set({
        ...profileValues(input),
        // A new address is confirmed again, with a code sent to it.
        ...(input.email.trim().toLowerCase() !== current.email.trim().toLowerCase() ? { emailVerifiedAt: null, ...EMAIL_CODE_CLEARED } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("A staff account with this email already exists at this club.");
    throw error;
  }

  const before = current.roles.map((r) => r.key).sort().join(",");
  const after = [...input.roleKeys].sort().join(",");
  if (before !== after) {
    await tx.delete(userRoles).where(eq(userRoles.userId, userId));
    await tx.insert(userRoles).values([...roleIds.values()].map((roleId) => ({ clinicId, userId, roleId })));
  }
  return { rolesChanged: before !== after };
}

export async function setStaffStatus(
  tx: Tx,
  userId: string,
  status: "active" | "disabled",
): Promise<void> {
  const current = await getStaff(tx, userId);
  if (!current) throw new AppError("Staff member not found.");
  // Enabling an account again takes a place in each of its roles.
  if (status === "active" && current.status !== "active") {
    await assertSeatsFor(tx, current.roles.map((r) => r.key));
  }

  await tx
    .update(users)
    .set({
      status,
      // Disabling ends every session immediately.
      sessionVersion: sql`${users.sessionVersion} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId));
}

/** Issues a new one-time password; the old password and all sessions stop working. */
export async function reissuePassword(tx: Tx, userId: string): Promise<{ oneTimePassword: string; email: string }> {
  const oneTimePassword = generateOneTimePassword();
  const [row] = await tx
    .update(users)
    .set({
      passwordHash: await hashPassword(oneTimePassword),
      mustChangePassword: true,
      sessionVersion: sql`${users.sessionVersion} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId))
    .returning({ email: users.email });
  if (!row) throw new AppError("Staff member not found.");
  return { oneTimePassword, email: row.email };
}
