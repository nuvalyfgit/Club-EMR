import "server-only";

// Club reports: attendance, revenue, package sales, members to follow up and
// a simple forecast. Every function runs inside one club's scope (the Admin
// panel calls them per club and adds the results up).
import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { invoices, members, payments, subscriptions, users, visitSessions } from "@/lib/db/schema";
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
    .where(and(gte(visitSessions.checkInAt, range.from), lt(visitSessions.checkInAt, range.to), sql`coalesce(${visitSessions.closedReason}, '') <> 'cancelled'`, sql`${visitSessions.reversedAt} is null`))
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
    .where(and(gte(visitSessions.checkInAt, range.from), lt(visitSessions.checkInAt, range.to), sql`coalesce(${visitSessions.closedReason}, '') <> 'cancelled'`, sql`${visitSessions.reversedAt} is null`));
  const [m] = await tx.select({ n: sql<number>`count(*)::int` }).from(members).where(and(gte(members.createdAt, range.from), lt(members.createdAt, range.to)));
  const [r] = await tx
    .select({ net: sql<string>`coalesce(sum(case when ${payments.kind} = 'refund' then -${payments.amount} else ${payments.amount} end), 0)::numeric(12,2)::text` })
    .from(payments)
    .where(and(gte(payments.receivedAt, range.from), lt(payments.receivedAt, range.to)));
  const [i] = await tx
    .select({ billed: sql<string>`coalesce(sum(${invoices.total}), 0)::numeric(12,2)::text`, due: sql<string>`coalesce(sum(${invoices.total} - ${invoices.amountPaid} - ${invoices.writtenOff}), 0)::numeric(12,2)::text` })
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
      // Named in full: in a one-table select Drizzle writes ${members.id} as a bare "id" (the subquery's own).
      lastVisit: sql<string | null>`(select to_char(max(v.check_in_at), 'YYYY-MM-DD') from app.visit_sessions v where v.member_id = "members"."id")`,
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

// ---------------------------------------------------------------------------
// Leakage (RD-4), sales vs collections (RD-5) and key numbers (RD-6)
// ---------------------------------------------------------------------------

export type LeakageRow = {
  staffId: string | null;
  name: string;
  freeTrials: number;
  waived: number;
  undone: number;
  reversed: number;
  discounts: number;
  discountAmount: string;
  refunds: number;
  refundAmount: string;
  voids: number;
  voidAmount: string;
  writeOffs: number;
  writeOffAmount: string;
};

const amountOf = sql`case when e.details->>'amount' ~ '^[0-9]+(\\.[0-9]+)?$' then (e.details->>'amount')::numeric else 0 end`;

/**
 * Money and visits given away in a period, per staff member: free trials,
 * waived, undone and reversed visits, discounts, refunds (not reversals of a
 * mistaken payment), voids and write-offs. Self check-ins show as "Member".
 */
export async function leakage(tx: Tx, range: Range): Promise<LeakageRow[]> {
  const from = range.from.toISOString();
  const to = range.to.toISOString();
  const rows = await tx.execute<{ staff_id: string | null; kind: string; n: number; amount: string }>(sql`
    select check_in_by as staff_id, 'free_trial' as kind, count(*)::int as n, '0' as amount
      from app.visit_sessions
      where billing_status = 'free_trial' and check_in_at >= ${from}::timestamptz and check_in_at < ${to}::timestamptz
        and reversed_at is null and coalesce(closed_reason, '') <> 'cancelled'
      group by 1
    union all
    select e.actor_user_id, case e.action when 'VISIT_WAIVED' then 'waived' when 'VISIT_CANCELLED' then 'undone' when 'VISIT_REVERSED' then 'reversed' else 'write_off' end,
           count(*)::int, coalesce(sum(${amountOf}), 0)::numeric(12,2)::text
      from app.audit_events e
      where e.action in ('VISIT_WAIVED', 'VISIT_CANCELLED', 'VISIT_REVERSED', 'BALANCE_WRITTEN_OFF')
        and e.created_at >= ${from}::timestamptz and e.created_at < ${to}::timestamptz
      group by 1, 2
    union all
    select issued_by, 'discount', count(*)::int, coalesce(sum(discount), 0)::numeric(12,2)::text
      from app.invoices
      where discount > 0 and status <> 'void' and issued_at >= ${from}::timestamptz and issued_at < ${to}::timestamptz
      group by 1
    union all
    select received_by, 'refund', count(*)::int, coalesce(sum(amount), 0)::numeric(12,2)::text
      from app.payments
      where kind = 'refund' and coalesce(note, '') !~* '\\(payment [0-9a-f-]{36}\\)'
        and received_at >= ${from}::timestamptz and received_at < ${to}::timestamptz
      group by 1
    union all
    select voided_by, 'void', count(*)::int, coalesce(sum(total), 0)::numeric(12,2)::text
      from app.invoices
      where status = 'void' and voided_at >= ${from}::timestamptz and voided_at < ${to}::timestamptz
      group by 1`);
  const ids = [...new Set(rows.map((r) => r.staff_id).filter((v): v is string => Boolean(v)))];
  const names = new Map<string, string>();
  if (ids.length) {
    const people = await tx.select({ id: users.id, first: users.firstName, last: users.lastName }).from(users).where(inArray(users.id, ids));
    for (const p of people) names.set(p.id, `${p.first} ${p.last ?? ""}`.trim());
  }
  const by = new Map<string, { row: LeakageRow; minor: Record<string, number> }>();
  for (const r of rows) {
    const key = r.staff_id ?? "none";
    let entry = by.get(key);
    if (!entry) {
      entry = {
        row: { staffId: r.staff_id, name: r.staff_id ? (names.get(r.staff_id) ?? "Admin panel") : "Member (self check-in) / system", freeTrials: 0, waived: 0, undone: 0, reversed: 0, discounts: 0, discountAmount: "0.00", refunds: 0, refundAmount: "0.00", voids: 0, voidAmount: "0.00", writeOffs: 0, writeOffAmount: "0.00" },
        minor: { discount: 0, refund: 0, void: 0, write_off: 0 },
      };
      by.set(key, entry);
    }
    const n = Number(r.n);
    const m = toMinor(r.amount ?? "0");
    if (r.kind === "free_trial") entry.row.freeTrials += n;
    else if (r.kind === "waived") entry.row.waived += n;
    else if (r.kind === "undone") entry.row.undone += n;
    else if (r.kind === "reversed") entry.row.reversed += n;
    else if (r.kind === "discount") {
      entry.row.discounts += n;
      entry.minor.discount += m;
    } else if (r.kind === "refund") {
      entry.row.refunds += n;
      entry.minor.refund += m;
    } else if (r.kind === "void") {
      entry.row.voids += n;
      entry.minor.void += m;
    } else if (r.kind === "write_off") {
      entry.row.writeOffs += n;
      entry.minor.write_off += m;
    }
  }
  return [...by.values()]
    .map(({ row, minor }) => ({ ...row, discountAmount: fromMinor(minor.discount), refundAmount: fromMinor(minor.refund), voidAmount: fromMinor(minor.void), writeOffAmount: fromMinor(minor.write_off) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Sales in a period against money collected in it (RD-5). */
export async function salesVsCollections(tx: Tx, range: Range) {
  const [s] = await tx
    .select({
      invoices: sql<number>`count(*)::int`,
      sold: sql<string>`coalesce(sum(${invoices.total}), 0)::numeric(12,2)::text`,
      paidOnThem: sql<string>`coalesce(sum(${invoices.amountPaid}), 0)::numeric(12,2)::text`,
      writtenOff: sql<string>`coalesce(sum(${invoices.writtenOff}), 0)::numeric(12,2)::text`,
      owed: sql<string>`coalesce(sum(${invoices.total} - ${invoices.amountPaid} - ${invoices.writtenOff}), 0)::numeric(12,2)::text`,
      packages: sql<string>`coalesce(sum(${invoices.total}) filter (where ${invoices.kind} = 'package'), 0)::numeric(12,2)::text`,
      visits: sql<string>`coalesce(sum(${invoices.total}) filter (where ${invoices.kind} = 'single_visit'), 0)::numeric(12,2)::text`,
    })
    .from(invoices)
    .where(and(eq(invoices.status, "issued"), gte(invoices.issuedAt, range.from), lt(invoices.issuedAt, range.to)));
  return {
    invoices: Number(s?.invoices ?? 0),
    sold: s?.sold ?? "0.00",
    paidOnThem: s?.paidOnThem ?? "0.00",
    writtenOff: s?.writtenOff ?? "0.00",
    owed: s?.owed ?? "0.00",
    packages: s?.packages ?? "0.00",
    visits: s?.visits ?? "0.00",
  };
}

/** Visits per weekday (1 = Monday) and club-local hour, for the peak-hour grid. */
export async function visitHeatmap(tx: Tx, range: Range, timeZone: string) {
  const rows = await tx
    .select({
      dow: sql<number>`extract(isodow from ${visitSessions.checkInAt} at time zone ${timeZone})::int`,
      hour: sql<number>`extract(hour from ${visitSessions.checkInAt} at time zone ${timeZone})::int`,
      visits: sql<number>`count(*)::int`,
    })
    .from(visitSessions)
    .where(and(gte(visitSessions.checkInAt, range.from), lt(visitSessions.checkInAt, range.to), sql`coalesce(${visitSessions.closedReason}, '') <> 'cancelled'`, sql`${visitSessions.reversedAt} is null`))
    .groupBy(sql`1`, sql`2`);
  return rows.map((r) => ({ dow: Number(r.dow), hour: Number(r.hour), visits: Number(r.visits) }));
}

export type KeyNumbers = {
  activePaying: number;
  /** Of packages that ended in the period, how many were renewed (another bought from 7 days before to 15 days after). Null with none ended. */
  renewal: { ended: number; renewed: number };
  /** Members whose first free trial was in the period, and how many bought a package afterwards. */
  trials: { tried: number; converted: number };
  /** Members who joined in the period, and how many have bought a package. */
  joined: { joined: number; bought: number };
  coaches: { name: string; assessments: number }[];
  /** Members with two or more assessments: average change from first to latest. */
  weight: { members: number; avgChangeKg: number | null };
};

export async function keyNumbers(tx: Tx, input: { range: Range; from: string; to: string; today: string }): Promise<KeyNumbers> {
  const { range, from, to, today } = input;
  const [paying] = await tx.execute<{ n: number }>(sql`
    select count(distinct s.member_id)::int as n from app.subscriptions s join app.members m on m.id = s.member_id
    where m.status = 'active' and s.status = 'active' and (s.starts_on is null or s.starts_on <= ${today}::date) and (s.ends_on is null or s.ends_on >= ${today}::date)`);
  const [renewal] = await tx.execute<{ ended: number; renewed: number }>(sql`
    select count(*)::int as ended,
      count(*) filter (where exists (
        select 1 from app.subscriptions s2 where s2.member_id = s.member_id and s2.id <> s.id and s2.status <> 'cancelled'
          and s2.created_at >= (s.ends_on - 7)::timestamptz and s2.created_at < (s.ends_on + 16)::timestamptz))::int as renewed
    from app.subscriptions s
    where s.ends_on >= ${from}::date and s.ends_on <= ${to}::date and s.ends_on < ${today}::date and s.status in ('active', 'expired')`);
  const [trials] = await tx.execute<{ tried: number; converted: number }>(sql`
    with first_trial as (
      select member_id, min(check_in_at) as at from app.visit_sessions
      where billing_status = 'free_trial' and reversed_at is null and coalesce(closed_reason, '') <> 'cancelled'
      group by member_id)
    select count(*)::int as tried,
      count(*) filter (where exists (select 1 from app.subscriptions s where s.member_id = f.member_id and s.status <> 'cancelled' and s.created_at >= f.at))::int as converted
    from first_trial f where f.at >= ${range.from.toISOString()}::timestamptz and f.at < ${range.to.toISOString()}::timestamptz`);
  const [joined] = await tx.execute<{ joined: number; bought: number }>(sql`
    select count(*)::int as joined,
      count(*) filter (where exists (select 1 from app.subscriptions s where s.member_id = m.id and s.status <> 'cancelled'))::int as bought
    from app.members m where m.created_at >= ${range.from.toISOString()}::timestamptz and m.created_at < ${range.to.toISOString()}::timestamptz`);
  const coaches = await tx.execute<{ name: string | null; n: number }>(sql`
    select trim(u.first_name || ' ' || coalesce(u.last_name, '')) as name, count(*)::int as n
    from app.nutrition_assessments a left join app.users u on u.id = a.assessed_by
    where a.voided_at is null and a.assessed_on >= ${from}::date and a.assessed_on <= ${to}::date
    group by 1 order by 2 desc`);
  const [weight] = await tx.execute<{ members: number; avg: string | null }>(sql`
    with ranked as (
      select member_id, weight_kg,
        row_number() over (partition by member_id order by assessed_on, created_at) as first_n,
        row_number() over (partition by member_id order by assessed_on desc, created_at desc) as last_n,
        count(*) over (partition by member_id) as total
      from app.nutrition_assessments where voided_at is null)
    select count(*)::int as members, round(avg(l.weight_kg - f.weight_kg), 1)::text as avg
    from ranked f join ranked l on l.member_id = f.member_id and l.last_n = 1
    where f.first_n = 1 and f.total >= 2
      and exists (select 1 from app.nutrition_assessments x where x.member_id = f.member_id and x.voided_at is null and x.assessed_on >= ${from}::date and x.assessed_on <= ${to}::date)`);
  return {
    activePaying: Number(paying?.n ?? 0),
    renewal: { ended: Number(renewal?.ended ?? 0), renewed: Number(renewal?.renewed ?? 0) },
    trials: { tried: Number(trials?.tried ?? 0), converted: Number(trials?.converted ?? 0) },
    joined: { joined: Number(joined?.joined ?? 0), bought: Number(joined?.bought ?? 0) },
    coaches: coaches.map((c) => ({ name: c.name || "Admin panel", assessments: Number(c.n) })),
    weight: { members: Number(weight?.members ?? 0), avgChangeKg: weight?.avg === null || weight?.avg === undefined ? null : Number(weight.avg) },
  };
}
