import "server-only";

// Organisations and clubs as the Super Admin console sees them: names, codes,
// status, plan and counts. Never a row of member data (the platform role has
// no grant on club tables; counts come from views).
import { and, count, desc, eq, ne, sql } from "drizzle-orm";
import type { Queryable } from "@/lib/db";
import { clinicUsage, clinics, operators, organizationPayments, organizationUsage, organizations, planModules, plans, platformAuditEvents } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { paidUntilAfter, planLimitProblems, type OrgPaymentMethod } from "./subscription-rules";

export type OrganizationListItem = {
  id: string;
  name: string;
  code: string;
  status: string;
  planId: string | null;
  planName: string | null;
  maxClubs: number | null;
  maxAdmins: number | null;
  clubsTotal: number;
  adminsTotal: number;
  membersTotal: number;
  lastAdminLoginAt: Date | null;
  createdAt: Date;
  timezone: string;
  trialEndsOn: string | null;
  paidUntil: string | null;
  readOnly: boolean;
  notice: string | null;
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
      maxAdmins: plans.maxAdmins,
      clubsTotal: organizationUsage.clubsTotal,
      adminsTotal: organizationUsage.adminsTotal,
      membersTotal: organizationUsage.membersTotal,
      lastAdminLoginAt: organizationUsage.lastAdminLoginAt,
      createdAt: organizations.createdAt,
      timezone: organizations.timezone,
      trialEndsOn: organizations.trialEndsOn,
      paidUntil: organizations.paidUntil,
      readOnly: organizations.readOnly,
      notice: organizations.notice,
    })
    .from(organizations)
    .leftJoin(plans, eq(plans.id, organizations.planId))
    .leftJoin(organizationUsage, eq(organizationUsage.organizationId, organizations.id))
    .orderBy(organizations.name);
  return rows.map((r) => ({ ...r, clubsTotal: r.clubsTotal ?? 0, adminsTotal: r.adminsTotal ?? 0, membersTotal: r.membersTotal ?? 0 }));
}

export async function getOrganization(db: Queryable, id: string) {
  const [row] = await db
    .select({
      org: organizations,
      planName: plans.name,
      maxClubs: plans.maxClubs,
      maxAdmins: plans.maxAdmins,
      planPrice: plans.price,
      billingCycle: plans.billingCycle,
      adminsTotal: organizationUsage.adminsTotal,
    })
    .from(organizations)
    .leftJoin(plans, eq(plans.id, organizations.planId))
    .leftJoin(organizationUsage, eq(organizationUsage.organizationId, organizations.id))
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
      suspendedBy: clinics.suspendedBy,
      closedAt: clinics.closedAt,
      closedReason: clinics.closedReason,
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
    maxAdmins: row.maxAdmins,
    planPrice: row.planPrice,
    billingCycle: row.billingCycle,
    /** Every admin account, disabled ones too (the view counts all). */
    adminsTotal: row.adminsTotal ?? 0,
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

/**
 * Moves an organisation to another plan. A plan is required (no plan means
 * no limits). Refused while the organisation has more clubs or active admin
 * users than the new plan allows; `activeAdmins` comes from the caller (the
 * console role cannot read admin accounts; see activeAdminCounts).
 */
export async function setOrganizationPlan(db: Queryable, input: { organizationId: string; planId: string; activeAdmins: number }) {
  const [current] = await db
    .select({ planId: organizations.planId, planName: plans.name })
    .from(organizations)
    .leftJoin(plans, eq(plans.id, organizations.planId))
    .where(eq(organizations.id, input.organizationId))
    .limit(1);
  if (!current) throw new AppError("Organisation not found.");
  const [plan] = await db.select({ id: plans.id, name: plans.name, isActive: plans.isActive, maxClubs: plans.maxClubs, maxAdmins: plans.maxAdmins }).from(plans).where(eq(plans.id, input.planId));
  if (!plan) throw new AppError("Plan not found.");
  if (!plan.isActive && plan.id !== current.planId) throw new AppError("That plan is retired and cannot be assigned.");
  // Deleted (closed) clubs do not count against the plan.
  const [{ n }] = await db.select({ n: count() }).from(clinics).where(and(eq(clinics.organizationId, input.organizationId), ne(clinics.status, "closed")));
  const problems = planLimitProblems(plan, { clubs: Number(n), admins: input.activeAdmins });
  if (problems.length) throw new AppError(`This organisation has ${problems.join(" and ")}. Close clubs or disable admin users first, or choose a larger plan.`);
  await db.update(organizations).set({ planId: plan.id, updatedAt: new Date() }).where(eq(organizations.id, input.organizationId));
  return { from: { id: current.planId, name: current.planName }, to: { id: plan.id, name: plan.name } };
}

/**
 * The organisation's account state with NuvaLyf: a notice for its admins,
 * read-only mode (before a suspension), its time zone and trial end.
 */
export async function updateOrganizationAccount(
  db: Queryable,
  input: { organizationId: string; notice: string | null; readOnly: boolean; timezone: string; trialEndsOn: string | null },
) {
  const [before] = await db
    .select({ notice: organizations.notice, readOnly: organizations.readOnly, timezone: organizations.timezone, trialEndsOn: organizations.trialEndsOn })
    .from(organizations)
    .where(eq(organizations.id, input.organizationId))
    .limit(1);
  if (!before) throw new AppError("Organisation not found.");
  await db
    .update(organizations)
    .set({ notice: input.notice, readOnly: input.readOnly, timezone: input.timezone, trialEndsOn: input.trialEndsOn, updatedAt: new Date() })
    .where(eq(organizations.id, input.organizationId));
  const after = { notice: input.notice, readOnly: input.readOnly, timezone: input.timezone, trialEndsOn: input.trialEndsOn };
  const changes = (Object.keys(after) as (keyof typeof after)[])
    .filter((k) => (before[k] ?? null) !== (after[k] ?? null))
    .map((k) => ({ key: k, from: before[k] ?? null, to: after[k] ?? null }));
  return { changes };
}

/** A payment the organisation made to NuvaLyf; it moves the paid-up date forward (never back). */
export async function recordOrganizationPayment(
  db: Queryable,
  input: { organizationId: string; amount: string; periodFrom: string; periodTo: string; method: OrgPaymentMethod; reference?: string; note?: string; recordedBy: string; liftReadOnly: boolean },
) {
  if (input.periodTo < input.periodFrom) throw new AppError("The period must end on or after its first day.", { periodTo: "On or after the first day" });
  const [org] = await db.select({ paidUntil: organizations.paidUntil, readOnly: organizations.readOnly }).from(organizations).where(eq(organizations.id, input.organizationId)).for("update").limit(1);
  if (!org) throw new AppError("Organisation not found.");
  const [payment] = await db
    .insert(organizationPayments)
    .values({
      organizationId: input.organizationId,
      amount: input.amount,
      periodFrom: input.periodFrom,
      periodTo: input.periodTo,
      method: input.method,
      reference: input.reference || null,
      note: input.note || null,
      recordedBy: input.recordedBy,
    })
    .returning({ id: organizationPayments.id });
  const paidUntil = paidUntilAfter(org.paidUntil, input.periodTo);
  await db
    .update(organizations)
    .set({ paidUntil, ...(input.liftReadOnly && org.readOnly ? { readOnly: false } : {}), updatedAt: new Date() })
    .where(eq(organizations.id, input.organizationId));
  return { paymentId: payment.id, paidUntilBefore: org.paidUntil, paidUntil, readOnlyLifted: input.liftReadOnly && org.readOnly };
}

export async function listOrganizationPayments(db: Queryable, organizationId: string) {
  return db
    .select({
      id: organizationPayments.id,
      amount: organizationPayments.amount,
      periodFrom: organizationPayments.periodFrom,
      periodTo: organizationPayments.periodTo,
      method: organizationPayments.method,
      reference: organizationPayments.reference,
      note: organizationPayments.note,
      createdAt: organizationPayments.createdAt,
      recordedByName: operators.name,
    })
    .from(organizationPayments)
    .leftJoin(operators, eq(operators.id, organizationPayments.recordedBy))
    .where(eq(organizationPayments.organizationId, organizationId))
    .orderBy(desc(organizationPayments.createdAt));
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
      // NuvaLyf's suspension: the organisation can't lift it from the Admin panel.
      suspendedBy: input.status === "suspended" ? "platform" : null,
      // Restore also brings back a club the owner deleted (AD-14).
      ...(input.status === "active" ? { closedAt: null, closedBy: null, closedReason: null } : {}),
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
      readOnly: sql<number>`count(*) filter (where ${organizations.readOnly} and ${organizations.status} = 'active')::int`,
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
      readOnly: Number(orgTotals?.readOnly ?? 0),
    },
    clubs: { total: Number(clubTotals?.total ?? 0), active: Number(clubTotals?.active ?? 0) },
    activeStaff: Number(usage?.staff ?? 0),
    members: Number(usage?.members ?? 0),
    activeOperators: Number(operatorCount?.n ?? 0),
    recent,
  };
}
