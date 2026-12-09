import "server-only";

// Organisations and clubs as the Super Admin console sees them: names, codes,
// status, plan and counts. Never a row of member data (the platform role has
// no grant on club tables; counts come from views).
import { count, desc, eq, sql } from "drizzle-orm";
import type { Queryable } from "@/lib/db";
import { clinicUsage, clinics, operators, organizationUsage, organizations, planModules, plans, platformAuditEvents } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";

export type OrganizationListItem = {
  id: string;
  name: string;
  code: string;
  status: string;
  planId: string | null;
  planName: string | null;
  maxClubs: number | null;
  clubsTotal: number;
  membersTotal: number;
  lastAdminLoginAt: Date | null;
  createdAt: Date;
};

export async function listOrganizations(db: Queryable): Promise<OrganizationListItem[]> {
  const rows = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      code: organizations.code,
      status: organizations.status,
      planId: organizations.planId,
      planName: plans.name,
      maxClubs: plans.maxClubs,
      clubsTotal: organizationUsage.clubsTotal,
      membersTotal: organizationUsage.membersTotal,
      lastAdminLoginAt: organizationUsage.lastAdminLoginAt,
      createdAt: organizations.createdAt,
    })
    .from(organizations)
    .leftJoin(plans, eq(plans.id, organizations.planId))
    .leftJoin(organizationUsage, eq(organizationUsage.organizationId, organizations.id))
    .orderBy(organizations.name);
  return rows.map((r) => ({ ...r, clubsTotal: r.clubsTotal ?? 0, membersTotal: r.membersTotal ?? 0 }));
}

export async function getOrganization(db: Queryable, id: string) {
  const [row] = await db
    .select({ org: organizations, planName: plans.name, maxClubs: plans.maxClubs })
    .from(organizations)
    .leftJoin(plans, eq(plans.id, organizations.planId))
    .where(eq(organizations.id, id))
    .limit(1);
  if (!row) return null;

  const modules = row.org.planId
    ? (await db.select({ module: planModules.module }).from(planModules).where(eq(planModules.planId, row.org.planId))).map((m) => m.module)
    : [];

  const clubs = await db
    .select({
      id: clinics.id,
      name: clinics.name,
      code: clinics.code,
      status: clinics.status,
      suspendedReason: clinics.suspendedReason,
      staffActive: clinicUsage.staffActive,
      membersTotal: clinicUsage.membersTotal,
      lastActivityAt: clinicUsage.lastActivityAt,
      createdAt: clinics.createdAt,
    })
    .from(clinics)
    .leftJoin(clinicUsage, eq(clinicUsage.clinicId, clinics.id))
    .where(eq(clinics.organizationId, id))
    .orderBy(clinics.name);

  return {
    ...row.org,
    planName: row.planName,
    maxClubs: row.maxClubs,
    modules,
    clubs: clubs.map((c) => ({ ...c, staffActive: c.staffActive ?? 0, membersTotal: c.membersTotal ?? 0 })),
  };
}

export async function setOrganizationStatus(db: Queryable, input: { organizationId: string; status: "active" | "suspended"; reason?: string }) {
  const [updated] = await db
    .update(organizations)
    .set({
      status: input.status,
      suspendedAt: input.status === "suspended" ? new Date() : null,
      suspendedReason: input.status === "suspended" ? (input.reason ?? null) : null,
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, input.organizationId))
    .returning({ id: organizations.id, code: organizations.code });
  if (!updated) throw new AppError("Organisation not found.");
  return updated;
}

export async function setOrganizationPlan(db: Queryable, input: { organizationId: string; planId: string | null }) {
  if (input.planId) {
    const [plan] = await db.select({ id: plans.id, isActive: plans.isActive, maxClubs: plans.maxClubs }).from(plans).where(eq(plans.id, input.planId));
    if (!plan) throw new AppError("Plan not found.");
    if (!plan.isActive) throw new AppError("That plan is retired and cannot be assigned.");
    if (plan.maxClubs !== null) {
      const [{ n }] = await db.select({ n: count() }).from(clinics).where(eq(clinics.organizationId, input.organizationId));
      if (Number(n) > plan.maxClubs) throw new AppError(`This organisation has ${n} clubs; that plan allows ${plan.maxClubs}.`);
    }
  }
  const [updated] = await db
    .update(organizations)
    .set({ planId: input.planId, updatedAt: new Date() })
    .where(eq(organizations.id, input.organizationId))
    .returning({ id: organizations.id });
  if (!updated) throw new AppError("Organisation not found.");
}

export async function updateOrganizationContact(
  db: Queryable,
  input: { organizationId: string; name: string; contactName?: string; contactEmail?: string; contactPhone?: string },
) {
  const [updated] = await db
    .update(organizations)
    .set({
      name: input.name,
      contactName: input.contactName || null,
      contactEmail: input.contactEmail || null,
      contactPhone: input.contactPhone || null,
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, input.organizationId))
    .returning({ id: organizations.id });
  if (!updated) throw new AppError("Organisation not found.");
}

export async function setClubStatus(db: Queryable, input: { clinicId: string; status: "active" | "suspended"; reason?: string }) {
  const [updated] = await db
    .update(clinics)
    .set({
      status: input.status,
      suspendedAt: input.status === "suspended" ? new Date() : null,
      suspendedReason: input.status === "suspended" ? (input.reason ?? null) : null,
      updatedAt: new Date(),
    })
    .where(eq(clinics.id, input.clinicId))
    .returning({ id: clinics.id, code: clinics.code, organizationId: clinics.organizationId });
  if (!updated) throw new AppError("Club not found.");
  return updated;
}

export async function getEstateSummary(db: Queryable) {
  const [orgTotals] = await db
    .select({
      total: count(),
      active: sql<number>`count(*) filter (where ${organizations.status} = 'active')::int`,
      suspended: sql<number>`count(*) filter (where ${organizations.status} = 'suspended')::int`,
      withoutPlan: sql<number>`count(*) filter (where ${organizations.planId} is null)::int`,
    })
    .from(organizations);

  const [clubTotals] = await db
    .select({ total: count(), active: sql<number>`count(*) filter (where ${clinics.status} = 'active')::int` })
    .from(clinics);

  const [usage] = await db
    .select({
      staff: sql<number>`coalesce(sum(${clinicUsage.staffActive}), 0)::int`,
      members: sql<number>`coalesce(sum(${clinicUsage.membersTotal}), 0)::int`,
    })
    .from(clinicUsage);

  const [operatorCount] = await db.select({ n: count() }).from(operators).where(eq(operators.status, "active"));

  const recent = await db
    .select({
      id: platformAuditEvents.id,
      action: platformAuditEvents.action,
      targetType: platformAuditEvents.targetType,
      targetId: platformAuditEvents.targetId,
      outcome: platformAuditEvents.outcome,
      createdAt: platformAuditEvents.createdAt,
      operatorName: operators.name,
    })
    .from(platformAuditEvents)
    .leftJoin(operators, eq(operators.id, platformAuditEvents.operatorId))
    .orderBy(desc(platformAuditEvents.createdAt))
    .limit(12);

  return {
    organizations: {
      total: Number(orgTotals?.total ?? 0),
      active: Number(orgTotals?.active ?? 0),
      suspended: Number(orgTotals?.suspended ?? 0),
      withoutPlan: Number(orgTotals?.withoutPlan ?? 0),
    },
    clubs: { total: Number(clubTotals?.total ?? 0), active: Number(clubTotals?.active ?? 0) },
    activeStaff: Number(usage?.staff ?? 0),
    members: Number(usage?.members ?? 0),
    activeOperators: Number(operatorCount?.n ?? 0),
    recent,
  };
}
