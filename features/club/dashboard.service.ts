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
  /** ended: the last day has passed (not renewed); expiring: ends within the alert window; low_visits: nearly used up. */
  reason: "ended" | "expiring" | "low_visits";
  /** Negative once the package has ended (-5 = ended 5 days ago). */
  daysLeft: number | null;
};

/** "ends today", "ends in 3 days", "ended 5 days ago", "2 visits left". */
export function alertText(a: Pick<RenewalAlert, "reason" | "daysLeft" | "remaining">): string {
  if (a.reason === "ended" && a.daysLeft !== null) {
    const ago = -a.daysLeft;
    return ago === 1 ? "ended yesterday" : `ended ${ago} days ago`;
  }
  if (a.reason === "expiring" && a.daysLeft !== null) return a.daysLeft === 0 ? "ends today" : `ends in ${a.daysLeft} day${a.daysLeft === 1 ? "" : "s"}`;
  return `${a.remaining} visit${a.remaining === 1 ? "" : "s"} left`;
}

/**
 * Members whose active package ends within the alert window or is nearly used
 * up, and who have not already bought the next one.
 */
export async function renewalAlerts(tx: Tx, today: string, rules: RuleValues, limit = 100): Promise<RenewalAlert[]> {
  const horizon = addDaysToDateString(today, rules["alerts.expiryDays"]);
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
    .where(
      and(
        eq(subscriptions.status, "active"),
        eq(members.status, "active"),
        sql`(${subscriptions.startsOn} is null or ${subscriptions.startsOn} <= ${today})`,
        sql`(${subscriptions.endsOn} <= ${horizon} or (${subscriptions.visitsAllocated} - ${subscriptions.visitsConsumed} - ${subscriptions.visitsReserved}) <= ${rules["alerts.lowVisits"]})`,
        // Not already renewed: no other package starting later or waiting for payment.
        sql`not exists (select 1 from app.subscriptions s2 where s2.member_id = ${subscriptions.memberId} and s2.id <> ${subscriptions.id} and s2.status in ('active','pending_payment') and (s2.starts_on is null or s2.starts_on > ${today}))`,
      ),
    )
    .orderBy(subscriptions.endsOn)
    .limit(limit);
  return rows.map((r) => {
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
      reason: daysLeft !== null && daysLeft < 0 ? "ended" : daysLeft !== null && daysLeft <= rules["alerts.expiryDays"] ? "expiring" : "low_visits",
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
