"use server";

// Club panel: members and registration requests.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { AppError } from "@/lib/errors";
import { normalizeMobile } from "@/lib/phone";
import { DEFAULT_COUNTRY_CODE } from "@/lib/config";
import { idField, optionalEmail, optionalInt, optionalNumber, optionalText, requiredText } from "@/lib/validation";
import { createMember, forgetDevices, updateMember } from "@/features/members/members.service";
import { approveRequest, rejectRequest, requestCorrection } from "@/features/members/registration.service";
import { registrationProblems } from "@/features/members/member-rules";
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

const addSchema = z.object({
  fullName: requiredText(100, "Name"),
  mobile: mobileField,
  email: optionalEmail,
  sex: sexField,
  age: optionalInt(1, 120, "Age"),
  weightKg: optionalNumber(10, 400, "Weight"),
  heightCm: optionalNumber(50, 250, "Height"),
});

export const addMemberAction = clinicAction({ name: "member.add", permission: "members:write", schema: addSchema }, async ({ session, db, audit }, input) =>
  db(async (tx) => {
    const { club, rules, today } = await clubScope(tx, session.clinicId);
    const problems = registrationProblems({ fullName: input.fullName, age: input.age, weightKg: input.weightKg }, rules);
    if (Object.keys(problems).length) throw new AppError(Object.values(problems)[0], problems);
    const member = await createMember(
      tx,
      club,
      { ...input, email: input.email ?? null, sex: input.sex ?? null, source: "reception", approvedBy: session.userId, createdBy: session.userId },
      rules,
      today,
    );
    await audit(tx, { action: "MEMBER_ADDED", targetType: "member", targetId: member.id, memberId: member.id, details: { memberCode: member.memberCode, source: "reception" } });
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
  status: z.enum(["active", "inactive", "blocked"]),
});

export const updateMemberAction = clinicAction({ name: "member.update", permission: "members:write", schema: updateSchema }, async ({ session, db, audit }, input) =>
  db(async (tx) => {
    const { rules, today } = await clubScope(tx, session.clinicId);
    const { memberId, ...fields } = input;
    const { before } = await updateMember(tx, memberId, { ...fields, email: fields.email ?? null, sex: fields.sex ?? null, notes: fields.notes ?? null }, rules, today);
    const changes = Object.keys(fields).filter((k) => k !== "notes" && String((before as Record<string, unknown>)[k] ?? "") !== String((fields as Record<string, unknown>)[k] ?? ""));
    await audit(tx, { action: "MEMBER_UPDATED", targetType: "member", targetId: memberId, memberId, details: { changes, status: fields.status } });
    return { id: memberId };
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

export const approveRequestAction = clinicAction({ name: "registration.approve", permission: "registrations:review", schema: z.object({ requestId: idField }) }, async ({ session, db, audit }, input) =>
  db(async (tx) => {
    const { club, rules, today } = await clubScope(tx, session.clinicId);
    const { member, visitOpened } = await approveRequest(tx, club, input.requestId, { type: "staff", id: session.userId }, rules, today);
    await audit(tx, { action: "REGISTRATION_APPROVED", targetType: "registration", targetId: input.requestId, memberId: member.id, details: { memberCode: member.memberCode } });
    if (visitOpened) await audit(tx, { action: "CHECK_IN", targetType: "member", targetId: member.id, memberId: member.id, details: { source: "approval" } });
    return { memberId: member.id, memberCode: member.memberCode, visitOpened };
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
