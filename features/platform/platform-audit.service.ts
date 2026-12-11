import "server-only";

// The Super Admin audit trail (platform.audit_events): every operator action,
// filterable and paged, and the same rows for CSV export.
import { and, desc, eq, gte, ilike, lt, or, sql, type SQL } from "drizzle-orm";
import type { Queryable } from "@/lib/db";
import { operators, organizations, platformAuditEvents } from "@/lib/db/schema";
import { addDaysToDateString, isValidDateString, zonedTimeToUtc } from "@/lib/time";

export type PlatformAuditFilter = {
  action?: string;
  operatorId?: string;
  targetType?: string;
  outcome?: "success" | "denied" | "error";
  /** Free text: a target id, an organisation code or name. */
  q?: string;
  from?: string;
  to?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads the filter from a page's query string, dropping anything malformed. */
export function parsePlatformAuditFilter(params: Record<string, string | undefined>): PlatformAuditFilter {
  const outcome = params.outcome === "success" || params.outcome === "denied" || params.outcome === "error" ? params.outcome : undefined;
  return {
    action: params.action && /^[A-Z0-9_]{2,100}$/.test(params.action) ? params.action : undefined,
    operatorId: params.operator && UUID.test(params.operator) ? params.operator : undefined,
    targetType: params.target && /^[a-z_]{2,50}$/.test(params.target) ? params.target : undefined,
    outcome,
    q: params.q?.trim().slice(0, 100) || undefined,
    from: params.from && isValidDateString(params.from) ? params.from : undefined,
    to: params.to && isValidDateString(params.to) ? params.to : undefined,
  };
}

function where(filter: PlatformAuditFilter, timeZone: string): SQL | undefined {
  const conditions: (SQL | undefined)[] = [
    filter.action ? eq(platformAuditEvents.action, filter.action) : undefined,
    filter.operatorId ? eq(platformAuditEvents.operatorId, filter.operatorId) : undefined,
    filter.targetType ? eq(platformAuditEvents.targetType, filter.targetType) : undefined,
    filter.outcome ? eq(platformAuditEvents.outcome, filter.outcome) : undefined,
    filter.from ? gte(platformAuditEvents.createdAt, zonedTimeToUtc(filter.from, "00:00", timeZone)) : undefined,
    filter.to ? lt(platformAuditEvents.createdAt, zonedTimeToUtc(addDaysToDateString(filter.to, 1), "00:00", timeZone)) : undefined,
  ];
  if (filter.q) {
    const like = `%${filter.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(
      or(
        ilike(platformAuditEvents.targetId, like),
        sql`exists (select 1 from ${organizations} o where o.id::text = ${platformAuditEvents.targetId} and (o.code ilike ${like} or o.name ilike ${like}))`,
      ),
    );
  }
  return and(...conditions);
}

export async function countPlatformAudit(db: Queryable, filter: PlatformAuditFilter, timeZone: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(platformAuditEvents).where(where(filter, timeZone));
  return Number(row?.n ?? 0);
}

export async function listPlatformAudit(db: Queryable, filter: PlatformAuditFilter, timeZone: string, limit: number, offset = 0) {
  return db
    .select({
      id: platformAuditEvents.id,
      action: platformAuditEvents.action,
      targetType: platformAuditEvents.targetType,
      targetId: platformAuditEvents.targetId,
      outcome: platformAuditEvents.outcome,
      details: platformAuditEvents.details,
      ipAddress: platformAuditEvents.ipAddress,
      createdAt: platformAuditEvents.createdAt,
      operatorId: platformAuditEvents.operatorId,
      operatorName: operators.name,
      operatorEmail: operators.email,
      organizationName: organizations.name,
      organizationCode: organizations.code,
    })
    .from(platformAuditEvents)
    .leftJoin(operators, eq(operators.id, platformAuditEvents.operatorId))
    .leftJoin(organizations, sql`${platformAuditEvents.targetType} = 'organization' and ${organizations.id}::text = ${platformAuditEvents.targetId}`)
    .where(where(filter, timeZone))
    .orderBy(desc(platformAuditEvents.createdAt))
    .limit(limit)
    .offset(offset);
}

/** Choices for the filters: actions seen so far and every operator. */
export async function platformAuditFilterOptions(db: Queryable) {
  const actions = await db.selectDistinct({ action: platformAuditEvents.action }).from(platformAuditEvents).orderBy(platformAuditEvents.action);
  const targets = await db.selectDistinct({ targetType: platformAuditEvents.targetType }).from(platformAuditEvents).orderBy(platformAuditEvents.targetType);
  const people = await db.select({ id: operators.id, name: operators.name }).from(operators).orderBy(operators.name);
  return {
    actions: actions.map((a) => a.action),
    targets: targets.map((t) => t.targetType).filter((t): t is string => Boolean(t)),
    operators: people,
  };
}
