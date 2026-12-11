// Offboarding export for one organisation, from the Super Admin console: its
// account, plan, clubs, admin users (when the provisioner is configured),
// payments to NuvaLyf and the console's audit events about it. No member data:
// the console role cannot read it by design.
import { eq } from "drizzle-orm";
import { getOperatorSession } from "@/lib/auth/platform-session";
import { isProvisionerConfigured, withPlatform, withProvisioner } from "@/lib/db";
import { platformAuditEvents } from "@/lib/db/schema";
import { recordPlatformAudit } from "@/lib/audit";
import { requestMetaFrom } from "@/lib/request";
import { getOrganization, listOrganizationPayments } from "@/features/platform/organizations.service";
import { listOrgAdmins } from "@/features/platform/onboarding.service";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const state = await getOperatorSession();
  if (state.status !== "ok") return new Response("Unauthorized", { status: 401 });
  const operator = state.ctx;
  if (operator.mustChangePassword || operator.mustEnrollMfa || operator.mustVerifyEmail) return new Response("Forbidden", { status: 403 });
  if (operator.role !== "platform_admin") return new Response("Forbidden", { status: 403 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });

  const data = await withPlatform(async (db) => {
    const org = await getOrganization(db, id);
    if (!org) return null;
    const payments = await listOrganizationPayments(db, id);
    const audit = await db
      .select({ action: platformAuditEvents.action, outcome: platformAuditEvents.outcome, details: platformAuditEvents.details, createdAt: platformAuditEvents.createdAt, operatorId: platformAuditEvents.operatorId })
      .from(platformAuditEvents)
      .where(eq(platformAuditEvents.targetId, id))
      .orderBy(platformAuditEvents.createdAt);
    return { org, payments, audit };
  });
  if (!data) return new Response("Not found", { status: 404 });
  const admins = isProvisionerConfigured() ? await withProvisioner((tx) => listOrgAdmins(tx, id)) : null;

  const { org } = data;
  const body = {
    exportedAt: new Date().toISOString(),
    note: "Organisation account data held by NuvaLyf's console. Member, visit, billing and nutrition records are exported from the organisation's own Admin panel.",
    organization: {
      id: org.id,
      name: org.name,
      code: org.code,
      status: org.status,
      timezone: org.timezone,
      contact: { name: org.contactName, email: org.contactEmail, phone: org.contactPhone },
      trialEndsOn: org.trialEndsOn,
      paidUntil: org.paidUntil,
      readOnly: org.readOnly,
      notice: org.notice,
      suspendedAt: org.suspendedAt,
      suspendedReason: org.suspendedReason,
      createdAt: org.createdAt,
    },
    plan: { id: org.planId, name: org.planName, maxClubs: org.maxClubs, maxAdmins: org.maxAdmins, price: org.planPrice, billingCycle: org.billingCycle, modules: org.modules },
    clubs: org.clubs.map((c) => ({ id: c.id, name: c.name, code: c.code, status: c.status, suspendedReason: c.suspendedReason, activeStaff: c.staffActive, members: c.membersTotal, lastActivityAt: c.lastActivityAt, createdAt: c.createdAt })),
    adminUsers: admins ? admins.map((a) => ({ name: a.name, email: a.email, status: a.status, owner: a.isOwner, lastLoginAt: a.lastLoginAt })) : "not available: PROVISIONER_DATABASE_URL is not configured",
    paymentsToNuvaLyf: data.payments.map((p) => ({ amount: p.amount, periodFrom: p.periodFrom, periodTo: p.periodTo, method: p.method, reference: p.reference, note: p.note, recordedAt: p.createdAt, recordedBy: p.recordedByName })),
    consoleAudit: data.audit,
  };

  await withPlatform((db) =>
    recordPlatformAudit(db, { operatorId: operator.id, action: "ORGANISATION_EXPORTED", targetType: "organization", targetId: id, meta: requestMetaFrom(request) }),
  );
  return new Response(JSON.stringify(body, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${org.code.replace(/[^a-z0-9-]/g, "_")}-account-export.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}
