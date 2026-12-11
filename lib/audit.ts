import "server-only";

import { and, eq, gte, isNull } from "drizzle-orm";
import type { Queryable } from "@/lib/db";
import { auditEvents, orgAuditEvents, platformAuditEvents } from "@/lib/db/schema";
import type { RequestMeta } from "@/lib/request";

export type AuditOutcome = "success" | "denied" | "error";
export type AuditSeverity = "info" | "warning" | "critical";
export type ActorType = "staff" | "admin" | "member" | "system";

export type ClinicAuditEvent = {
  clinicId: string;
  actorType?: ActorType;
  actorUserId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string | null;
  memberId?: string | null;
  outcome?: AuditOutcome;
  severity?: AuditSeverity;
  details?: Record<string, unknown>;
  meta?: RequestMeta;
};

/**
 * Records a club audit event. Call it inside the same transaction as the
 * change it describes, so the record and the change succeed or fail together.
 */
export async function recordAudit(tx: Queryable, event: ClinicAuditEvent) {
  await tx.insert(auditEvents).values({
    clinicId: event.clinicId,
    actorType: event.actorType ?? "staff",
    actorUserId: event.actorUserId ?? null,
    action: event.action,
    targetType: event.targetType ?? null,
    targetId: event.targetId ?? null,
    memberId: event.memberId ?? null,
    outcome: event.outcome ?? "success",
    severity: event.severity ?? (event.outcome === "denied" ? "warning" : "info"),
    details: event.details ?? null,
    ipAddress: event.meta?.ipAddress ?? null,
    userAgent: event.meta?.userAgent?.slice(0, 300) ?? null,
  });
}

/** One view row per person, record and this many minutes (XC-7): live refreshes and tabs left open do not flood the trail. */
export const VIEW_AUDIT_MINUTES = 10;

/**
 * Records a "viewed" event (MEMBER_VIEWED, ASSESSMENT_VIEWED…) unless the
 * same person already viewed the same record within VIEW_AUDIT_MINUTES.
 */
export async function recordViewAudit(tx: Queryable, event: ClinicAuditEvent & { targetId: string }) {
  const [recent] = await tx
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.clinicId, event.clinicId),
        event.actorUserId ? eq(auditEvents.actorUserId, event.actorUserId) : isNull(auditEvents.actorUserId),
        eq(auditEvents.action, event.action),
        eq(auditEvents.targetId, event.targetId),
        gte(auditEvents.createdAt, new Date(Date.now() - VIEW_AUDIT_MINUTES * 60_000)),
      ),
    )
    .limit(1);
  if (recent) return false;
  await recordAudit(tx, event);
  return true;
}

export type OrgAuditEvent = {
  organizationId: string;
  adminId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string | null;
  clinicId?: string | null;
  outcome?: AuditOutcome;
  details?: Record<string, unknown>;
  meta?: RequestMeta;
};

/** Admin panel audit trail (org.audit_events). */
export async function recordOrgAudit(tx: Queryable, event: OrgAuditEvent) {
  await tx.insert(orgAuditEvents).values({
    organizationId: event.organizationId,
    adminId: event.adminId ?? null,
    action: event.action,
    targetType: event.targetType ?? null,
    targetId: event.targetId ?? null,
    clinicId: event.clinicId ?? null,
    outcome: event.outcome ?? "success",
    details: event.details ?? null,
    ipAddress: event.meta?.ipAddress ?? null,
    userAgent: event.meta?.userAgent?.slice(0, 300) ?? null,
  });
}

export type PlatformAuditEvent = {
  operatorId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string | null;
  outcome?: AuditOutcome;
  details?: Record<string, unknown>;
  meta?: RequestMeta;
};

export async function recordPlatformAudit(db: Queryable, event: PlatformAuditEvent) {
  await db.insert(platformAuditEvents).values({
    operatorId: event.operatorId ?? null,
    action: event.action,
    targetType: event.targetType ?? null,
    targetId: event.targetId ?? null,
    outcome: event.outcome ?? "success",
    details: event.details ?? null,
    ipAddress: event.meta?.ipAddress ?? null,
  });
}
