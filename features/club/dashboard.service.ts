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
  reason: "expiring" | "low_visits";
  daysLeft: number | null;
};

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
      reason: daysLeft !== null && daysLeft <= rules["alerts.expiryDays"] ? "expiring" : "low_visits",
      daysLeft,
    };
  });
}

export async function visitsBetween(tx: Tx, range: { from: Date; to: Date }): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(visitSessions)
    .where(and(gte(visitSessions.checkInAt, range.from), lt(visitSessions.checkInAt, range.to), sql`coalesce(${visitSessions.closedReason}, '') <> 'cancelled'`));
  return Number(row?.n ?? 0);
}

export async function newMembersBetween(tx: Tx, range: { from: Date; to: Date }): Promise<number> {
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(members).where(and(gte(members.createdAt, range.from), lt(members.createdAt, range.to)));
  return Number(row?.n ?? 0);
}
