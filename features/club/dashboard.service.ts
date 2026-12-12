import "server-only";

// Reception dashboard and renewal alerts: who is inside, what needs a
// decision, and which packages are running out.
import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { members, subscriptions, visitSessions } from "@/lib/db/schema";
import type { RuleValues } from "@/lib/club-rules/registry";
import { addDaysToDateString } from "@/lib/time";
import { daysBetween, visitsRemaining } from "@/features/attendance/visit-rules";

export type RenewalAlert = {
  memberId: string;
  memberCode: string;
  fullName: string;
  mobile: string;
  packageName: string;
  endsOn: string | null;
  remaining: number;
  /** expiring: ends within the alert window; low_visits: nearly or fully used up. */
  reason: "expiring" | "low_visits";
  daysLeft: number | null;
};

/** "ends today", "ends in 3 days", "2 visits left", "no visits left". */
export function alertText(a: Pick<RenewalAlert, "reason" | "daysLeft" | "remaining">): string {
  if (a.reason === "expiring" && a.daysLeft !== null) return a.daysLeft === 0 ? "ends today" : `ends in ${a.daysLeft} day${a.daysLeft === 1 ? "" : "s"}`;
  return a.remaining === 0 ? "no visits left" : `${a.remaining} visit${a.remaining === 1 ? "" : "s"} left`;
}

/**
 * "Ending soon", the one definition used by the dashboard, Renewals, the
 * Members filter, exports and the daily email: a package running today (not
 * past its last day) that ends within the club's alert days or has its
 * low-visits number or fewer left, for an active member who has not already
 * bought the next package. A package past its last day is "Ended, not
 * renewed" instead. `sub` is the SQL name of the subscriptions row.
 */
export function endingSoonSql(sub: string, today: string, rules: Pick<RuleValues, "alerts.expiryDays" | "alerts.lowVisits">) {
  const s = sql.raw(sub);
  const horizon = addDaysToDateString(today, rules["alerts.expiryDays"]);
  return sql`(${s}.status = 'active'
    and (${s}.starts_on is null or ${s}.starts_on <= ${today})
    and (${s}.ends_on is null or ${s}.ends_on >= ${today})
    and (${s}.ends_on <= ${horizon} or (${s}.visits_allocated - ${s}.visits_consumed - ${s}.visits_reserved) <= ${rules["alerts.lowVisits"]})
    and exists (select 1 from app.members em where em.id = ${s}.member_id and em.status = 'active')
    and not exists (
      select 1 from app.subscriptions nx
      where nx.member_id = ${s}.member_id and nx.id <> ${s}.id
        and nx.status in ('active', 'pending_payment') and (nx.starts_on is null or nx.starts_on > ${today})
    ))`;
}

/** The same words wherever "ending soon" is shown. */
export function endingSoonDescription(rules: Pick<RuleValues, "alerts.expiryDays" | "alerts.lowVisits">): string {
  const d = rules["alerts.expiryDays"];
  const n = rules["alerts.lowVisits"];
  return `Packages that end within ${d} day${d === 1 ? "" : "s"} or have ${n} or fewer visit${n === 1 ? "" : "s"} left, not yet renewed.`;
}

/** How many members are "ending soon" (see endingSoonSql). */
export async function countEndingSoon(tx: Tx, today: string, rules: RuleValues): Promise<number> {
  const [row] = await tx.select({ n: sql<number>`count(distinct ${subscriptions.memberId})::int` }).from(subscriptions).where(endingSoonSql('"subscriptions"', today, rules));
  return Number(row?.n ?? 0);
}

/** The members "ending soon" (see endingSoonSql), soonest end first, one row per member. */
export async function renewalAlerts(tx: Tx, today: string, rules: RuleValues, limit = 100): Promise<RenewalAlert[]> {
  const rows = await tx
    .select({
      memberId: members.id,
      memberCode: members.memberCode,
      fullName: members.fullName,
      mobile: members.mobile,
      planSnapshot: subscriptions.planSnapshot,
      endsOn: subscriptions.endsOn,
      visitsAllocated: subscriptions.visitsAllocated,
      visitsConsumed: subscriptions.visitsConsumed,
      visitsReserved: subscriptions.visitsReserved,
    })
    .from(subscriptions)
    .innerJoin(members, eq(members.id, subscriptions.memberId))
    .where(endingSoonSql('"subscriptions"', today, rules))
    .orderBy(subscriptions.endsOn, members.fullName)
    .limit(limit);
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r.memberId) && seen.add(r.memberId)).map((r) => {
    const remaining = visitsRemaining(r);
    const daysLeft = r.endsOn ? daysBetween(today, r.endsOn) : null;
    return {
      memberId: r.memberId,
      memberCode: r.memberCode,
      fullName: r.fullName,
      mobile: r.mobile,
      packageName: (r.planSnapshot as { name?: string } | null)?.name ?? "Package",
      endsOn: r.endsOn,
      remaining,
      reason: daysLeft !== null && daysLeft <= rules["alerts.expiryDays"] ? "expiring" : "low_visits",
      daysLeft,
    };
  });
}

export async function visitsBetween(tx: Tx, range: { from: Date; to: Date }): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(visitSessions)
    .where(and(gte(visitSessions.checkInAt, range.from), lt(visitSessions.checkInAt, range.to), sql`coalesce(${visitSessions.closedReason}, '') <> 'cancelled'`, sql`${visitSessions.reversedAt} is null`));
  return Number(row?.n ?? 0);
}

export async function newMembersBetween(tx: Tx, range: { from: Date; to: Date }): Promise<number> {
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(members).where(and(gte(members.createdAt, range.from), lt(members.createdAt, range.to)));
  return Number(row?.n ?? 0);
}

/**
 * Members who tapped "Request renewal" on their phone in the last `days` days
 * and have not been sold a package since (MB-13): newest first.
 */
export async function renewalRequests(tx: Tx, days = 7, limit = 10) {
  const rows = await tx.execute<{ member_id: string; full_name: string; mobile: string; asked_at: Date | string }>(sql`
    select distinct on (e.member_id) e.member_id, m.full_name, m.mobile, e.created_at as asked_at
    from app.audit_events e
    join app.members m on m.id = e.member_id
    where e.action = 'RENEWAL_REQUESTED'
      and e.created_at >= now() - make_interval(days => ${days})
      and not exists (select 1 from app.subscriptions s where s.member_id = e.member_id and s.created_at > e.created_at)
    order by e.member_id, e.created_at desc`);
  return rows
    .map((r) => ({ memberId: r.member_id, fullName: r.full_name, mobile: r.mobile, askedAt: new Date(r.asked_at) }))
    .sort((a, b) => b.askedAt.getTime() - a.askedAt.getTime())
    .slice(0, limit);
}
