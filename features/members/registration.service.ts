import "server-only";

// Registration requests: a new member fills in the form on the club's QR
// page; reception approves, rejects or asks for a correction. The member's
// "waiting" page updates live (lib/live.ts) and only ever shows their own request.
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { isHeardFrom } from "./heard-from";
import type { Tx } from "@/lib/db";
import { consentNotices, memberConsents, members, registrationRequests, type MemberDetails } from "@/lib/db/schema";
import type { RuleValues } from "@/lib/club-rules/registry";
import { AppError } from "@/lib/errors";
import { notifyLive } from "@/lib/live";
import { hashToken, newToken } from "@/lib/member-link";
import { guardianProblems, registrationProblems } from "./member-rules";
import { ageFromDob } from "@/features/member/member-status";
import { createMember, findMembersByMobile, lockMobile, type Member } from "./members.service";
import { checkIn, type Actor } from "@/features/attendance/attendance.service";

export type RegistrationRequest = typeof registrationRequests.$inferSelect;

/** The consent notice in force: the rule's text, versioned when it changes. */
export async function currentNotice(tx: Tx, clinicId: string, rules: RuleValues): Promise<{ version: number; text: string }> {
  return noticeVersion(tx, clinicId, "data_collection", rules["registration.consentText"]);
}

/** The assessment consent notice (SC-5), versioned the same way as the registration notice. */
export async function assessmentNotice(tx: Tx, clinicId: string, rules: RuleValues): Promise<{ version: number; text: string }> {
  return noticeVersion(tx, clinicId, "assessment", rules["nutrition.consentText"]);
}

/** The latest stored version of a notice; a changed text is stored as the next version. */
async function noticeVersion(tx: Tx, clinicId: string, purpose: "data_collection" | "assessment", text: string): Promise<{ version: number; text: string }> {
  const [latest] = await tx
    .select()
    .from(consentNotices)
    .where(and(eq(consentNotices.clinicId, clinicId), eq(consentNotices.purpose, purpose)))
    .orderBy(desc(consentNotices.version))
    .limit(1);
  if (latest && latest.text === text) return { version: latest.version, text };
  const version = (latest?.version ?? 0) + 1;
  await tx.insert(consentNotices).values({ clinicId, purpose, version, text }).onConflictDoNothing();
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
  /** YYYY-MM-DD; gives the age when the age is left blank. */
  dateOfBirth?: string | null;
  referredBy?: string | null;
  /** "How did you hear about us?" (HEARD_FROM). Undefined: the form did not ask; null: asked, left blank. */
  heardFrom?: string | null;
  /** Emergency contact, guardian (under 18) and health declaration. */
  details?: MemberDetails | null;
  /** The language the member chose on their phone (en, hi). */
  language?: string | null;
  /** A parent or guardian agreed (needed under 18). */
  guardianConsent?: boolean;
};

/** Drops empty values so nothing blank is stored (null when nothing is left). */
export function cleanDetails(details: MemberDetails | null | undefined): MemberDetails | null {
  if (!details) return null;
  const out: MemberDetails = {};
  for (const key of ["emergencyName", "emergencyMobile", "guardianName", "guardianMobile", "healthNote"] as const) {
    const v = details[key]?.trim();
    if (v) out[key] = v;
  }
  if (details.health && details.health.length > 0) out.health = [...new Set(details.health)];
  return Object.keys(out).length > 0 ? out : null;
}

/** The form's checks, and the age to keep (from the date of birth when the age is blank). */
export function checkRegistration(input: Omit<RegistrationInput, "consent" | "noticeVersion"> & { consent?: boolean; guardianConsent?: boolean }, rules: RuleValues, today: string, requireConsent: boolean) {
  const dobAge = input.dateOfBirth ? ageFromDob(input.dateOfBirth, today) : null;
  const age = input.age ?? dobAge;
  const problems = registrationProblems({ fullName: input.fullName, age, weightKg: input.weightKg }, rules);
  if (input.dateOfBirth && dobAge === null) problems.dateOfBirth = "Enter a real date of birth, not in the future.";
  else if (dobAge !== null && input.age !== null && Math.abs(dobAge - input.age) > 1) problems.dateOfBirth = "This date of birth does not match the age entered.";
  Object.assign(problems, guardianProblems({ age, guardianName: input.details?.guardianName, guardianMobile: input.details?.guardianMobile }));
  if (requireConsent && age !== null && age < 18 && !input.guardianConsent) problems.guardianConsent = "A parent or guardian must agree for members under 18.";
  if (requireConsent && !input.consent) problems.consent = "Please agree to the consent notice to register.";
  if (rules["registration.askReferredBy"] && input.heardFrom !== undefined && !isHeardFrom(input.heardFrom)) problems.heardFrom = "Choose how you heard about us.";
  return { problems, age };
}

/** Extra form answers kept on the request (no personal health data here: that is encrypted in `details`). */
function extraOf(input: { dateOfBirth?: string | null; language?: string | null; guardianConsent?: boolean }): Record<string, string> | null {
  const extra: Record<string, string> = {};
  if (input.dateOfBirth) extra.dateOfBirth = input.dateOfBirth;
  if (input.language === "en" || input.language === "hi") extra.language = input.language;
  if (input.guardianConsent) extra.guardianConsent = "yes";
  return Object.keys(extra).length > 0 ? extra : null;
}

export class FieldProblems extends AppError {
  constructor(public fields: Record<string, string>) {
    super(Object.keys(fields).length > 1 ? "Please fix the highlighted fields." : (Object.values(fields)[0] ?? "Please check the form."), fields);
  }
}

/** A new request from the member's phone. Returns the raw status token (kept only in the member's cookie). */
export async function submitRegistration(tx: Tx, club: { id: string; code: string; timezone: string }, input: RegistrationInput, rules: RuleValues, today: string) {
  const { problems, age } = checkRegistration(input, rules, today, true);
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
      age,
      weightKg: input.weightKg === null ? null : input.weightKg.toFixed(1),
      heightCm: input.heightCm === null || input.heightCm === undefined ? null : input.heightCm.toFixed(1),
      referredBy: input.referredBy?.trim() || null,
      heardFrom: isHeardFrom(input.heardFrom) ? input.heardFrom : null,
      details: cleanDetails(input.details),
      extra: extraOf(input),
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
/** `fullName` corrects a typo in the name before the member is created (UI-13); the request keeps what was typed. */
export async function approveRequest(
  tx: Tx,
  club: { id: string; code: string; timezone: string },
  requestId: string,
  actor: Actor,
  rules: RuleValues,
  today: string,
  corrections: { fullName?: string } = {},
  /**
   * Reception's choice for today's visit: a paid single visit (to bill), a free
   * trial, or none (selling a package, or approving someone not at the desk).
   * Omitted (automatic approval): the club's "first visit" rule decides.
   */
  firstVisit?: "to_bill" | "free_trial" | "none",
): Promise<{ member: Member; visitOpened: boolean; visitId: string | null; nameCorrected: boolean }> {
  const request = await lockRequest(tx, requestId);
  if (request.status === "approved" && request.memberId) {
    throw new AppError("This request has already been approved.");
  }
  if (request.status !== "pending") throw new AppError("Only a waiting request can be approved.");

  const member = await createMember(
    tx,
    club,
    {
      fullName: corrections.fullName?.trim() || request.fullName,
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
  // What createMember does not take: who referred them, how they heard, date of birth, language and the encrypted details.
  const extra = request.extra ?? {};
  const dateOfBirth = extra.dateOfBirth && /^\d{4}-\d{2}-\d{2}$/.test(extra.dateOfBirth) ? extra.dateOfBirth : null;
  const language = extra.language === "en" || extra.language === "hi" ? extra.language : null;
  if (request.referredBy || request.heardFrom || request.details || dateOfBirth || language) {
    await tx
      .update(members)
      .set({ referredBy: request.referredBy, heardFrom: request.heardFrom, details: request.details, dateOfBirth, language, updatedAt: new Date() })
      .where(eq(members.id, member.id));
  }
  await tx
    .update(registrationRequests)
    .set({ status: "approved", memberId: member.id, reviewedBy: actor.id, reviewedAt: new Date(), updatedAt: new Date() })
    .where(eq(registrationRequests.id, request.id));
  await tx.insert(memberConsents).values({ clinicId: club.id, memberId: member.id, requestId: request.id, purpose: "data_collection", noticeVersion: request.noticeVersion, granted: true, source: "member" });

  let visitId: string | null = null;
  const rule = rules["checkin.firstVisit"];
  const choice = firstVisit ?? (rule === "package_required" ? "none" : rule === "free_trial" && rules["checkin.freeTrials"] > 0 ? "free_trial" : "to_bill");
  if (choice !== "none") {
    // A free first visit counts as the member's free trial (checkIn enforces the club's limit).
    const { visit } = await checkIn(tx, { memberId: member.id, source: "reception", actor, today, rules, timeZone: club.timezone, billingOverride: choice });
    visitId = visit.id;
  }
  await notifyLive(tx, { c: club.id, k: "registration", r: request.id, m: member.id });
  const nameCorrected = Boolean(corrections.fullName?.trim()) && corrections.fullName!.trim() !== request.fullName;
  return { member, visitOpened: visitId !== null, visitId, nameCorrected };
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
export async function resubmitRequest(tx: Tx, token: string, input: Omit<RegistrationInput, "consent" | "noticeVersion">, rules: RuleValues, today: string) {
  const found = await requestByToken(tx, token);
  if (!found) throw new AppError("This registration link is no longer valid.");
  const request = await lockRequest(tx, found.id);
  if (request.status !== "correction_requested") throw new AppError("This request is not waiting for a correction.");
  // The guardian's agreement given with the request still stands for a correction.
  const guardianConsent = input.guardianConsent || request.extra?.guardianConsent === "yes";
  const { problems, age } = checkRegistration({ ...input, guardianConsent }, rules, today, false);
  if (age !== null && age < 18 && !guardianConsent) problems.guardianConsent = "A parent or guardian must agree for members under 18.";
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
      age,
      weightKg: input.weightKg === null ? null : input.weightKg.toFixed(1),
      heightCm: input.heightCm === null || input.heightCm === undefined ? null : input.heightCm.toFixed(1),
      referredBy: input.referredBy?.trim() || null,
      ...(input.heardFrom !== undefined ? { heardFrom: isHeardFrom(input.heardFrom) ? input.heardFrom : null } : {}),
      details: cleanDetails(input.details),
      extra: extraOf({ ...input, guardianConsent }),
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
