import "server-only";

// Registration requests: a new member fills in the form on the club's QR
// page; reception approves, rejects or asks for a correction. The member's
// "waiting" page updates live (lib/live.ts) and only ever shows their own request.
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { consentNotices, memberConsents, registrationRequests } from "@/lib/db/schema";
import type { RuleValues } from "@/lib/club-rules/registry";
import { AppError } from "@/lib/errors";
import { notifyLive } from "@/lib/live";
import { hashToken, newToken } from "@/lib/member-link";
import { registrationProblems } from "./member-rules";
import { createMember, findMembersByMobile, lockMobile, type Member } from "./members.service";
import { checkIn, type Actor } from "@/features/attendance/attendance.service";

export type RegistrationRequest = typeof registrationRequests.$inferSelect;

/** The consent notice in force: the rule's text, versioned when it changes. */
export async function currentNotice(tx: Tx, clinicId: string, rules: RuleValues): Promise<{ version: number; text: string }> {
  const text = rules["registration.consentText"];
  const [latest] = await tx
    .select()
    .from(consentNotices)
    .where(and(eq(consentNotices.clinicId, clinicId), eq(consentNotices.purpose, "data_collection")))
    .orderBy(desc(consentNotices.version))
    .limit(1);
  if (latest && latest.text === text) return { version: latest.version, text };
  const version = (latest?.version ?? 0) + 1;
  await tx
    .insert(consentNotices)
    .values({ clinicId, purpose: "data_collection", version, text })
    .onConflictDoNothing();
  return { version, text };
}

export type RegistrationInput = {
  fullName: string;
  mobile: string;
  email?: string | null;
  sex?: string | null;
  age: number | null;
  weightKg: number | null;
  heightCm?: number | null;
  consent: boolean;
  noticeVersion: number;
};

export class FieldProblems extends AppError {
  constructor(public fields: Record<string, string>) {
    super(Object.keys(fields).length > 1 ? "Please fix the highlighted fields." : (Object.values(fields)[0] ?? "Please check the form."), fields);
  }
}

/** A new request from the member's phone. Returns the raw status token (kept only in the member's cookie). */
export async function submitRegistration(tx: Tx, club: { id: string; code: string }, input: RegistrationInput, rules: RuleValues, today: string) {
  const problems = registrationProblems({ fullName: input.fullName, age: input.age, weightKg: input.weightKg }, rules);
  if (!input.consent) problems.consent = "Please agree to the consent notice to register.";
  if (Object.keys(problems).length > 0) throw new FieldProblems(problems);

  const notice = await currentNotice(tx, club.id, rules);
  if (input.noticeVersion !== notice.version) throw new AppError("The consent notice was just updated. Please read it again and resubmit.");

  await lockMobile(tx, club.id, input.mobile);
  if (!rules["registration.allowSharedMobile"]) {
    const members = await findMembersByMobile(tx, input.mobile);
    if (members.length > 0) throw new AppError("This mobile number is already registered at this club. Go back and enter it to see your status.");
  }
  const [open] = await tx
    .select({ id: registrationRequests.id })
    .from(registrationRequests)
    .where(and(eq(registrationRequests.mobile, input.mobile), inArray(registrationRequests.status, ["pending", "correction_requested"])))
    .limit(1);
  if (open) throw new AppError("A request for this mobile number is already waiting at reception.");

  const { token, hash } = newToken();
  const [request] = await tx
    .insert(registrationRequests)
    .values({
      clinicId: club.id,
      fullName: input.fullName.trim(),
      mobile: input.mobile,
      email: input.email || null,
      sex: input.sex || null,
      age: input.age,
      weightKg: input.weightKg === null ? null : input.weightKg.toFixed(1),
      heightCm: input.heightCm === null || input.heightCm === undefined ? null : input.heightCm.toFixed(1),
      consentGiven: true,
      noticeVersion: notice.version,
      accessTokenHash: hash,
    })
    .returning();
  await tx.insert(memberConsents).values({ clinicId: club.id, requestId: request.id, purpose: "data_collection", noticeVersion: notice.version, granted: true, source: "member" });
  await notifyLive(tx, { c: club.id, k: "registration", r: request.id });

  let approved: { member: Member } | null = null;
  if (rules["registration.approval"] === "automatic") {
    approved = await approveRequest(tx, club, request.id, { type: "system", id: null }, rules, today);
  }
  return { request, token, approved };
}

export async function requestByToken(tx: Tx, token: string): Promise<RegistrationRequest | null> {
  const [row] = await tx.select().from(registrationRequests).where(eq(registrationRequests.accessTokenHash, hashToken(token))).limit(1);
  return row ?? null;
}

async function lockRequest(tx: Tx, id: string): Promise<RegistrationRequest> {
  const [row] = await tx.select().from(registrationRequests).where(eq(registrationRequests.id, id)).for("update").limit(1);
  if (!row) throw new AppError("Request not found.");
  return row;
}

/**
 * Approves a request: creates the member (with the next member ID), carries
 * the consent over, and opens the first visit by the club's first-visit rule.
 */
export async function approveRequest(tx: Tx, club: { id: string; code: string }, requestId: string, actor: Actor, rules: RuleValues, today: string): Promise<{ member: Member; visitOpened: boolean }> {
  const request = await lockRequest(tx, requestId);
  if (request.status === "approved" && request.memberId) {
    throw new AppError("This request has already been approved.");
  }
  if (request.status !== "pending") throw new AppError("Only a waiting request can be approved.");

  const member = await createMember(
    tx,
    club,
    {
      fullName: request.fullName,
      mobile: request.mobile,
      email: request.email,
      sex: request.sex,
      age: request.age,
      weightKg: request.weightKg === null ? null : Number(request.weightKg),
      heightCm: request.heightCm === null ? null : Number(request.heightCm),
      source: "qr",
      approvedBy: actor.type === "staff" || actor.type === "admin" ? actor.id : null,
    },
    rules,
    today,
  );
  await tx
    .update(registrationRequests)
    .set({ status: "approved", memberId: member.id, reviewedBy: actor.id, reviewedAt: new Date(), updatedAt: new Date() })
    .where(eq(registrationRequests.id, request.id));
  await tx.insert(memberConsents).values({ clinicId: club.id, memberId: member.id, requestId: request.id, purpose: "data_collection", noticeVersion: request.noticeVersion, granted: true, source: "member" });

  let visitOpened = false;
  const firstVisit = rules["checkin.firstVisit"];
  if (firstVisit !== "package_required") {
    await checkIn(tx, { memberId: member.id, source: "reception", actor, today, rules, billingOverride: firstVisit === "free_trial" ? "free_trial" : "to_bill" });
    visitOpened = true;
  }
  await notifyLive(tx, { c: club.id, k: "registration", r: request.id, m: member.id });
  return { member, visitOpened };
}

export async function rejectRequest(tx: Tx, requestId: string, actor: Actor, reason: string) {
  const request = await lockRequest(tx, requestId);
  if (request.status !== "pending" && request.status !== "correction_requested") throw new AppError("This request has already been decided.");
  await tx
    .update(registrationRequests)
    .set({ status: "rejected", decisionReason: reason, reviewedBy: actor.id, reviewedAt: new Date(), updatedAt: new Date() })
    .where(eq(registrationRequests.id, request.id));
  await notifyLive(tx, { c: request.clinicId, k: "registration", r: request.id });
  return request;
}

export async function requestCorrection(tx: Tx, requestId: string, actor: Actor, note: string) {
  const request = await lockRequest(tx, requestId);
  if (request.status !== "pending") throw new AppError("Only a waiting request can be sent back.");
  await tx
    .update(registrationRequests)
    .set({ status: "correction_requested", correctionNote: note, reviewedBy: actor.id, reviewedAt: new Date(), updatedAt: new Date() })
    .where(eq(registrationRequests.id, request.id));
  await notifyLive(tx, { c: request.clinicId, k: "registration", r: request.id });
  return request;
}

/** The member resubmits after a correction: back to waiting. */
export async function resubmitRequest(tx: Tx, token: string, input: Omit<RegistrationInput, "consent" | "noticeVersion">, rules: RuleValues) {
  const found = await requestByToken(tx, token);
  if (!found) throw new AppError("This registration link is no longer valid.");
  const request = await lockRequest(tx, found.id);
  if (request.status !== "correction_requested") throw new AppError("This request is not waiting for a correction.");
  const problems = registrationProblems({ fullName: input.fullName, age: input.age, weightKg: input.weightKg }, rules);
  if (Object.keys(problems).length > 0) throw new FieldProblems(problems);
  if (input.mobile !== request.mobile && !rules["registration.allowSharedMobile"]) {
    await lockMobile(tx, request.clinicId, input.mobile);
    if ((await findMembersByMobile(tx, input.mobile)).length > 0) throw new AppError("This mobile number is already registered at this club.");
  }
  await tx
    .update(registrationRequests)
    .set({
      status: "pending",
      fullName: input.fullName.trim(),
      mobile: input.mobile,
      email: input.email || null,
      sex: input.sex || null,
      age: input.age,
      weightKg: input.weightKg === null ? null : input.weightKg.toFixed(1),
      heightCm: input.heightCm === null || input.heightCm === undefined ? null : input.heightCm.toFixed(1),
      submittedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(registrationRequests.id, request.id));
  await notifyLive(tx, { c: request.clinicId, k: "registration", r: request.id });
}

export async function listRequests(tx: Tx, statuses: string[] = ["pending", "correction_requested"]) {
  return tx.select().from(registrationRequests).where(inArray(registrationRequests.status, statuses)).orderBy(registrationRequests.submittedAt).limit(200);
}

export async function recentDecisions(tx: Tx, limit = 20) {
  return tx
    .select()
    .from(registrationRequests)
    .where(inArray(registrationRequests.status, ["approved", "rejected"]))
    .orderBy(desc(registrationRequests.reviewedAt))
    .limit(limit);
}

export async function countPending(tx: Tx): Promise<number> {
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(registrationRequests).where(eq(registrationRequests.status, "pending"));
  return Number(row?.n ?? 0);
}
