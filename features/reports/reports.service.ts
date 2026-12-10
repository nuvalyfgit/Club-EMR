import "server-only";

// Club reports: attendance, revenue, package sales, members to follow up and
// a simple forecast. Every function runs inside one club's scope (the Admin
// panel calls them per club and adds the results up).
import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { invoices, members, payments, subscriptions, visitSessions } from "@/lib/db/schema";
import type { RuleValues } from "@/lib/club-rules/registry";
import { fromMinor, toMinor } from "@/lib/money";
import { addDaysToDateString } from "@/lib/time";

export type Range = { from: Date; to: Date };

/** Visits, distinct members and average minutes inside per club-local day (days without visits are left out). */
export async function visitsByDay(tx: Tx, range: Range, timeZone: string) {
  const rows = await tx
    .select({
      day: sql<string>`to_char(${visitSessions.checkInAt} at time zone ${timeZone}, 'YYYY-MM-DD')`,
      visits: sql<number>`count(*)::int`,
      members: sql<number>`count(distinct ${visitSessions.memberId})::int`,
      avgMinutes: sql<number | null>`round(avg(${visitSessions.durationMinutes}) filter (where ${visitSessions.status} = 'closed'))::int`,
    })
    .from(visitSessions)
    .where(and(gte(visitSessions.checkInAt, range.from), lt(visitSessions.checkInAt, range.to), sql`coalesce(${visitSessions.closedReason}, '') <> 'cancelled'`))
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  return rows.map((r) => ({ day: r.day, visits: Number(r.visits), members: Number(r.members), avgMinutes: r.avgMinutes === null ? null : Number(r.avgMinutes) }));
}

/** Money in (payments minus refunds) per club-local day. */
export async function revenueByDay(tx: Tx, range: Range, timeZone: string) {
  const rows = await tx
    .select({
      day: sql<string>`to_char(${payments.receivedAt} at time zone ${timeZone}, 'YYYY-MM-DD')`,
      net: sql<string>`coalesce(sum(case when ${payments.kind} = 'refund' then -${payments.amount} else ${payments.amount} end), 0)::numeric(12,2)::text`,
    })
    .from(payments)
    .where(and(gte(payments.receivedAt, range.from), lt(payments.receivedAt, range.to)))
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  return rows.map((r) => ({ day: r.day, net: r.net }));
}

export async function periodTotals(tx: Tx, range: Range) {
  const [v] = await tx
    .select({ visits: sql<number>`count(*)::int`, members: sql<number>`count(distinct ${visitSessions.memberId})::int` })
    .from(visitSessions)
    .where(and(gte(visitSessions.checkInAt, range.from), lt(visitSessions.checkInAt, range.to), sql`coalesce(${visitSessions.closedReason}, '') <> 'cancelled'`));
  const [m] = await tx.select({ n: sql<number>`count(*)::int` }).from(members).where(and(gte(members.createdAt, range.from), lt(members.createdAt, range.to)));
  const [r] = await tx
    .select({ net: sql<string>`coalesce(sum(case when ${payments.kind} = 'refund' then -${payments.amount} else ${payments.amount} end), 0)::numeric(12,2)::text` })
    .from(payments)
    .where(and(gte(payments.receivedAt, range.from), lt(payments.receivedAt, range.to)));
  const [i] = await tx
    .select({ billed: sql<string>`coalesce(sum(${invoices.total}), 0)::numeric(12,2)::text`, due: sql<string>`coalesce(sum(${invoices.total} - ${invoices.amountPaid}), 0)::numeric(12,2)::text` })
    .from(invoices)
    .where(and(eq(invoices.status, "issued"), gte(invoices.issuedAt, range.from), lt(invoices.issuedAt, range.to)));
  return { visits: Number(v?.visits ?? 0), activeMembers: Number(v?.members ?? 0), newMembers: Number(m?.n ?? 0), collected: r?.net ?? "0", billed: i?.billed ?? "0", due: i?.due ?? "0" };
}

/** Packages sold in the period, by package name (void invoices excluded). */
export async function packageSales(tx: Tx, range: Range) {
  const rows = await tx
    .select({
      name: sql<string>`${subscriptions.planSnapshot}->>'name'`,
      sold: sql<number>`count(*)::int`,
      value: sql<string>`coalesce(sum(${invoices.total}), 0)::numeric(12,2)::text`,
    })
    .from(subscriptions)
    .innerJoin(invoices, eq(invoices.id, subscriptions.invoiceId))
    .where(and(gte(subscriptions.createdAt, range.from), lt(subscriptions.createdAt, range.to), eq(invoices.status, "issued")))
    .groupBy(sql`1`)
    .orderBy(sql`2 desc`);
  return rows.map((r) => ({ name: r.name ?? "Package", sold: Number(r.sold), value: r.value }));
}

/** Active members with a running package and no visit for `days` days. */
export async function noShows(tx: Tx, today: string, days: number, limit = 50) {
  const since = addDaysToDateString(today, -days);
  return tx
    .select({
      id: members.id,
      memberCode: members.memberCode,
      fullName: members.fullName,
      mobile: members.mobile,
      lastVisit: sql<string | null>`(select to_char(max(v.check_in_at), 'YYYY-MM-DD') from app.visit_sessions v where v.member_id = ${members.id})`,
    })
    .from(members)
    .where(
      and(
        eq(members.status, "active"),
        sql`exists (select 1 from app.subscriptions s where s.member_id = ${members.id} and s.status = 'active' and (s.starts_on is null or s.starts_on <= ${today}) and (s.ends_on is null or s.ends_on >= ${today}))`,
        sql`not exists (select 1 from app.visit_sessions v where v.member_id = ${members.id} and v.check_in_at >= ${since}::date)`,
      ),
    )
    .limit(limit);
}

/** Members with at least `visits` visits in the last `days` days. */
export async function regulars(tx: Tx, today: string, visits: number, days: number, timeZone: string) {
  const since = addDaysToDateString(today, -(days - 1));
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(
      sql`(select ${visitSessions.memberId} from ${visitSessions} where (${visitSessions.checkInAt} at time zone ${timeZone})::date >= ${since}::date and coalesce(${visitSessions.closedReason}, '') <> 'cancelled' group by ${visitSessions.memberId} having count(*) >= ${visits}) r`,
    );
  return Number(row?.n ?? 0);
}

export type ForecastWeek = { weekStart: string; ending: number; expectedRenewals: number; expectedRevenue: string; expectedVisits: number };

/**
 * The next four weeks: packages ending each week, renewals expected at the
 * club's renewal rate over the last 90 days, their value at today's package
 * prices, and visits at the recent daily average. An estimate, labelled as such.
 */
export async function forecast(tx: Tx, today: string, timeZone: string, rules: RuleValues): Promise<{ weeks: ForecastWeek[]; renewalRate: number; dailyVisits: number }> {
  const from90 = addDaysToDateString(today, -90);
  const [rate] = await tx
    .select({
      ended: sql<number>`count(*)::int`,
      renewed: sql<number>`count(*) filter (where exists (select 1 from app.subscriptions s2 where s2.member_id = ${subscriptions.memberId} and s2.id <> ${subscriptions.id} and s2.created_at >= (${subscriptions.endsOn} - 7)::timestamptz and s2.created_at < (${subscriptions.endsOn} + 15)::timestamptz))::int`,
    })
    .from(subscriptions)
    .where(and(sql`${subscriptions.endsOn} >= ${from90}::date`, sql`${subscriptions.endsOn} < ${today}::date`, sql`${subscriptions.status} in ('active','expired')`));
  const renewalRate = rate && Number(rate.ended) > 0 ? Number(rate.renewed) / Number(rate.ended) : 0.5;

  const [daily] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(visitSessions)
    .where(and(sql`(${visitSessions.checkInAt} at time zone ${timeZone})::date >= ${addDaysToDateString(today, -28)}::date`, sql`(${visitSessions.checkInAt} at time zone ${timeZone})::date < ${today}::date`));
  const dailyVisits = Number(daily?.n ?? 0) / 28;

  const ending = await tx
    .select({ endsOn: subscriptions.endsOn, price: sql<string>`${subscriptions.planSnapshot}->>'price'` })
    .from(subscriptions)
    .where(and(eq(subscriptions.status, "active"), sql`${subscriptions.endsOn} >= ${today}::date`, sql`${subscriptions.endsOn} < ${addDaysToDateString(today, 28)}::date`));

  const weeks: ForecastWeek[] = [];
  for (let w = 0; w < 4; w++) {
    const start = addDaysToDateString(today, w * 7);
    const end = addDaysToDateString(today, (w + 1) * 7);
    const inWeek = ending.filter((e) => e.endsOn && e.endsOn >= start && e.endsOn < end);
    const value = inWeek.reduce((n, e) => n + toMinor(e.price ?? "0"), 0);
    weeks.push({
      weekStart: start,
      ending: inWeek.length,
      expectedRenewals: Math.round(inWeek.length * renewalRate),
      expectedRevenue: fromMinor(Math.round(value * renewalRate)),
      expectedVisits: Math.round(dailyVisits * 7),
    });
  }
  void rules;
  return { weeks, renewalRate, dailyVisits };
}
