import "server-only";

import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { invoices, memberConsents, members, nutritionAssessments, subscriptions, visitSessions, type MemberDetails } from "@/lib/db/schema";
import type { RuleValues } from "@/lib/club-rules/registry";
import { AppError, isUniqueViolation } from "@/lib/errors";
import { notifyLive } from "@/lib/live";
import { formatMemberCode } from "./member-rules";
import { endingSoonSql } from "@/features/club/dashboard.service";
import { nextCounter } from "@/features/clubs/club.service";
import { displaySubscription, memberSubscriptions, settleExpired, visitSummary } from "@/features/billing/subscriptions.service";

export type Member = typeof members.$inferSelect;
export type { MemberDetails };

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
  /** Who referred them: a member or a name, free text. */
  referredBy?: string | null;
  /** How they heard about the club (HEARD_FROM). */
  heardFrom?: string | null;
  /** Emergency contact, guardian and health declaration (stored encrypted). */
  details?: MemberDetails | null;
  language?: string | null;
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
        referredBy: input.referredBy?.trim() || null,
        heardFrom: input.heardFrom || null,
        details: input.details ?? null,
        language: input.language ?? null,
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

/**
 * Blocks, deactivates or re-activates a member (separate from editing details,
 * with a reason). Anything but active signs out every remembered phone and
 * stops check-ins.
 */
export async function setMemberStatus(tx: Tx, id: string, status: "active" | "inactive" | "blocked") {
  const current = await getMember(tx, id);
  if (!current) throw new AppError("Member not found.");
  if (current.anonymizedAt) throw new AppError("This member's personal data was erased.");
  if (current.status === status) return { before: current.status };
  if (status !== "active") {
    const [open] = await tx.select({ id: visitSessions.id }).from(visitSessions).where(and(eq(visitSessions.memberId, id), eq(visitSessions.status, "open"))).limit(1);
    if (open) throw new AppError("The member is checked in. Check them out first.");
  }
  await tx
    .update(members)
    .set({ status, deviceVersion: status !== "active" ? current.deviceVersion + 1 : current.deviceVersion, updatedAt: new Date() })
    .where(eq(members.id, id));
  await notifyLive(tx, { c: current.clinicId, k: "member", m: id });
  return { before: current.status };
}

/** Age, height and weight (a coach may update these without editing the rest). */
export async function updateBody(tx: Tx, id: string, input: { age?: number | null; heightCm?: number | null; weightKg?: number | null }, today: string) {
  const current = await getMember(tx, id);
  if (!current) throw new AppError("Member not found.");
  const set: Partial<typeof members.$inferInsert> = { updatedAt: new Date() };
  if (input.age !== undefined && input.age !== current.age) {
    set.age = input.age;
    set.ageRecordedOn = input.age ? today : null;
  }
  if (input.heightCm !== undefined) set.heightCm = input.heightCm === null ? null : input.heightCm.toFixed(1);
  if (input.weightKg !== undefined) set.weightKg = input.weightKg === null ? null : input.weightKg.toFixed(1);
  await tx.update(members).set(set).where(eq(members.id, id));
  await notifyLive(tx, { c: current.clinicId, k: "member", m: id });
  return { before: { age: current.age, heightCm: current.heightCm, weightKg: current.weightKg } };
}

/**
 * Marks `duplicateId` as a duplicate of `keepId` (a member who registered again
 * with a new number). Visits, invoices and payments are append-only, so they
 * stay on the duplicate's record; the duplicate is deactivated with a note
 * pointing to the member kept, and the kept member can take its mobile number.
 */
export async function markDuplicate(tx: Tx, input: { duplicateId: string; keepId: string; takeMobile: boolean; rules: RuleValues; today: string }) {
  if (input.duplicateId === input.keepId) throw new AppError("Choose a different member to keep.");
  const dup = await getMember(tx, input.duplicateId);
  const keep = await getMember(tx, input.keepId);
  if (!dup || !keep) throw new AppError("Member not found.");
  if (keep.status !== "active") throw new AppError(`${keep.memberCode} is not active. Keep an active member.`);
  const [open] = await tx.select({ id: visitSessions.id }).from(visitSessions).where(and(eq(visitSessions.memberId, dup.id), eq(visitSessions.status, "open"))).limit(1);
  if (open) throw new AppError("The duplicate is checked in. Check them out first.");
  const [running] = await tx
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(and(eq(subscriptions.memberId, dup.id), sql`${subscriptions.status} in ('active', 'pending_payment')`))
    .limit(1);
  if (running) throw new AppError(`${dup.memberCode} still has a package. Cancel or change it first, then mark the duplicate.`);
  const note = `Duplicate of ${keep.memberCode} (${keep.fullName}).`;
  await tx
    .update(members)
    .set({ status: "inactive", notes: dup.notes ? `${note}\n${dup.notes}`.slice(0, 2000) : note, deviceVersion: dup.deviceVersion + 1, updatedAt: new Date() })
    .where(eq(members.id, dup.id));
  if (input.takeMobile && dup.mobile !== keep.mobile) {
    await updateMember(
      tx,
      keep.id,
      { fullName: keep.fullName, mobile: dup.mobile, email: keep.email ?? dup.email, sex: keep.sex, dateOfBirth: keep.dateOfBirth, age: keep.age, heightCm: keep.heightCm === null ? null : Number(keep.heightCm), notes: keep.notes, status: keep.status },
      // The duplicate holds the number until this moment; it is inactive now.
      { ...input.rules, "registration.allowSharedMobile": true },
      input.today,
    );
  }
  await notifyLive(tx, { c: dup.clinicId, k: "member", m: dup.id });
  return { dup, keep };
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
  /** The shown package's first day (a renewal may start later). */
  startsOn: string | null;
  endsOn: string | null;
  remaining: number | null;
  inside: boolean;
  lastVisitAt: Date | null;
  /** Visits ever (cancelled check-ins not counted). */
  visitsTotal: number;
  /** Visits today, when `today` was given. */
  visitsToday: number;
  /** Checked in and out today (when `today` was given): with one visit a day, no check-in until tomorrow. */
  doneToday: boolean;
};

export type MemberListFilter = {
  /** active: a package running today · ending: ending soon (see endingSoonSql) · ended: last package ended, nothing since · none: never bought one · pending: waiting for payment */
  package?: "active" | "ending" | "ended" | "none" | "pending";
  /** Owes money (any issued invoice not fully paid or written off). */
  owes?: boolean;
  /** Checked in right now. */
  inside?: boolean;
  /** No visit in this many days (or never). */
  idleDays?: number;
  coachId?: string;
};

export type MemberListSort = "newest" | "name" | "last_visit" | "ends";

export async function listMembers(
  tx: Tx,
  input: {
    q?: string;
    status?: string;
    limit?: number;
    offset?: number;
    /** The club's today as instants, to count today's visits. */
    today?: { from: Date; to: Date };
    /** The club's calendar day: needed for the package filters and to hide ended packages. */
    todayDate?: string;
    filter?: MemberListFilter;
    sort?: MemberListSort;
    /** Days ahead that count as "ending" (the club's alert window). */
    /** The club's alert days and low-visits number, for "ending soon". */
    alerts?: Pick<RuleValues, "alerts.expiryDays" | "alerts.lowVisits">;
  },
): Promise<{ rows: MemberListRow[]; total: number }> {
  const today = input.today ?? { from: new Date(0), to: new Date(0) };
  const day = input.todayDate;
  const f = input.filter ?? {};
  const q = input.q?.trim();
  const digits = q?.replace(/\D/g, "") ?? "";
  const running = day
    ? sql`exists (select 1 from app.subscriptions s where s.member_id = ${members.id} and s.status = 'active' and (s.starts_on is null or s.starts_on <= ${day}) and (s.ends_on is null or s.ends_on >= ${day}))`
    : sql`exists (select 1 from app.subscriptions s where s.member_id = ${members.id} and s.status = 'active')`;
  const packageWhere = (() => {
    if (!f.package) return undefined;
    if (f.package === "active") return running;
    if (f.package === "pending") return sql`exists (select 1 from app.subscriptions s where s.member_id = ${members.id} and s.status = 'pending_payment')`;
    if (f.package === "none") return sql`not exists (select 1 from app.subscriptions s where s.member_id = ${members.id} and s.status in ('active', 'expired', 'pending_payment'))`;
    if (!day) return undefined;
    // The same "ending soon" as the dashboard and Renewals.
    if (f.package === "ending") return sql`exists (select 1 from app.subscriptions es where es.member_id = ${members.id} and ${endingSoonSql("es", day, input.alerts ?? { "alerts.expiryDays": 7, "alerts.lowVisits": 1 })})`;
    // ended: had a package, nothing running, starting later or waiting for payment.
    return sql`exists (select 1 from app.subscriptions s where s.member_id = ${members.id} and s.status in ('active', 'expired'))
      and not exists (select 1 from app.subscriptions s2 where s2.member_id = ${members.id} and s2.status in ('active', 'pending_payment') and (s2.ends_on is null or s2.ends_on >= ${day}))`;
  })();
  const where = and(
    input.status ? eq(members.status, input.status) : undefined,
    q
      ? or(
          ilike(members.fullName, `%${q.replace(/[%_\\]/g, "")}%`),
          ilike(members.memberCode, `%${q.replace(/[%_\\]/g, "")}%`),
          digits.length >= 4 ? sql`${members.mobile} like ${"%" + digits}` : undefined,
        )
      : undefined,
    packageWhere,
    f.owes ? sql`exists (select 1 from app.invoices i where i.member_id = ${members.id} and i.status = 'issued' and i.amount_paid + i.written_off < i.total)` : undefined,
    f.inside ? sql`exists (select 1 from app.visit_sessions v where v.member_id = ${members.id} and v.status = 'open')` : undefined,
    f.idleDays
      ? sql`not exists (select 1 from app.visit_sessions v where v.member_id = ${members.id} and v.reversed_at is null and coalesce(v.closed_reason, '') <> 'cancelled' and v.check_in_at >= now() - make_interval(days => ${f.idleDays}))`
      : undefined,
    f.coachId ? eq(members.coachId, f.coachId) : undefined,
  );
  // Drizzle writes a column inside a select field of a one-table query as a
  // bare "id", which a subquery reads as its own v.id: name the table.
  const memberRef = sql.raw(`"members"."id"`);
  const lastVisit = sql<Date | null>`(select max(v.check_in_at) from ${visitSessions} v where v.member_id = ${memberRef} and v.reversed_at is null and coalesce(v.closed_reason, '') <> 'cancelled')`;
  const nextEnd = day
    ? sql`(select min(s.ends_on) from app.subscriptions s where s.member_id = ${memberRef} and s.status = 'active' and s.ends_on >= ${day})`
    : sql`(select min(s.ends_on) from app.subscriptions s where s.member_id = ${memberRef} and s.status = 'active')`;
  const order =
    input.sort === "name"
      ? [asc(members.fullName)]
      : input.sort === "last_visit"
        ? [sql`${lastVisit} desc nulls last`, asc(members.fullName)]
        : input.sort === "ends"
          ? [sql`${nextEnd} asc nulls last`, asc(members.fullName)]
          : [desc(members.createdAt)];
  const [{ total }] = await tx.select({ total: sql<number>`count(*)::int` }).from(members).where(where);
  const rows = await tx
    .select({
      id: members.id,
      memberCode: members.memberCode,
      fullName: members.fullName,
      mobile: members.mobile,
      status: members.status,
      createdAt: members.createdAt,
      inside: sql<boolean>`exists(select 1 from ${visitSessions} v where v.member_id = ${memberRef} and v.status = 'open')`,
      lastVisitAt: lastVisit,
      visitsTotal: sql<number>`(select count(*)::int from ${visitSessions} v where v.member_id = ${memberRef} and v.reversed_at is null and coalesce(v.closed_reason, '') <> 'cancelled')`,
      visitsToday: sql<number>`(select count(*)::int from ${visitSessions} v where v.member_id = ${memberRef} and v.reversed_at is null and coalesce(v.closed_reason, '') <> 'cancelled' and v.check_in_at >= ${today.from.toISOString()}::timestamptz and v.check_in_at < ${today.to.toISOString()}::timestamptz)`,
      doneToday: sql<boolean>`exists(select 1 from ${visitSessions} v where v.member_id = ${memberRef} and v.status = 'closed' and v.reversed_at is null and coalesce(v.closed_reason, '') <> 'cancelled' and v.check_in_at >= ${today.from.toISOString()}::timestamptz and v.check_in_at < ${today.to.toISOString()}::timestamptz)`,
    })
    .from(members)
    .where(where)
    .orderBy(...order)
    .limit(input.limit ?? 50)
    .offset(input.offset ?? 0);

  const ids = rows.map((r) => r.id);
  const subs = ids.length
    ? await tx.select().from(subscriptions).where(and(inArray(subscriptions.memberId, ids), eq(subscriptions.status, "active"))).orderBy(asc(subscriptions.endsOn))
    : [];
  return {
    total: Number(total),
    rows: rows.map((r) => {
      // A package whose last day has passed is not current (it is settled the next time the member is opened).
      const mine = subs.filter((s) => s.memberId === r.id && (!day || !s.endsOn || s.endsOn >= day));
      const sub = mine.find((s) => !day || !s.startsOn || s.startsOn <= day) ?? mine[0];
      const remaining = mine.reduce((n, s) => n + Math.max(0, s.visitsAllocated - s.visitsConsumed - s.visitsReserved), 0);
      return {
        ...r,
        lastVisitAt: r.lastVisitAt ? new Date(r.lastVisitAt) : null,
        visitsTotal: Number(r.visitsTotal),
        visitsToday: Number(r.visitsToday),
        packageName: sub ? String((sub.planSnapshot as { name?: string }).name ?? "Package") : null,
        startsOn: sub?.startsOn ?? null,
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
    .where(and(eq(nutritionAssessments.memberId, id), isNull(nutritionAssessments.voidedAt)))
    .orderBy(desc(nutritionAssessments.assessedOn));
  const consents = await tx.select().from(memberConsents).where(eq(memberConsents.memberId, id)).orderBy(desc(memberConsents.createdAt));
  // Over all invoices, not just the 30 listed.
  const [owed] = await tx
    .select({
      total: sql<string>`coalesce(sum(${invoices.total} - ${invoices.amountPaid} - ${invoices.writtenOff}), 0)::numeric(12,2)::text`,
      overdue: sql<boolean>`coalesce(bool_or(${invoices.dueOn} < ${today}::date), false)`,
    })
    .from(invoices)
    .where(and(eq(invoices.memberId, id), eq(invoices.status, "issued"), sql`${invoices.amountPaid} + ${invoices.writtenOff} < ${invoices.total}`));
  const [counts] = await tx
    .select({
      visits: sql<number>`(select count(*)::int from app.visit_sessions v where v.member_id = ${id})`,
      invoices: sql<number>`(select count(*)::int from app.invoices i where i.member_id = ${id})`,
    })
    .from(members)
    .where(eq(members.id, id));
  return {
    member,
    counts: { visits: Number(counts?.visits ?? 0), invoices: Number(counts?.invoices ?? 0) },
    subscriptions: subs,
    current: displaySubscription(subs, today),
    summary: visitSummary(subs, today),
    visits,
    invoices: bills,
    assessments,
    consents,
    openVisit: visits.find((v) => v.status === "open") ?? null,
    dues: { total: owed?.total ?? "0.00", overdue: Boolean(owed?.overdue) },
  };
}
