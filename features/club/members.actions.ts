"use server";

// Club panel: members and registration requests.
import { z } from "zod";
import { HEARD_FROM } from "@/features/members/heard-from";
import { clinicAction } from "@/lib/auth/actions";
import { can } from "@/lib/auth/clinic-session";
import { memberConsents, members } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { AppError } from "@/lib/errors";
import { normalizeMobile } from "@/lib/phone";
import { DEFAULT_COUNTRY_CODE } from "@/lib/config";
import { checkbox, idField, optionalEmail, optionalInt, optionalNumber, optionalText, requiredText } from "@/lib/validation";
import { createMember, forgetDevices, getMember, markDuplicate, setMemberStatus, updateBody, updateMember } from "@/features/members/members.service";
import { approveRequest, currentNotice, rejectRequest, requestCorrection } from "@/features/members/registration.service";
import { guardianProblems, registrationProblems } from "@/features/members/member-rules";
import { anonymiseMember, CONSENT_PURPOSES, withdrawConsent } from "@/features/members/privacy.service";
import { clubScope } from "./club-context";

const mobileField = z
  .string({ message: "Mobile number is required" })
  .trim()
  .transform((v, ctx) => {
    const n = normalizeMobile(v, DEFAULT_COUNTRY_CODE);
    if (!n) {
      ctx.addIssue({ code: "custom", message: "Enter a valid mobile number" });
      return z.NEVER;
    }
    return n;
  });

const sexField = z.enum(["male", "female", "other"]).optional();

const optionalMobile = z
  .string()
  .trim()
  .optional()
  .transform((v, ctx) => {
    if (!v) return undefined;
    const n = normalizeMobile(v, DEFAULT_COUNTRY_CODE);
    if (!n) {
      ctx.addIssue({ code: "custom", message: "Enter a valid mobile number" });
      return z.NEVER;
    }
    return n;
  });

const addSchema = z.object({
  fullName: requiredText(100, "Name"),
  mobile: mobileField,
  email: optionalEmail,
  sex: sexField,
  age: optionalInt(1, 120, "Age"),
  weightKg: optionalNumber(10, 400, "Weight"),
  heightCm: optionalNumber(50, 250, "Height"),
  referredBy: optionalText(200),
  heardFrom: z.union([z.literal(""), z.enum(HEARD_FROM)]).optional().transform((v) => v || null),
  guardianName: optionalText(100),
  guardianMobile: optionalMobile,
  /** The member (or their guardian) read the club's privacy notice and agreed. */
  consent: checkbox,
});

export const addMemberAction = clinicAction({ name: "member.add", permission: "members:write", schema: addSchema }, async ({ session, db, audit }, input) =>
  db(async (tx) => {
    const { club, rules, today } = await clubScope(tx, session.clinicId);
    if (!input.consent) throw new AppError("The member must agree to the privacy notice before their details are saved.", { consent: "Required" });
    const problems = { ...registrationProblems({ fullName: input.fullName, age: input.age, weightKg: input.weightKg }, rules), ...guardianProblems(input) };
    if (rules["registration.askReferredBy"] && !input.heardFrom) problems.heardFrom = "Choose how they heard about the club.";
    if (Object.keys(problems).length) throw new AppError(Object.values(problems)[0], problems);
    const minor = input.age !== null && input.age < 18;
    const member = await createMember(
      tx,
      club,
      {
        fullName: input.fullName,
        mobile: input.mobile,
        email: input.email ?? null,
        sex: input.sex ?? null,
        age: input.age,
        weightKg: input.weightKg,
        heightCm: input.heightCm,
        referredBy: input.referredBy ?? null,
        heardFrom: input.heardFrom,
        details: minor ? { guardianName: input.guardianName ?? undefined, guardianMobile: input.guardianMobile } : null,
        source: "reception",
        approvedBy: session.userId,
        createdBy: session.userId,
      },
      rules,
      today,
    );
    // The consent the member gave at the desk, against the notice shown to them (SC-2).
    const notice = await currentNotice(tx, club.id, rules);
    await tx.insert(memberConsents).values({ clinicId: club.id, memberId: member.id, purpose: "data_collection", noticeVersion: notice.version, granted: true, source: "reception", recordedBy: session.userId });
    await audit(tx, { action: "MEMBER_ADDED", targetType: "member", targetId: member.id, memberId: member.id, details: { memberCode: member.memberCode, source: "reception", consentNotice: notice.version, guardian: minor } });
    return { id: member.id };
  }),
);

const updateSchema = z.object({
  memberId: idField,
  fullName: requiredText(100, "Name"),
  mobile: mobileField,
  email: optionalEmail,
  sex: sexField,
  dateOfBirth: z.union([z.literal(""), z.iso.date("Enter a valid date")]).optional().transform((v) => v || null),
  age: optionalInt(1, 120, "Age"),
  heightCm: optionalNumber(50, 250, "Height"),
  notes: optionalText(2000),
});

export const updateMemberAction = clinicAction({ name: "member.update", permission: "members:write", schema: updateSchema }, async ({ session, db, audit }, input) =>
  db(async (tx) => {
    const { rules, today } = await clubScope(tx, session.clinicId);
    const { memberId, ...fields } = input;
    const current = await getMember(tx, memberId);
    if (!current) throw new AppError("Member not found.");
    // A new number moves the member's phone access: Club Managers only (RP-3).
    if (fields.mobile !== current.mobile && !can(session, "members:status")) {
      throw new AppError("You are not allowed to change a member's mobile number. Ask a Club Manager.", { mobile: "Ask a Club Manager" });
    }
    // Age and height are body details: staff without members:body keep what is there.
    const body = can(session, "members:body") ? {} : { age: current.age, heightCm: current.heightCm === null ? null : Number(current.heightCm), dateOfBirth: current.dateOfBirth };
    const next = { ...fields, ...body, email: fields.email ?? null, sex: fields.sex ?? null, notes: fields.notes ?? null, status: current.status };
    const { before } = await updateMember(tx, memberId, next, rules, today);
    const changes = Object.keys(fields).filter((k) => k !== "notes" && String((before as Record<string, unknown>)[k] ?? "") !== String((next as Record<string, unknown>)[k] ?? ""));
    await audit(tx, { action: "MEMBER_UPDATED", targetType: "member", targetId: memberId, memberId, details: { changes } });
    return { id: memberId };
  }),
);

/** Block, deactivate or re-activate, with a reason (RP-3, UI-11). */
export const setMemberStatusAction = clinicAction(
  { name: "member.status", permission: "members:status", schema: z.object({ memberId: idField, status: z.enum(["active", "inactive", "blocked"]), reason: requiredText(300, "Reason") }) },
  async ({ db, audit }, input) =>
    db(async (tx) => {
      const { before } = await setMemberStatus(tx, input.memberId, input.status);
      await audit(tx, {
        action: input.status === "blocked" ? "MEMBER_BLOCKED" : input.status === "inactive" ? "MEMBER_DEACTIVATED" : "MEMBER_REACTIVATED",
        targetType: "member",
        targetId: input.memberId,
        memberId: input.memberId,
        severity: input.status === "blocked" ? "warning" : "info",
        details: { from: before, to: input.status, reason: input.reason },
      });
    }),
);

/** Age, height and weight: reception or a coach (UI-12, UI-14). */
export const updateBodyAction = clinicAction(
  {
    name: "member.body",
    permission: "members:body",
    schema: z.object({ memberId: idField, age: optionalInt(1, 120, "Age"), heightCm: optionalNumber(50, 250, "Height"), weightKg: optionalNumber(10, 400, "Weight") }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { rules, today } = await clubScope(tx, session.clinicId);
      if (input.age !== null && (input.age < rules["registration.ageMin"] || input.age > rules["registration.ageMax"])) {
        throw new AppError(`Age must be between ${rules["registration.ageMin"]} and ${rules["registration.ageMax"]}.`, { age: "Outside the club's limits" });
      }
      const { before } = await updateBody(tx, input.memberId, { age: input.age, heightCm: input.heightCm, weightKg: input.weightKg }, today);
      await audit(tx, { action: "MEMBER_BODY_UPDATED", targetType: "member", targetId: input.memberId, memberId: input.memberId, details: { before, after: { age: input.age, heightCm: input.heightCm, weightKg: input.weightKg } } });
    }),
);

/** Marks a member as a duplicate of another (UI-10, MB-11). */
export const markDuplicateAction = clinicAction(
  { name: "member.duplicate", permission: "members:status", schema: z.object({ memberId: idField, keepCode: requiredText(30, "Member ID"), takeMobile: checkbox }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { rules, today } = await clubScope(tx, session.clinicId);
      const [keep] = await tx.select({ id: members.id }).from(members).where(eq(members.memberCode, input.keepCode.trim().toUpperCase())).limit(1);
      if (!keep) throw new AppError("No member has that ID.", { keepCode: "Not found" });
      const { dup, keep: kept } = await markDuplicate(tx, { duplicateId: input.memberId, keepId: keep.id, takeMobile: input.takeMobile, rules, today });
      await audit(tx, { action: "MEMBER_MARKED_DUPLICATE", targetType: "member", targetId: dup.id, memberId: dup.id, severity: "warning", details: { keep: kept.memberCode, takeMobile: input.takeMobile } });
      await audit(tx, { action: "MEMBER_DUPLICATE_KEPT", targetType: "member", targetId: kept.id, memberId: kept.id, details: { duplicate: dup.memberCode, takeMobile: input.takeMobile } });
      return { keepId: kept.id };
    }),
);

export const forgetDevicesAction = clinicAction({ name: "member.forget_devices", permission: "members:write", schema: z.object({ memberId: idField }) }, async ({ db, audit }, input) =>
  db(async (tx) => {
    await forgetDevices(tx, input.memberId);
    await audit(tx, { action: "MEMBER_DEVICES_FORGOTTEN", targetType: "member", targetId: input.memberId, memberId: input.memberId });
  }),
);

// ---------------------------------------------------------------------------
// Registration requests
// ---------------------------------------------------------------------------

/**
 * Approves a request with reception's choice for today (BL: new member options):
 * single = a paid single visit (checked in, to bill), trial = a free trial
 * visit, package = no visit yet (Sell package opens next and can check them
 * in), none = approve only. Without a choice the club's first-visit rule decides.
 */
export const approveRequestAction = clinicAction(
  {
    name: "registration.approve",
    permission: "registrations:review",
    schema: z.object({ requestId: idField, fullName: optionalText(100), firstVisit: z.enum(["single", "trial", "package", "none"]).optional() }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { club, rules, today } = await clubScope(tx, session.clinicId);
      if ((input.firstVisit === "single" || input.firstVisit === "trial") && !can(session, "attendance:manage")) {
        throw new AppError("You are not allowed to check members in. Approve only, or ask a Club Manager.");
      }
      if (input.firstVisit === "trial" && !can(session, "attendance:free_trial")) {
        throw new AppError("You are not allowed to give free trial visits. Ask a Club Manager.");
      }
      const firstVisit = input.firstVisit === "single" ? "to_bill" : input.firstVisit === "trial" ? "free_trial" : input.firstVisit ? "none" : undefined;
      const { member, visitId, nameCorrected } = await approveRequest(tx, club, input.requestId, { type: "staff", id: session.userId }, rules, today, { fullName: input.fullName }, firstVisit);
      await audit(tx, { action: "REGISTRATION_APPROVED", targetType: "registration", targetId: input.requestId, memberId: member.id, details: { memberCode: member.memberCode, nameCorrected: nameCorrected || undefined, firstVisit: input.firstVisit ?? "club_rule" } });
      if (visitId) await audit(tx, { action: "CHECK_IN", targetType: "visit", targetId: visitId, memberId: member.id, details: { source: "approval" } });
      return { memberId: member.id, memberCode: member.memberCode, visitOpened: visitId !== null, visitId, firstVisit: input.firstVisit ?? null };
    }),
);

export const rejectRequestAction = clinicAction(
  { name: "registration.reject", permission: "registrations:review", schema: z.object({ requestId: idField, reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await rejectRequest(tx, input.requestId, { type: "staff", id: session.userId }, input.reason);
      await audit(tx, { action: "REGISTRATION_REJECTED", targetType: "registration", targetId: input.requestId, details: { reason: input.reason } });
    }),
);

export const requestCorrectionAction = clinicAction(
  { name: "registration.correction", permission: "registrations:review", schema: z.object({ requestId: idField, note: requiredText(300, "Note") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await requestCorrection(tx, input.requestId, { type: "staff", id: session.userId }, input.note);
      await audit(tx, { action: "REGISTRATION_CORRECTION_REQUESTED", targetType: "registration", targetId: input.requestId });
    }),
);

// ---------------------------------------------------------------------------
// Privacy requests (SC-1): the same service as the Admin panel's.
// ---------------------------------------------------------------------------

export const withdrawConsentAction = clinicAction(
  { name: "member.withdraw_consent", permission: "members:privacy", schema: z.object({ memberId: idField, purpose: z.enum(CONSENT_PURPOSES) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const result = await withdrawConsent(tx, { memberId: input.memberId, purpose: input.purpose, recordedBy: session.userId });
      await audit(tx, { action: "CONSENT_WITHDRAWN", targetType: "member", targetId: input.memberId, memberId: input.memberId, severity: "warning", details: { purpose: input.purpose, revokedLinks: result.revokedLinks } });
      return { revokedLinks: result.revokedLinks };
    }),
);

export const anonymiseMemberAction = clinicAction(
  { name: "member.anonymise", permission: "members:privacy", schema: z.object({ memberId: idField, confirm: z.literal("ERASE", { message: "Type ERASE to confirm" }) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const result = await anonymiseMember(tx, { memberId: input.memberId, actorId: session.userId });
      await audit(tx, { action: "MEMBER_ANONYMISED", targetType: "member", targetId: input.memberId, memberId: input.memberId, severity: "critical", details: result });
      return result;
    }),
);
