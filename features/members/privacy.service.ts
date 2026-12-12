import "server-only";

// A member's personal data on request (India DPDP Act): a copy of everything
// kept about them, recording a withdrawn consent, and erasing ("anonymising")
// them. Invoices, payments and visits stay for tax and the club's records, so
// the member's row stays too, with every personal field cleared. Append-only
// records (audit trail, consents, payments, visit ledger) are never changed.
// Runs in the member's club scope.
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import {
  assessmentCorrections, consentNotices, invoices, memberConsents, memberFollowups, members, nutritionAssessments, payments, registrationRequests, reportShares, subscriptions, visitSessions,
} from "@/lib/db/schema";
import { AppError } from "@/lib/errors";

export const CONSENT_PURPOSES = ["data_collection", "assessment", "sharing"] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

export const CONSENT_PURPOSE_LABELS: Record<ConsentPurpose, string> = {
  data_collection: "Keeping their details (membership)",
  assessment: "Nutrition assessments",
  sharing: "Report links",
};

/** The name and mobile an erased member is shown with. */
export const ERASED_NAME = "Erased member";
export const ERASED_MOBILE = "0";

async function memberOrThrow(tx: Tx, memberId: string) {
  const [member] = await tx.select().from(members).where(eq(members.id, memberId)).for("update").limit(1);
  if (!member) throw new AppError("Member not found.");
  return member;
}

/** Everything the club keeps about one member, as plain data (the "Download member data" file). */
export async function exportMemberData(tx: Tx, memberId: string, options: { includeNutrition: boolean }) {
  const [member] = await tx.select().from(members).where(eq(members.id, memberId)).limit(1);
  if (!member) throw new AppError("Member not found.");
  const [subs, invs, pays, visits, consents, requests, followups] = await Promise.all([
    tx.select().from(subscriptions).where(eq(subscriptions.memberId, memberId)).orderBy(subscriptions.createdAt),
    tx.select().from(invoices).where(eq(invoices.memberId, memberId)).orderBy(invoices.issuedAt),
    tx.select().from(payments).where(eq(payments.memberId, memberId)).orderBy(payments.receivedAt),
    tx.select().from(visitSessions).where(eq(visitSessions.memberId, memberId)).orderBy(visitSessions.checkInAt),
    tx.select().from(memberConsents).where(eq(memberConsents.memberId, memberId)).orderBy(memberConsents.createdAt),
    tx.select().from(registrationRequests).where(eq(registrationRequests.memberId, memberId)),
    tx.select().from(memberFollowups).where(eq(memberFollowups.memberId, memberId)).orderBy(memberFollowups.createdAt),
  ]);
  const assessments = options.includeNutrition ? await tx.select().from(nutritionAssessments).where(eq(nutritionAssessments.memberId, memberId)).orderBy(nutritionAssessments.assessedOn) : null;
  // Internal tokens and counters are not personal data and stay out of the file.
  const { deviceVersion: _d, ...profile } = member;
  void _d;
  return {
    exportedAt: new Date().toISOString(),
    member: profile,
    packages: subs.map((s) => ({ id: s.id, status: s.status, package: s.planSnapshot, startsOn: s.startsOn, endsOn: s.endsOn, visitsAllocated: s.visitsAllocated, visitsUsed: s.visitsConsumed, createdAt: s.createdAt })),
    invoices: invs.map((i) => ({ number: i.number, issuedAt: i.issuedAt, description: i.description, total: i.total, paid: i.amountPaid, writtenOff: i.writtenOff, status: i.status, dueOn: i.dueOn })),
    payments: pays.map((p) => ({ kind: p.kind, method: p.method, amount: p.amount, reference: p.reference, receivedAt: p.receivedAt })),
    visits: visits.map((v) => ({ checkInAt: v.checkInAt, checkOutAt: v.checkOutAt, minutes: v.durationMinutes, billing: v.billingStatus, status: v.status })),
    consents: consents.map((c) => ({ purpose: c.purpose, noticeVersion: c.noticeVersion, granted: c.granted, source: c.source, at: c.createdAt })),
    registration: requests.map((r) => ({ submittedAt: r.submittedAt, status: r.status, fullName: r.fullName, mobile: r.mobile, email: r.email, age: r.age, weightKg: r.weightKg, heightCm: r.heightCm, referredBy: r.referredBy, heardFrom: r.heardFrom, details: r.details })),
    followUps: followups.map((f) => ({ topic: f.topic, channel: f.channel, note: f.note, nextOn: f.nextOn, at: f.createdAt })),
    nutritionAssessments: assessments ?? "Not included: the person exporting has no access to nutrition details.",
  };
}

/** Records that the member withdrew a consent; a withdrawn report-sharing consent also revokes open links. */
export async function withdrawConsent(tx: Tx, input: { memberId: string; purpose: ConsentPurpose; recordedBy: string | null }) {
  const member = await memberOrThrow(tx, input.memberId);
  if (member.anonymizedAt) throw new AppError("This member was already erased.");
  const [last] = await tx
    .select({ noticeVersion: memberConsents.noticeVersion, granted: memberConsents.granted })
    .from(memberConsents)
    .where(and(eq(memberConsents.memberId, input.memberId), eq(memberConsents.purpose, input.purpose)))
    .orderBy(desc(memberConsents.createdAt))
    .limit(1);
  if (last && !last.granted) throw new AppError("This consent is already withdrawn.");
  const [notice] = await tx
    .select({ version: consentNotices.version })
    .from(consentNotices)
    .where(eq(consentNotices.purpose, input.purpose))
    .orderBy(desc(consentNotices.version))
    .limit(1);
  await tx.insert(memberConsents).values({
    clinicId: member.clinicId,
    memberId: member.id,
    purpose: input.purpose,
    noticeVersion: last?.noticeVersion ?? notice?.version ?? 1,
    granted: false,
    source: "reception",
    recordedBy: input.recordedBy,
  });
  let revoked = 0;
  if (input.purpose === "sharing" || input.purpose === "assessment") {
    const rows = await tx
      .update(reportShares)
      .set({ revokedAt: new Date(), revokedBy: input.recordedBy })
      .where(and(eq(reportShares.memberId, member.id), isNull(reportShares.revokedAt)))
      .returning({ id: reportShares.id });
    revoked = rows.length;
  }
  return { member, revokedLinks: revoked };
}

/**
 * Erases a member's personal data. Kept: the member ID, invoices, payments,
 * packages and visits (tax and the club's figures). Cleared: name, mobile,
 * email, age, weight, notes, emergency/guardian/health details, follow-up
 * notes and the registration request. Deleted: nutrition assessments.
 * Revoked: report links. Signed out: every phone that remembers them.
 */
export async function anonymiseMember(tx: Tx, input: { memberId: string; actorId: string | null }) {
  const member = await memberOrThrow(tx, input.memberId);
  if (member.anonymizedAt) throw new AppError("This member was already erased.");
  const [open] = await tx.select({ id: visitSessions.id }).from(visitSessions).where(and(eq(visitSessions.memberId, member.id), eq(visitSessions.status, "open"))).limit(1);
  if (open) throw new AppError("The member is checked in. Check them out first.");

  await tx
    .update(members)
    .set({
      fullName: ERASED_NAME,
      mobile: ERASED_MOBILE,
      email: null,
      sex: null,
      dateOfBirth: null,
      age: null,
      ageRecordedOn: null,
      weightKg: null,
      heightCm: null,
      notes: null,
      referredBy: null,
      coachId: null,
      details: null,
      language: null,
      nextAssessmentOn: null,
      status: "inactive",
      deviceVersion: sql`${members.deviceVersion} + 1`,
      anonymizedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(members.id, member.id));
  await tx
    .update(registrationRequests)
    .set({ fullName: ERASED_NAME, mobile: ERASED_MOBILE, email: null, sex: null, age: null, weightKg: null, heightCm: null, extra: null, referredBy: null, details: null, correctionNote: null, decisionReason: null, updatedAt: new Date() })
    .where(eq(registrationRequests.memberId, member.id));
  await tx.update(memberFollowups).set({ note: null }).where(eq(memberFollowups.memberId, member.id));
  await tx.update(reportShares).set({ revokedAt: new Date(), revokedBy: input.actorId, recipient: null }).where(eq(reportShares.memberId, member.id));
  const removed = await tx.delete(nutritionAssessments).where(eq(nutritionAssessments.memberId, member.id)).returning({ id: nutritionAssessments.id });
  // Their corrections hold the before/after measurements: gone with the assessments.
  if (removed.length) await tx.delete(assessmentCorrections).where(inArray(assessmentCorrections.assessmentId, removed.map((r) => r.id)));
  // Consent to keep their details ends with the erasure.
  const [last] = await tx
    .select({ noticeVersion: memberConsents.noticeVersion })
    .from(memberConsents)
    .where(and(eq(memberConsents.memberId, member.id), eq(memberConsents.purpose, "data_collection")))
    .orderBy(desc(memberConsents.createdAt))
    .limit(1);
  await tx.insert(memberConsents).values({ clinicId: member.clinicId, memberId: member.id, purpose: "data_collection", noticeVersion: last?.noticeVersion ?? 1, granted: false, source: "reception", recordedBy: input.actorId });
  return { memberCode: member.memberCode, assessmentsDeleted: removed.length };
}

/** Deletes rejected registration requests older than `days` (club in scope). Returns how many. */
export async function purgeRejectedRequests(tx: Tx, input: { days: number; now?: Date }): Promise<number> {
  const cutoff = new Date((input.now ?? new Date()).getTime() - input.days * 86_400_000);
  const rows = await tx
    .delete(registrationRequests)
    .where(and(inArray(registrationRequests.status, ["rejected", "withdrawn"]), isNull(registrationRequests.memberId), sql`coalesce(${registrationRequests.reviewedAt}, ${registrationRequests.submittedAt}) < ${cutoff.toISOString()}::timestamptz`))
    .returning({ id: registrationRequests.id });
  return rows.length;
}
