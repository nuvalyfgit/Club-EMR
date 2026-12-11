import "server-only";

// Admin panel reading of the audit trails: head office (org.audit_events) and
// the clubs' own trails, with filters and paging (AD-12), the settings history
// (SC-6), and a throttled AUDIT_VIEWED record (XC-7).
import { and, count, desc, eq, gte, inArray, lt } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { admins, auditEvents, members, orgAuditEvents, users } from "@/lib/db/schema";
import { recordOrgAudit } from "@/lib/audit";
import type { RequestMeta } from "@/lib/request";
import { categoryOf, redactDetails, type AuditFilters } from "@/features/audit/audit-rules";
import { searchAudit, type AuditRange, type AuditRow } from "@/features/audit/audit.service";
import { auditViewDue, AUDIT_VIEW_THROTTLE_MINUTES } from "./audit-throttle";

export { AUDIT_VIEW_THROTTLE_MINUTES };

/**
 * Records that an admin opened an audit trail, at most once per
 * AUDIT_VIEW_THROTTLE_MINUTES per admin: paging and filtering do not flood
 * the trail with its own reads.
 */
export async function recordAuditViewed(
  tx: Tx,
  who: { organizationId: string; adminId: string },
  details: Record<string, unknown>,
  meta: RequestMeta,
  now = new Date(),
): Promise<boolean> {
  const [last] = await tx
    .select({ at: orgAuditEvents.createdAt })
    .from(orgAuditEvents)
    .where(and(eq(orgAuditEvents.adminId, who.adminId), eq(orgAuditEvents.action, "AUDIT_VIEWED")))
    .orderBy(desc(orgAuditEvents.createdAt))
    .limit(1);
  if (!auditViewDue(last?.at ?? null, now)) return false;
  await recordOrgAudit(tx, { organizationId: who.organizationId, adminId: who.adminId, action: "AUDIT_VIEWED", targetType: "audit", details, meta });
  return true;
}

export type OrgAuditFilters = { adminId?: string; action?: string; outcome?: AuditFilters["outcome"]; clubId?: string };

function orgConditions(range: AuditRange, f: OrgAuditFilters) {
  return and(
    gte(orgAuditEvents.createdAt, range.from),
    lt(orgAuditEvents.createdAt, range.to),
    f.adminId ? eq(orgAuditEvents.adminId, f.adminId) : undefined,
    f.action ? eq(orgAuditEvents.action, f.action) : undefined,
    f.outcome ? eq(orgAuditEvents.outcome, f.outcome) : undefined,
    f.clubId ? eq(orgAuditEvents.clinicId, f.clubId) : undefined,
  );
}

/** One page of head-office events, newest first, with the total for the pager. */
export async function orgAuditPage(
  tx: Tx,
  range: AuditRange,
  f: OrgAuditFilters,
  page: { offset: number; limit: number },
  clubName: (id: string) => string | undefined,
): Promise<{ rows: (AuditRow & { club?: string })[]; total: number }> {
  const where = orgConditions(range, f);
  const [{ n }] = await tx.select({ n: count() }).from(orgAuditEvents).where(where);
  const events = await tx
    .select({ e: orgAuditEvents, adminName: admins.name })
    .from(orgAuditEvents)
    .leftJoin(admins, eq(admins.id, orgAuditEvents.adminId))
    .where(where)
    .orderBy(desc(orgAuditEvents.createdAt), desc(orgAuditEvents.id))
    .limit(page.limit)
    .offset(page.offset);
  return {
    total: Number(n),
    rows: events.map(({ e, adminName }) => ({
      id: e.id,
      createdAt: e.createdAt,
      action: e.action,
      category: categoryOf(e.action),
      outcome: e.outcome,
      severity: e.outcome === "success" ? "info" : "warning",
      actorType: "admin",
      actorName: adminName ?? (e.adminId ? "Admin" : null),
      memberCode: null,
      memberName: null,
      details: redactDetails(e.action, e.details),
      ipAddress: e.ipAddress,
      club: e.clinicId ? clubName(e.clinicId) : undefined,
    })),
  };
}

/** Admins of the organisation, for the "Who" filter. */
export async function orgAdminsForFilter(tx: Tx): Promise<{ id: string; name: string }[]> {
  return tx.select({ id: admins.id, name: admins.name }).from(admins).orderBy(admins.name);
}

/** How many of a club's events match: the pager's total across clubs. */
export async function clubAuditCount(tx: Tx, filters: AuditFilters, range: AuditRange): Promise<number> {
  let memberId: string | undefined;
  if (filters.memberCode) {
    const [member] = await tx.select({ id: members.id }).from(members).where(eq(members.memberCode, filters.memberCode)).limit(1);
    if (!member) return 0;
    memberId = member.id;
  }
  const [{ n }] = await tx
    .select({ n: count() })
    .from(auditEvents)
    .where(
      and(
        gte(auditEvents.createdAt, range.from),
        lt(auditEvents.createdAt, range.to),
        filters.actorId ? eq(auditEvents.actorUserId, filters.actorId) : undefined,
        memberId ? eq(auditEvents.memberId, memberId) : undefined,
        filters.action ? eq(auditEvents.action, filters.action) : undefined,
        filters.outcome ? eq(auditEvents.outcome, filters.outcome) : undefined,
      ),
    );
  return Number(n);
}

/** The newest `take` events of one club (the page is cut after merging clubs). */
export async function clubAuditWindow(tx: Tx, filters: AuditFilters, range: AuditRange, take: number): Promise<AuditRow[]> {
  return (await searchAudit(tx, filters, range, null, take)).rows;
}

/** Staff and admins who appear in a club's trail, for the "Who" filter. */
export async function clubActorsForFilter(tx: Tx): Promise<{ id: string; name: string }[]> {
  const rows = await tx.select({ id: users.id, first: users.firstName, last: users.lastName }).from(users).orderBy(users.firstName);
  return rows.map((r) => ({ id: r.id, name: `${r.first} ${r.last}`.trim() }));
}

export type SettingsHistoryRow = {
  id: string;
  at: Date;
  who: string | null;
  /** null: the organisation defaults. */
  club: string | null;
  details: unknown;
};

/** Organisation default changes, newest first. */
export async function orgSettingsHistory(tx: Tx, limit = 50): Promise<SettingsHistoryRow[]> {
  const rows = await tx
    .select({ id: orgAuditEvents.id, at: orgAuditEvents.createdAt, who: admins.name, details: orgAuditEvents.details })
    .from(orgAuditEvents)
    .leftJoin(admins, eq(admins.id, orgAuditEvents.adminId))
    .where(and(eq(orgAuditEvents.action, "ORG_RULES_UPDATED"), eq(orgAuditEvents.outcome, "success")))
    .orderBy(desc(orgAuditEvents.createdAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, club: null }));
}

/** A club's own settings changes (made from the Admin panel or the club), newest first. */
export async function clubSettingsHistory(tx: Tx, clubName: string, limit = 50): Promise<SettingsHistoryRow[]> {
  const rows = await tx
    .select({ id: auditEvents.id, at: auditEvents.createdAt, actorType: auditEvents.actorType, actorId: auditEvents.actorUserId, details: auditEvents.details })
    .from(auditEvents)
    .where(and(inArray(auditEvents.action, ["CLUB_RULES_UPDATED", "SETTINGS_UPDATED", "CLUB_SETTINGS_UPDATED"]), eq(auditEvents.outcome, "success")))
    .orderBy(desc(auditEvents.createdAt))
    .limit(limit);
  const staffIds = rows.filter((r) => r.actorType === "staff" && r.actorId).map((r) => r.actorId!);
  const adminIds = rows.filter((r) => r.actorType === "admin" && r.actorId).map((r) => r.actorId!);
  const staff = staffIds.length ? await tx.select({ id: users.id, first: users.firstName, last: users.lastName }).from(users).where(inArray(users.id, staffIds)) : [];
  const heads = adminIds.length ? await tx.select({ id: admins.id, name: admins.name }).from(admins).where(inArray(admins.id, adminIds)) : [];
  const names = new Map<string, string>([...staff.map((s) => [s.id, `${s.first} ${s.last}`.trim()] as const), ...heads.map((a) => [a.id, `${a.name} (admin)`] as const)]);
  return rows.map((r) => ({ id: r.id, at: r.at, who: r.actorId ? (names.get(r.actorId) ?? null) : null, club: clubName, details: r.details }));
}
