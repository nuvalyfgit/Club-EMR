import "server-only";

// The operations that need the provisioner role: onboarding an organisation
// (its owner admin and first clubs) and rescuing a locked-out owner admin.
// Both write organisation and club records the console's own role cannot touch.
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { admins, orgAuditEvents, orgSettings, organizations, platformAuditEvents } from "@/lib/db/schema";
import { AppError, isUniqueViolation } from "@/lib/errors";
import { generateOneTimePassword, hashPassword } from "@/lib/auth/passwords";
import type { RequestMeta } from "@/lib/request";
import { MFA_OFF } from "@/features/auth/mfa";
import { createClub } from "@/features/clubs/club-setup.service";

export type OnboardOrganizationInput = {
  name: string;
  code: string;
  planId: string | null;
  timezone: string;
  /** NuvaLyf trial end (YYYY-MM-DD); null when billing starts straight away or is not tracked. */
  trialEndsOn?: string | null;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  owner: { name: string; email: string };
  clubs: { name: string; code: string; city?: string }[];
};

export type OnboardOrganizationResult = {
  organizationId: string;
  ownerEmail: string;
  oneTimePassword: string;
  clubs: { id: string; code: string }[];
};

/**
 * Creates the organisation, its settings, its owner admin and its first clubs
 * in one transaction. Returns the owner's one-time password, never stored in
 * plain text.
 */
export async function onboardOrganization(
  tx: Tx,
  input: OnboardOrganizationInput,
  operatorId: string,
  meta: RequestMeta,
): Promise<OnboardOrganizationResult> {
  let organizationId: string;
  try {
    const [org] = await tx
      .insert(organizations)
      .values({
        name: input.name.trim(),
        code: input.code.trim().toLowerCase(),
        planId: input.planId,
        timezone: input.timezone,
        trialEndsOn: input.trialEndsOn ?? null,
        contactName: input.contactName || null,
        contactEmail: input.contactEmail || null,
        contactPhone: input.contactPhone || null,
        createdBy: operatorId,
      })
      .returning({ id: organizations.id });
    organizationId = org.id;
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError(`The organisation code "${input.code}" is already in use.`);
    throw error;
  }

  await tx.insert(orgSettings).values({ organizationId, rules: {} });

  const oneTimePassword = generateOneTimePassword();
  let ownerId: string;
  try {
    const [owner] = await tx
      .insert(admins)
      .values({
        organizationId,
        email: input.owner.email.trim().toLowerCase(),
        name: input.owner.name.trim(),
        passwordHash: await hashPassword(oneTimePassword),
        isOwner: true,
        allClubs: true,
        canViewNutrition: true,
        mustChangePassword: true,
      })
      .returning({ id: admins.id });
    ownerId = owner.id;
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError(`An admin with the email ${input.owner.email} already exists.`);
    throw error;
  }

  const templates = new Map<string, string>();
  const clubs: { id: string; code: string }[] = [];
  for (const club of input.clubs) {
    const created = await createClub(tx, {
      organizationId,
      name: club.name,
      code: club.code,
      city: club.city,
      timezone: input.timezone,
      createdBy: null,
      packageTemplates: templates,
    });
    clubs.push({ id: created.clinicId, code: club.code.trim().toLowerCase() });
  }

  await tx.insert(orgAuditEvents).values({
    organizationId,
    adminId: null,
    action: "ORGANISATION_ONBOARDED",
    targetType: "admin",
    targetId: ownerId,
    details: { operatorId, ownerEmail: input.owner.email, clubs: clubs.map((c) => c.code) },
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent?.slice(0, 300) ?? null,
  });
  await tx.insert(platformAuditEvents).values({
    operatorId,
    action: "ORGANISATION_ONBOARDED",
    targetType: "organization",
    targetId: organizationId,
    details: { code: input.code, planId: input.planId, trialEndsOn: input.trialEndsOn ?? null, ownerEmail: input.owner.email, clubs: clubs.map((c) => c.code) },
    ipAddress: meta.ipAddress,
  });

  return { organizationId, ownerEmail: input.owner.email, oneTimePassword, clubs };
}

export type OrgAdminAccount = { id: string; email: string; name: string; status: string; isOwner: boolean; lastLoginAt: Date | null };

/** An organisation's admin accounts (no member data). */
export async function listOrgAdmins(tx: Tx, organizationId: string): Promise<OrgAdminAccount[]> {
  return tx
    .select({ id: admins.id, email: admins.email, name: admins.name, status: admins.status, isOwner: admins.isOwner, lastLoginAt: admins.lastLoginAt })
    .from(admins)
    .where(eq(admins.organizationId, organizationId))
    .orderBy(admins.createdAt);
}

/**
 * Issues a new one-time password to an organisation's admin, re-activates the
 * account, turns two-step off and ends every existing session for it.
 */
export async function rescueOrgAdmin(
  tx: Tx,
  input: { organizationId: string; adminId: string },
  operatorId: string,
  meta: RequestMeta,
): Promise<{ email: string; oneTimePassword: string }> {
  const accounts = await listOrgAdmins(tx, input.organizationId);
  const target = accounts.find((a) => a.id === input.adminId);
  if (!target) throw new AppError("That account is not an admin of this organisation.");

  const oneTimePassword = generateOneTimePassword();
  await tx
    .update(admins)
    .set({
      passwordHash: await hashPassword(oneTimePassword),
      mustChangePassword: true,
      status: "active",
      ...MFA_OFF,
      sessionVersion: sql`${admins.sessionVersion} + 1`,
      updatedAt: new Date(),
    })
    .where(and(eq(admins.id, target.id), eq(admins.organizationId, input.organizationId)));

  await tx.insert(orgAuditEvents).values({
    organizationId: input.organizationId,
    action: "ADMIN_RESCUED",
    targetType: "admin",
    targetId: target.id,
    details: { operatorId },
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent?.slice(0, 300) ?? null,
  });
  await tx.insert(platformAuditEvents).values({
    operatorId,
    action: "ADMIN_RESCUED",
    targetType: "organization",
    targetId: input.organizationId,
    details: { adminId: target.id, email: target.email },
    ipAddress: meta.ipAddress,
  });

  return { email: target.email, oneTimePassword };
}

/** Active admin users per organisation (plan limits count these). */
export async function activeAdminCounts(tx: Tx, organizationIds: string[]): Promise<Map<string, number>> {
  if (organizationIds.length === 0) return new Map();
  const rows = await tx
    .select({ organizationId: admins.organizationId, n: sql<number>`count(*)::int` })
    .from(admins)
    .where(and(inArray(admins.organizationId, organizationIds), eq(admins.status, "active")))
    .groupBy(admins.organizationId);
  return new Map(rows.map((r) => [r.organizationId, Number(r.n)]));
}

async function auditBoth(
  tx: Tx,
  input: { organizationId: string; operatorId: string; action: string; adminId: string; details: Record<string, unknown>; meta: RequestMeta },
) {
  await tx.insert(orgAuditEvents).values({
    organizationId: input.organizationId,
    action: input.action,
    targetType: "admin",
    targetId: input.adminId,
    details: { operatorId: input.operatorId, ...input.details },
    ipAddress: input.meta.ipAddress,
    userAgent: input.meta.userAgent?.slice(0, 300) ?? null,
  });
  await tx.insert(platformAuditEvents).values({
    operatorId: input.operatorId,
    action: input.action,
    targetType: "organization",
    targetId: input.organizationId,
    details: { adminId: input.adminId, ...input.details },
    ipAddress: input.meta.ipAddress,
  });
}

/**
 * Adds an owner admin to an organisation whose owner has left (or never
 * signed in), within the plan's admin limit. Returns a one-time password.
 */
export async function addOwnerAdmin(
  tx: Tx,
  input: { organizationId: string; name: string; email: string; maxAdmins: number | null },
  operatorId: string,
  meta: RequestMeta,
): Promise<{ adminId: string; email: string; oneTimePassword: string }> {
  if (input.maxAdmins !== null) {
    const active = (await activeAdminCounts(tx, [input.organizationId])).get(input.organizationId) ?? 0;
    if (active >= input.maxAdmins) {
      throw new AppError(`The plan allows ${input.maxAdmins} active admin user${input.maxAdmins === 1 ? "" : "s"} and all are in use. Disable one in the Admin panel, or move the organisation to a larger plan.`);
    }
  }
  const oneTimePassword = generateOneTimePassword();
  const email = input.email.trim().toLowerCase();
  let adminId: string;
  try {
    const [created] = await tx
      .insert(admins)
      .values({
        organizationId: input.organizationId,
        email,
        name: input.name.trim(),
        passwordHash: await hashPassword(oneTimePassword),
        isOwner: true,
        allClubs: true,
        canViewNutrition: true,
        mustChangePassword: true,
        createdBy: null,
      })
      .returning({ id: admins.id });
    adminId = created.id;
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError(`An admin with the email ${email} already exists.`, { email: "Already in use" });
    throw error;
  }
  await auditBoth(tx, { organizationId: input.organizationId, operatorId, action: "OWNER_ADDED", adminId, details: { email }, meta });
  return { adminId, email, oneTimePassword };
}

/**
 * Corrects an admin's sign-in email (e.g. the owner left the company and the
 * mailbox went with them). Their sessions end; the password is unchanged.
 */
export async function changeAdminEmail(
  tx: Tx,
  input: { organizationId: string; adminId: string; email: string },
  operatorId: string,
  meta: RequestMeta,
): Promise<{ from: string; to: string }> {
  const target = (await listOrgAdmins(tx, input.organizationId)).find((a) => a.id === input.adminId);
  if (!target) throw new AppError("That account is not an admin of this organisation.");
  const email = input.email.trim().toLowerCase();
  if (email === target.email.toLowerCase()) throw new AppError("That is already the account's email.", { email: "Same as now" });
  try {
    await tx
      .update(admins)
      .set({ email, sessionVersion: sql`${admins.sessionVersion} + 1`, updatedAt: new Date() })
      .where(and(eq(admins.id, target.id), eq(admins.organizationId, input.organizationId)));
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError(`An admin with the email ${email} already exists.`, { email: "Already in use" });
    throw error;
  }
  await auditBoth(tx, { organizationId: input.organizationId, operatorId, action: "ADMIN_EMAIL_CHANGED", adminId: target.id, details: { from: target.email, to: email }, meta });
  return { from: target.email, to: email };
}

/**
 * Makes an active admin an owner (all clubs, nutrition). With `demoteOthers`,
 * the other owners become ordinary admins; there is always at least one owner.
 */
export async function appointOwner(
  tx: Tx,
  input: { organizationId: string; adminId: string; demoteOthers: boolean },
  operatorId: string,
  meta: RequestMeta,
): Promise<{ email: string; demoted: string[] }> {
  const accounts = await listOrgAdmins(tx, input.organizationId);
  const target = accounts.find((a) => a.id === input.adminId);
  if (!target) throw new AppError("That account is not an admin of this organisation.");
  if (target.status !== "active") throw new AppError("Only an active admin can become an owner. Rescue the account first to re-activate it.");
  await tx
    .update(admins)
    .set({ isOwner: true, allClubs: true, canViewNutrition: true, sessionVersion: sql`${admins.sessionVersion} + 1`, updatedAt: new Date() })
    .where(and(eq(admins.id, target.id), eq(admins.organizationId, input.organizationId)));
  const demoted = input.demoteOthers ? accounts.filter((a) => a.isOwner && a.id !== target.id) : [];
  if (demoted.length) {
    await tx
      .update(admins)
      .set({ isOwner: false, sessionVersion: sql`${admins.sessionVersion} + 1`, updatedAt: new Date() })
      .where(and(eq(admins.organizationId, input.organizationId), ne(admins.id, target.id), eq(admins.isOwner, true)));
  }
  await auditBoth(tx, { organizationId: input.organizationId, operatorId, action: "OWNER_APPOINTED", adminId: target.id, details: { email: target.email, demoted: demoted.map((d) => d.email) }, meta });
  return { email: target.email, demoted: demoted.map((d) => d.email) };
}
