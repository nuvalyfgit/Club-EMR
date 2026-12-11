"use server";

// Club panel: nutrition assessments, corrections and report sharing.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { appUrl } from "@/lib/app-url";
import { AppError } from "@/lib/errors";
import { checkbox, idField, optionalInt, optionalNumber, optionalText, requiredText } from "@/lib/validation";
import { correctAssessment, createShare, recordAssessment, revokeShare, voidAssessment } from "@/features/nutrition/nutrition.service";
import { eq } from "drizzle-orm";
import { members, nutritionAssessments } from "@/lib/db/schema";
import { emailEnabled, maskEmail } from "@/lib/email/config";
import { sendEmail } from "@/lib/email/mailer";
import { reportEmail } from "@/features/nutrition/report-email";
import { clubScope } from "./club-context";

const measurementFields = {
  heightCm: z.coerce.number({ message: "Height is required" }).min(50, "Height must be at least 50 cm").max(250, "Height must be at most 250 cm"),
  weightKg: z.coerce.number({ message: "Weight is required" }).min(10, "Weight must be at least 10 kg").max(400, "Weight must be at most 400 kg"),
  bodyFatPct: optionalNumber(2, 75, "Body fat"),
  visceralFat: optionalNumber(1, 60, "Visceral fat"),
  muscleMassKg: optionalNumber(5, 150, "Muscle mass"),
  skeletalMusclePct: optionalNumber(5, 70, "Skeletal muscle"),
  bodyWaterPct: optionalNumber(20, 80, "Body water"),
  boneMassKg: optionalNumber(0.5, 10, "Bone mass"),
  metabolicAge: optionalInt(10, 100, "Metabolic age"),
  waistCm: optionalNumber(30, 250, "Waist"),
  tsfMm: optionalNumber(2, 60, "Triceps skinfold"),
  deviceBmr: optionalInt(500, 5000, "Device BMR"),
};

function measurements(input: z.infer<z.ZodObject<typeof measurementFields>>) {
  const { heightCm, weightKg, ...rest } = input;
  return { heightCm, weightKg, ...rest };
}

const recordSchema = z.object({
  memberId: idField,
  assessedOn: z.iso.date("Enter a valid date"),
  sex: z.enum(["male", "female"], { message: "Choose male or female (needed for the reference ranges)" }),
  ...measurementFields,
  deviceModel: optionalText(80),
  goals: optionalText(500),
  observations: optionalText(4000),
  recommendations: optionalText(4000),
  consentNow: checkbox,
  ageYears: optionalInt(1, 120, "Age"),
});

export const recordAssessmentAction = clinicAction({ name: "nutrition.record", permission: "nutrition:write", module: "nutrition", schema: recordSchema }, async ({ session, db, audit }, input) =>
  db(async (tx) => {
    const { rules, today } = await clubScope(tx, session.clinicId);
    if (input.assessedOn > today) throw new AppError("The assessment date cannot be in the future.", { assessedOn: "Cannot be in the future" });
    const { memberId, assessedOn, sex, deviceModel, goals, observations, recommendations, consentNow, ageYears, ...m } = input;
    const row = await recordAssessment(tx, {
      clinicId: session.clinicId,
      memberId,
      assessedOn,
      sex,
      measurements: measurements(m),
      deviceModel,
      goals,
      observations,
      recommendations,
      consentNow,
      ageYears: ageYears ?? undefined,
      actorId: session.userId,
      rules,
      today,
    });
    await audit(tx, { action: "ASSESSMENT_RECORDED", targetType: "assessment", targetId: row.id, memberId });
    return { id: row.id };
  }),
);

const correctSchema = z.object({
  assessmentId: idField,
  ...measurementFields,
  observations: optionalText(4000),
  recommendations: optionalText(4000),
  reason: requiredText(300, "Reason"),
});

export const correctAssessmentAction = clinicAction({ name: "nutrition.correct", permission: "nutrition:write", module: "nutrition", schema: correctSchema }, async ({ session, db, audit }, input) =>
  db(async (tx) => {
    const { rules } = await clubScope(tx, session.clinicId);
    const { assessmentId, observations, recommendations, reason, ...m } = input;
    const before = await correctAssessment(tx, { assessmentId, measurements: measurements(m), observations, recommendations, reason, actorId: session.userId, rules });
    await audit(tx, { action: "ASSESSMENT_CORRECTED", targetType: "assessment", targetId: assessmentId, memberId: before.memberId, details: { version: before.version + 1 } });
    return { id: assessmentId };
  }),
);

/** Wrong member or date: the assessment is kept on record but leaves reports and progress. */
export const voidAssessmentAction = clinicAction(
  { name: "nutrition.void", permission: "nutrition:write", module: "nutrition", schema: z.object({ assessmentId: idField, reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const a = await voidAssessment(tx, { assessmentId: input.assessmentId, reason: input.reason, actorId: session.userId });
      await audit(tx, { action: "ASSESSMENT_VOIDED", targetType: "assessment", targetId: a.id, memberId: a.memberId, severity: "warning", details: { assessedOn: a.assessedOn, reason: input.reason } });
      return { memberId: a.memberId };
    }),
);

export const createShareAction = clinicAction(
  { name: "nutrition.share", permission: "nutrition:share", module: "nutrition", schema: z.object({ assessmentId: idField, channel: z.enum(["link", "whatsapp", "email"]).default("link") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { club, rules } = await clubScope(tx, session.clinicId);
      if (input.channel === "whatsapp" && rules["sharing.whatsapp"] === "off") throw new AppError("WhatsApp sharing is turned off for this club.");
      let recipient: { email: string; firstName: string } | null = null;
      if (input.channel === "email") {
        if (!rules["sharing.email"]) throw new AppError("Email sharing is turned off for this club.");
        if (!emailEnabled()) throw new AppError("Email is not set up on this server. Share the link on WhatsApp or copy it instead.");
        const [row] = await tx
          .select({ email: members.email, fullName: members.fullName })
          .from(nutritionAssessments)
          .innerJoin(members, eq(members.id, nutritionAssessments.memberId))
          .where(eq(nutritionAssessments.id, input.assessmentId))
          .limit(1);
        if (!row) throw new AppError("Assessment not found.");
        if (!row.email) throw new AppError("This member has no email address. Add one on their profile first.");
        recipient = { email: row.email, firstName: row.fullName.split(" ")[0] };
      }
      const { share, token } = await createShare(tx, { clinicId: session.clinicId, assessmentId: input.assessmentId, channel: input.channel, recipient: recipient?.email, days: rules["sharing.linkDays"], actorId: session.userId });
      const url = await appUrl(`/r/${token}`);
      if (recipient) {
        // Sent inside the transaction: if the mail server refuses, the link is not created either.
        await sendEmail({ ...reportEmail({ to: recipient.email, firstName: recipient.firstName, clubName: club.displayName, url, expiresAt: share.expiresAt, verify: rules["sharing.verify"] === "last4", timeZone: club.timezone }), fromName: club.displayName, replyTo: club.email ?? undefined }).catch(() => {
          throw new AppError("The email could not be sent. Check the member's address, or share the link another way.");
        });
      }
      await audit(tx, { action: "REPORT_SHARED", targetType: "assessment", targetId: input.assessmentId, memberId: share.memberId, details: { channel: input.channel, days: rules["sharing.linkDays"] } });
      return { url, expiresAt: share.expiresAt.toISOString(), verify: rules["sharing.verify"], sentTo: recipient ? maskEmail(recipient.email) : null };
    }),
);

export const revokeShareAction = clinicAction(
  { name: "nutrition.revoke_share", permission: "nutrition:share", module: "nutrition", schema: z.object({ shareId: idField }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const share = await revokeShare(tx, input.shareId, session.userId);
      await audit(tx, { action: "REPORT_LINK_REVOKED", targetType: "assessment", targetId: share.assessmentId, memberId: share.memberId });
    }),
);
