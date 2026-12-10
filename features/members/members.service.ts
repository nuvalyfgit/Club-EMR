import "server-only";

import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { invoices, memberConsents, members, nutritionAssessments, subscriptions, visitSessions } from "@/lib/db/schema";
import type { RuleValues } from "@/lib/club-rules/registry";
import { AppError, isUniqueViolation } from "@/lib/errors";
import { notifyLive } from "@/lib/live";
import { formatMemberCode } from "./member-rules";
import { nextCounter } from "@/features/clubs/club.service";
import { displaySubscription, memberSubscriptions, settleExpired, visitSummary } from "@/features/billing/subscriptions.service";

export type Member = typeof members.$inferSelect;

/** Serialises everything keyed on one mobile number in a club (duplicate checks). */
export async function lockMobile(tx: Tx, clinicId: string, mobile: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`member-mobile:${clinicId}:${mobile}`}))`);
}

export async function findMembersByMobile(tx: Tx, mobile: string): Promise<Member[]> {
  return tx.select().from(members).where(eq(members.mobile, mobile)).orderBy(asc(members.createdAt));
}

export type NewMember = {
  fullName: string;
  mobile: string;
  email?: string | null;
  sex?: string | null;
  age?: number | null;
  weightKg?: number | null;
  heightCm?: number | null;
  source: "qr" | "reception" | "import";
  approvedBy?: string | null;
  createdBy?: string | null;
};

export async function createMember(tx: Tx, club: { id: string; code: string }, input: NewMember, rules: RuleValues, today: string): Promise<Member> {
  await lockMobile(tx, club.id, input.mobile);
  if (!rules["registration.allowSharedMobile"]) {
    const existing = await findMembersByMobile(tx, input.mobile);
    if (existing.length > 0) throw new AppError(`This mobile number already belongs to member ${existing[0].memberCode}.`);
  }
  const n = await nextCounter(tx, club.id, "member");
  const memberCode = formatMemberCode(rules["registration.memberIdPrefix"], club.code, n, rules["registration.memberIdDigits"]);
  try {
    const [member] = await tx
      .insert(members)
      .values({
        clinicId: club.id,
        memberCode,
        fullName: input.fullName.trim(),
        mobile: input.mobile,
        email: input.email || null,
        sex: input.sex || null,
        age: input.age ?? null,
        ageRecordedOn: input.age ? today : null,
        weightKg: input.weightKg === null || input.weightKg === undefined ? null : input.weightKg.toFixed(1),
        heightCm: input.heightCm === null || input.heightCm === undefined ? null : input.heightCm.toFixed(1),
        source: input.source,
        approvedBy: input.approvedBy ?? null,
        createdBy: input.createdBy ?? null,
      })
      .returning();
    await notifyLive(tx, { c: club.id, k: "member", m: member.id });
    return member;
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("That member ID is already taken. Please try again.");
    throw error;
  }
}

export async function getMember(tx: Tx, id: string): Promise<Member | null> {
  const [row] = await tx.select().from(members).where(eq(members.id, id)).limit(1);
  return row ?? null;
}

export async function updateMember(
  tx: Tx,
  id: string,
  input: { fullName: string; mobile: string; email?: string | null; sex?: string | null; dateOfBirth?: string | null; age?: number | null; heightCm?: number | null; notes?: string | null; status: string },
  rules: RuleValues,
  today: string,
) {
  const current = await getMember(tx, id);
  if (!current) throw new AppError("Member not found.");
  if (input.mobile !== current.mobile) {
    await lockMobile(tx, current.clinicId, input.mobile);
    if (!rules["registration.allowSharedMobile"]) {
      const clash = (await findMembersByMobile(tx, input.mobile)).find((m) => m.id !== id);
      if (clash) throw new AppError(`This mobile number already belongs to member ${clash.memberCode}.`);
    }
  }
  const ageChanged = (input.age ?? null) !== current.age;
  await tx
    .update(members)
    .set({
      fullName: input.fullName.trim(),
      mobile: input.mobile,
      email: input.email || null,
      sex: input.sex || null,
      dateOfBirth: input.dateOfBirth || null,
      age: input.age ?? null,
      ageRecordedOn: ageChanged ? (input.age ? today : null) : current.ageRecordedOn,
      heightCm: input.heightCm === null || input.heightCm === undefined ? null : input.heightCm.toFixed(1),
      notes: input.notes || null,
      status: input.status,
      // A changed number or a blocked member: every remembered phone signs out.
      deviceVersion: input.mobile !== current.mobile || input.status !== "active" ? current.deviceVersion + 1 : current.deviceVersion,
      updatedAt: new Date(),
    })
    .where(eq(members.id, id));
  await notifyLive(tx, { c: current.clinicId, k: "member", m: id });
  return { before: current };
}

/** Signs out every phone that remembers this member. */
export async function forgetDevices(tx: Tx, id: string) {
  await tx.update(members).set({ deviceVersion: sql`${members.deviceVersion} + 1`, updatedAt: new Date() }).where(eq(members.id, id));
}

export type MemberListRow = {
  id: string;
  memberCode: string;
  fullName: string;
  mobile: string;
  status: string;
  createdAt: Date;
  packageName: string | null;
  endsOn: string | null;
  remaining: number | null;
  inside: boolean;
  lastVisitAt: Date | null;
  /** Visits ever (cancelled check-ins not counted). */
  visitsTotal: number;
  /** Visits today, when `today` was given. */
  visitsToday: number;
};

export async function listMembers(
  tx: Tx,
  input: { q?: string; status?: string; limit?: number; offset?: number; /** The club's today as instants, to count today's visits. */ today?: { from: Date; to: Date } },
): Promise<{ rows: MemberListRow[]; total: number }> {
  const today = input.today ?? { from: new Date(0), to: new Date(0) };
  const q = input.q?.trim();
  const digits = q?.replace(/\D/g, "") ?? "";
  const where = and(
    input.status ? eq(members.status, input.status) : undefined,
    q
      ? or(
          ilike(members.fullName, `%${q.replace(/[%_\\]/g, "")}%`),
          ilike(members.memberCode, `%${q.replace(/[%_\\]/g, "")}%`),
          digits.length >= 4 ? sql`${members.mobile} like ${"%" + digits}` : undefined,
        )
      : undefined,
  );
  const [{ total }] = await tx.select({ total: sql<number>`count(*)::int` }).from(members).where(where);
  const rows = await tx
    .select({
      id: members.id,
      memberCode: members.memberCode,
      fullName: members.fullName,
      mobile: members.mobile,
      status: members.status,
      createdAt: members.createdAt,
      inside: sql<boolean>`exists(select 1 from ${visitSessions} v where v.member_id = ${members.id} and v.status = 'open')`,
      lastVisitAt: sql<Date | null>`(select max(v.check_in_at) from ${visitSessions} v where v.member_id = ${members.id})`,
      visitsTotal: sql<number>`(select count(*)::int from ${visitSessions} v where v.member_id = ${members.id} and coalesce(v.closed_reason, '') <> 'cancelled')`,
      visitsToday: sql<number>`(select count(*)::int from ${visitSessions} v where v.member_id = ${members.id} and coalesce(v.closed_reason, '') <> 'cancelled' and v.check_in_at >= ${today.from.toISOString()}::timestamptz and v.check_in_at < ${today.to.toISOString()}::timestamptz)`,
    })
    .from(members)
    .where(where)
    .orderBy(desc(members.createdAt))
    .limit(input.limit ?? 50)
    .offset(input.offset ?? 0);

  const ids = rows.map((r) => r.id);
  const subs = ids.length
    ? await tx.select().from(subscriptions).where(and(inArray(subscriptions.memberId, ids), eq(subscriptions.status, "active"))).orderBy(asc(subscriptions.endsOn))
    : [];
  return {
    total: Number(total),
    rows: rows.map((r) => {
      const mine = subs.filter((s) => s.memberId === r.id);
      const sub = mine[0];
      const remaining = mine.reduce((n, s) => n + Math.max(0, s.visitsAllocated - s.visitsConsumed - s.visitsReserved), 0);
      return {
        ...r,
        lastVisitAt: r.lastVisitAt ? new Date(r.lastVisitAt) : null,
        visitsTotal: Number(r.visitsTotal),
        visitsToday: Number(r.visitsToday),
        packageName: sub ? String((sub.planSnapshot as { name?: string }).name ?? "Package") : null,
        endsOn: sub?.endsOn ?? null,
        remaining: sub ? remaining : null,
      };
    }),
  };
}

export async function memberProfile(tx: Tx, id: string, today: string, rules: RuleValues) {
  const member = await getMember(tx, id);
  if (!member) return null;
  await settleExpired(tx, id, today, rules);
  const subs = await memberSubscriptions(tx, id);
  const visits = await tx.select().from(visitSessions).where(eq(visitSessions.memberId, id)).orderBy(desc(visitSessions.checkInAt)).limit(30);
  const bills = await tx.select().from(invoices).where(eq(invoices.memberId, id)).orderBy(desc(invoices.issuedAt)).limit(30);
  const assessments = await tx
    .select({ id: nutritionAssessments.id, assessedOn: nutritionAssessments.assessedOn, weightKg: nutritionAssessments.weightKg, bmi: nutritionAssessments.bmi })
    .from(nutritionAssessments)
    .where(eq(nutritionAssessments.memberId, id))
    .orderBy(desc(nutritionAssessments.assessedOn));
  const consents = await tx.select().from(memberConsents).where(eq(memberConsents.memberId, id)).orderBy(desc(memberConsents.createdAt));
  return {
    member,
    subscriptions: subs,
    current: displaySubscription(subs, today),
    summary: visitSummary(subs, today),
    visits,
    invoices: bills,
    assessments,
    consents,
    openVisit: visits.find((v) => v.status === "open") ?? null,
  };
}
