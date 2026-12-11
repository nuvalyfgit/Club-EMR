import "server-only";

// Renewals and lapsed members (UI-3, RD-3, F-4): members whose package ended
// without a renewal, and the follow-up log reception keeps for each
// ("called, will come Monday").
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { memberFollowups, members, subscriptions } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { addDaysToDateString } from "@/lib/time";

export const FOLLOWUP_TOPICS = ["renewal", "dues", "no_show", "assessment", "general"] as const;
export const FOLLOWUP_CHANNELS = ["whatsapp", "call", "in_person", "email", "sms"] as const;
export type FollowupTopic = (typeof FOLLOWUP_TOPICS)[number];
export type FollowupChannel = (typeof FOLLOWUP_CHANNELS)[number];

export const FOLLOWUP_TOPIC_LABELS: Record<FollowupTopic, string> = { renewal: "Renewal", dues: "Dues", no_show: "Not visiting", assessment: "Assessment", general: "General" };
export const FOLLOWUP_CHANNEL_LABELS: Record<FollowupChannel, string> = { whatsapp: "WhatsApp", call: "Phone call", in_person: "In person", email: "Email", sms: "SMS" };

export type LapsedRow = {
  memberId: string;
  memberCode: string;
  fullName: string;
  mobile: string;
  packageName: string;
  endsOn: string;
  unused: number;
  lastVisit: Date | null;
  lastFollowup: { createdAt: Date; channel: string; note: string | null; nextOn: string | null } | null;
};

/**
 * Members whose latest package ended (on or before yesterday) within the last
 * `days` days and who have nothing running, starting later or waiting for
 * payment. Newest endings first.
 */
function lapsedWhere(today: string, days: number) {
  return sql`
    ${members.status} = 'active'
    and ${subscriptions.endsOn} < ${today}
    and ${subscriptions.endsOn} >= ${addDaysToDateString(today, -days)}
    and ${subscriptions.status} in ('active', 'expired')
    and not exists (
      select 1 from app.subscriptions s2
      where s2.member_id = ${subscriptions.memberId}
        and s2.status in ('active', 'pending_payment')
        and (s2.ends_on is null or s2.ends_on >= ${today})
    )
    and not exists (
      select 1 from app.subscriptions s3
      where s3.member_id = ${subscriptions.memberId}
        and s3.status in ('active', 'expired')
        and s3.ends_on > ${subscriptions.endsOn}
    )`;
}

export async function countLapsed(tx: Tx, today: string, days: number): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(distinct ${subscriptions.memberId})::int` })
    .from(subscriptions)
    .innerJoin(members, eq(members.id, subscriptions.memberId))
    .where(lapsedWhere(today, days));
  return Number(row?.n ?? 0);
}

export async function lapsedMembers(tx: Tx, today: string, days: number, limit = 50, offset = 0): Promise<LapsedRow[]> {
  const base = tx
    .selectDistinctOn([subscriptions.memberId], {
      memberId: sql<string>`${members.id}`.as("member_id"),
      memberCode: sql<string>`${members.memberCode}`.as("member_code"),
      fullName: sql<string>`${members.fullName}`.as("full_name"),
      mobile: sql<string>`${members.mobile}`.as("mobile"),
      planName: sql<string | null>`${subscriptions.planSnapshot}->>'name'`.as("plan_name"),
      endsOn: sql<string>`${subscriptions.endsOn}`.as("ends_on"),
      unused: sql<number>`greatest(${subscriptions.visitsAllocated} - ${subscriptions.visitsConsumed} - ${subscriptions.visitsReserved}, 0)::int`.as("unused"),
      lastVisit: sql<string | null>`(select max(v.check_in_at) from app.visit_sessions v where v.member_id = ${members.id} and v.reversed_at is null and coalesce(v.closed_reason, '') <> 'cancelled')`.as("last_visit"),
    })
    .from(subscriptions)
    .innerJoin(members, eq(members.id, subscriptions.memberId))
    .where(lapsedWhere(today, days))
    .orderBy(subscriptions.memberId, desc(subscriptions.endsOn))
    .as("lapsed");
  const rows = await tx.select().from(base).orderBy(desc(base.endsOn), base.fullName).limit(limit).offset(offset);
  const latest = await latestFollowups(tx, rows.map((r) => r.memberId));
  return rows.map((r) => ({
    memberId: r.memberId,
    memberCode: r.memberCode,
    fullName: r.fullName,
    mobile: r.mobile,
    packageName: r.planName ?? "Package",
    endsOn: String(r.endsOn),
    unused: Number(r.unused),
    lastVisit: r.lastVisit ? new Date(r.lastVisit) : null,
    lastFollowup: latest.get(r.memberId) ?? null,
  }));
}

/** The most recent follow-up per member. */
export async function latestFollowups(tx: Tx, memberIds: string[]) {
  const map = new Map<string, { createdAt: Date; channel: string; note: string | null; nextOn: string | null }>();
  if (memberIds.length === 0) return map;
  const rows = await tx
    .selectDistinctOn([memberFollowups.memberId], {
      memberId: memberFollowups.memberId,
      createdAt: memberFollowups.createdAt,
      channel: memberFollowups.channel,
      note: memberFollowups.note,
      nextOn: memberFollowups.nextOn,
    })
    .from(memberFollowups)
    .where(inArray(memberFollowups.memberId, memberIds))
    .orderBy(memberFollowups.memberId, desc(memberFollowups.createdAt));
  for (const r of rows) map.set(r.memberId, { createdAt: r.createdAt, channel: r.channel, note: r.note, nextOn: r.nextOn });
  return map;
}

export async function addFollowup(
  tx: Tx,
  input: { clinicId: string; memberId: string; topic: FollowupTopic; channel: FollowupChannel; note?: string; nextOn?: string; recordedBy: string; today: string },
) {
  if (input.nextOn && input.nextOn < input.today) throw new AppError("The next follow-up cannot be in the past.", { nextOn: "Today or later" });
  const [member] = await tx.select({ id: members.id }).from(members).where(eq(members.id, input.memberId)).limit(1);
  if (!member) throw new AppError("Member not found.");
  const [row] = await tx
    .insert(memberFollowups)
    .values({ clinicId: input.clinicId, memberId: input.memberId, topic: input.topic, channel: input.channel, note: input.note?.trim() || null, nextOn: input.nextOn || null, recordedBy: input.recordedBy })
    .returning();
  return row;
}

export async function memberFollowupLog(tx: Tx, memberId: string, limit = 20) {
  return tx.select().from(memberFollowups).where(eq(memberFollowups.memberId, memberId)).orderBy(desc(memberFollowups.createdAt)).limit(limit);
}

/** Members whose latest follow-up agreed a next date that is today or past (the "Call today" list). */
export async function followupsDue(tx: Tx, today: string, limit = 50) {
  return tx
    .select({
      memberId: memberFollowups.memberId,
      fullName: members.fullName,
      memberCode: members.memberCode,
      mobile: members.mobile,
      topic: memberFollowups.topic,
      note: memberFollowups.note,
      nextOn: memberFollowups.nextOn,
      createdAt: memberFollowups.createdAt,
    })
    .from(memberFollowups)
    .innerJoin(members, eq(members.id, memberFollowups.memberId))
    .where(
      and(
        eq(members.status, "active"),
        sql`${memberFollowups.nextOn} <= ${today}`,
        // A newer follow-up replaces the plan made in an older one.
        sql`not exists (select 1 from app.member_followups f2 where f2.member_id = ${memberFollowups.memberId} and f2.created_at > ${memberFollowups.createdAt})`,
      ),
    )
    .orderBy(memberFollowups.nextOn, members.fullName)
    .limit(limit);
}
