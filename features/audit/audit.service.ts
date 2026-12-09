import "server-only";

// Reading a club's audit trail. Read-only: the table itself is append-only in
// the database. Nutrition details are withheld (audit-rules.ts).
import { and, asc, desc, eq, gte, lt, or } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { admins, auditEvents, members, users } from "@/lib/db/schema";
import { categoryOf, redactDetails, type AuditFilters } from "./audit-rules";

export type AuditRange = { from: Date; to: Date };

export async function listStaffForFilter(tx: Tx) {
  const rows = await tx
    .select({ id: users.id, firstName: users.firstName, lastName: users.lastName })
    .from(users)
    .orderBy(asc(users.firstName), asc(users.lastName));
  return rows.map((r) => ({ id: r.id, name: `${r.firstName} ${r.lastName}`.trim() }));
}

export type AuditRow = {
  id: string;
  createdAt: Date;
  action: string;
  category: ReturnType<typeof categoryOf>;
  outcome: string;
  severity: string;
  actorType: string;
  actorName: string | null;
  memberCode: string | null;
  memberName: string | null;
  details: Record<string, unknown> | null;
  ipAddress: string | null;
};

export type AuditPage = { rows: AuditRow[]; nextCursor: string | null; memberNotFound: boolean };

/** One page of a club's events, newest first. The cursor is "<iso time>|<id>". */
export async function searchAudit(tx: Tx, filters: AuditFilters, range: AuditRange, cursor: string | null, limit = 50): Promise<AuditPage> {
  let memberId: string | undefined;
  if (filters.memberCode) {
    const [member] = await tx.select({ id: members.id }).from(members).where(eq(members.memberCode, filters.memberCode)).limit(1);
    if (!member) return { rows: [], nextCursor: null, memberNotFound: true };
    memberId = member.id;
  }

  const conditions = [
    gte(auditEvents.createdAt, range.from),
    lt(auditEvents.createdAt, range.to),
    filters.actorId ? eq(auditEvents.actorUserId, filters.actorId) : undefined,
    memberId ? eq(auditEvents.memberId, memberId) : undefined,
    filters.action ? eq(auditEvents.action, filters.action) : undefined,
    filters.outcome ? eq(auditEvents.outcome, filters.outcome) : undefined,
  ];
  if (cursor) {
    const [time, id] = cursor.split("|");
    const at = new Date(time);
    if (!Number.isNaN(at.getTime()) && /^[0-9a-f-]{36}$/i.test(id ?? "")) {
      conditions.push(or(lt(auditEvents.createdAt, at), and(eq(auditEvents.createdAt, at), lt(auditEvents.id, id))));
    }
  }

  const rows = await tx
    .select({
      event: auditEvents,
      staffFirst: users.firstName,
      staffLast: users.lastName,
      adminName: admins.name,
      memberCode: members.memberCode,
      memberName: members.fullName,
    })
    .from(auditEvents)
    .leftJoin(users, and(eq(users.id, auditEvents.actorUserId), eq(auditEvents.actorType, "staff")))
    .leftJoin(admins, and(eq(admins.id, auditEvents.actorUserId), eq(auditEvents.actorType, "admin")))
    .leftJoin(members, eq(members.id, auditEvents.memberId))
    .where(and(...conditions))
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    rows: page.map((r) => ({
      id: r.event.id,
      createdAt: r.event.createdAt,
      action: r.event.action,
      category: categoryOf(r.event.action),
      outcome: r.event.outcome,
      severity: r.event.severity,
      actorType: r.event.actorType,
      actorName:
        r.event.actorType === "staff" && r.staffFirst
          ? `${r.staffFirst} ${r.staffLast ?? ""}`.trim()
          : r.event.actorType === "admin"
            ? `${r.adminName ?? "Admin"} (admin)`
            : r.event.actorType === "member"
              ? "Member (phone)"
              : r.event.actorType === "system"
                ? "System"
                : null,
      memberCode: r.memberCode,
      memberName: r.memberName,
      details: redactDetails(r.event.action, r.event.details),
      ipAddress: r.event.ipAddress,
    })),
    nextCursor: rows.length > limit && last ? `${last.event.createdAt.toISOString()}|${last.event.id}` : null,
    memberNotFound: false,
  };
}
