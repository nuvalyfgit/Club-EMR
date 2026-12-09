import "server-only";

// Nutrition assessments: measurements, BMI and BMR, categories from the
// club's reference ranges (frozen into each assessment), corrections with
// history, and share links for the member.
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { assessmentCorrections, memberConsents, members, nutritionAssessments, nutritionReferenceRanges, reportShares, subscriptions } from "@/lib/db/schema";
import type { RuleValues } from "@/lib/club-rules/registry";
import { AppError } from "@/lib/errors";
import { notifyLive } from "@/lib/live";
import { newToken } from "@/lib/member-link";
import { addDaysToDateString } from "@/lib/time";
import { ageToday } from "@/features/members/member-rules";
import { bmi, buildIndicators, mifflinStJeor, type MeasurementKey, type ReferenceRange } from "./nutrition-rules";

export type Assessment = typeof nutritionAssessments.$inferSelect;

export async function activeRanges(tx: Tx): Promise<ReferenceRange[]> {
  return tx
    .select({
      id: nutritionReferenceRanges.id,
      measurement: nutritionReferenceRanges.measurement,
      unit: nutritionReferenceRanges.unit,
      sex: nutritionReferenceRanges.sex,
      ageMin: nutritionReferenceRanges.ageMin,
      ageMax: nutritionReferenceRanges.ageMax,
      low: nutritionReferenceRanges.low,
      high: nutritionReferenceRanges.high,
      veryHigh: nutritionReferenceRanges.veryHigh,
      version: nutritionReferenceRanges.version,
    })
    .from(nutritionReferenceRanges)
    .where(isNull(nutritionReferenceRanges.retiredAt))
    .orderBy(asc(nutritionReferenceRanges.measurement), asc(nutritionReferenceRanges.ageMin));
}

export type MeasurementsInput = {
  heightCm: number;
  weightKg: number;
  bodyFatPct?: number | null;
  visceralFat?: number | null;
  muscleMassKg?: number | null;
  skeletalMusclePct?: number | null;
  bodyWaterPct?: number | null;
  boneMassKg?: number | null;
  metabolicAge?: number | null;
  waistCm?: number | null;
  tsfMm?: number | null;
  deviceBmr?: number | null;
};

const dec = (v: number | null | undefined, digits = 1) => (v === null || v === undefined ? null : v.toFixed(digits));

function computed(input: MeasurementsInput, sex: "male" | "female", ageYears: number, rules: RuleValues, ranges: ReferenceRange[]) {
  const bmiValue = bmi(input.weightKg, input.heightCm);
  const bmr = ageYears >= rules["nutrition.bmrMinAge"] ? mifflinStJeor({ sex, weightKg: input.weightKg, heightCm: input.heightCm, ageYears }) : (input.deviceBmr ?? 0);
  const values: Partial<Record<MeasurementKey, number | null>> = {
    bmi: bmiValue,
    weightKg: input.weightKg,
    bodyFatPct: input.bodyFatPct ?? null,
    visceralFat: input.visceralFat ?? null,
    muscleMassKg: input.muscleMassKg ?? null,
    skeletalMusclePct: input.skeletalMusclePct ?? null,
    bodyWaterPct: input.bodyWaterPct ?? null,
    boneMassKg: input.boneMassKg ?? null,
    metabolicAge: input.metabolicAge ?? null,
    waistCm: input.waistCm ?? null,
    tsfMm: input.tsfMm ?? null,
  };
  return { bmi: bmiValue, bmr, indicators: buildIndicators(values, ranges, sex, ageYears) };
}

function measurementColumns(input: MeasurementsInput) {
  return {
    heightCm: input.heightCm.toFixed(1),
    weightKg: input.weightKg.toFixed(1),
    bodyFatPct: dec(input.bodyFatPct),
    visceralFat: dec(input.visceralFat),
    muscleMassKg: dec(input.muscleMassKg),
    skeletalMusclePct: dec(input.skeletalMusclePct),
    bodyWaterPct: dec(input.bodyWaterPct),
    boneMassKg: dec(input.boneMassKg),
    metabolicAge: input.metabolicAge ?? null,
    waistCm: dec(input.waistCm),
    tsfMm: dec(input.tsfMm),
    deviceBmr: input.deviceBmr ?? null,
  };
}

/**
 * Records an assessment. Needs the member's assessment consent (given now or
 * before), and, by the club's rule, uses one of the package's included assessments.
 */
export async function recordAssessment(
  tx: Tx,
  input: {
    clinicId: string;
    memberId: string;
    assessedOn: string;
    sex: "male" | "female";
    measurements: MeasurementsInput;
    deviceModel?: string;
    goals?: string;
    observations?: string;
    recommendations?: string;
    consentNow: boolean;
    actorId: string;
    rules: RuleValues;
    today: string;
  },
) {
  const [member] = await tx.select().from(members).where(eq(members.id, input.memberId)).for("update").limit(1);
  if (!member) throw new AppError("Member not found.");
  const age = ageToday({ age: member.age, ageRecordedOn: member.ageRecordedOn, dateOfBirth: member.dateOfBirth }, input.assessedOn);
  if (age === null) throw new AppError("Add the member's age or date of birth before an assessment.");

  const [consent] = await tx
    .select()
    .from(memberConsents)
    .where(and(eq(memberConsents.memberId, member.id), eq(memberConsents.purpose, "assessment")))
    .orderBy(desc(memberConsents.createdAt))
    .limit(1);
  if (!consent?.granted) {
    if (!input.consentNow) throw new AppError("The member must agree to the assessment before measurements are recorded.");
    await tx.insert(memberConsents).values({ clinicId: input.clinicId, memberId: member.id, purpose: "assessment", noticeVersion: 1, granted: true, source: "reception", recordedBy: input.actorId });
  }

  let subscriptionId: string | null = null;
  if (input.rules["packages.assessmentUsesCredit"]) {
    const [sub] = await tx
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.memberId, member.id), eq(subscriptions.status, "active"), sql`${subscriptions.assessmentsUsed} < ${subscriptions.assessmentsAllocated}`))
      .orderBy(asc(subscriptions.endsOn))
      .for("update")
      .limit(1);
    if (sub) {
      await tx.update(subscriptions).set({ assessmentsUsed: sql`${subscriptions.assessmentsUsed} + 1`, updatedAt: new Date() }).where(eq(subscriptions.id, sub.id));
      subscriptionId = sub.id;
    }
  }

  const ranges = await activeRanges(tx);
  const calc = computed(input.measurements, input.sex, age, input.rules, ranges);
  const nextAssessmentOn = addDaysToDateString(input.assessedOn, input.rules["nutrition.nextAssessmentDays"]);
  const [row] = await tx
    .insert(nutritionAssessments)
    .values({
      clinicId: input.clinicId,
      memberId: member.id,
      assessedOn: input.assessedOn,
      ageYears: age,
      sex: input.sex,
      ...measurementColumns(input.measurements),
      deviceModel: input.deviceModel || null,
      bmi: calc.bmi.toFixed(1),
      bmrEstimate: calc.bmr,
      indicators: calc.indicators,
      goals: input.goals || null,
      observations: input.observations || null,
      recommendations: input.recommendations || null,
      nextAssessmentOn,
      consentRecorded: true,
      subscriptionId,
      assessedBy: input.actorId,
    })
    .returning();
  await tx
    .update(members)
    .set({ nextAssessmentOn, weightKg: input.measurements.weightKg.toFixed(1), heightCm: input.measurements.heightCm.toFixed(1), sex: member.sex ?? input.sex, updatedAt: new Date() })
    .where(eq(members.id, member.id));
  await notifyLive(tx, { c: input.clinicId, k: "assessment", m: member.id });
  return row;
}

/** Corrects an assessment: values recomputed against the ranges it was first judged by; before/after kept forever. */
export async function correctAssessment(tx: Tx, input: { assessmentId: string; measurements: MeasurementsInput; observations?: string; recommendations?: string; reason: string; actorId: string; rules: RuleValues }) {
  const [current] = await tx.select().from(nutritionAssessments).where(eq(nutritionAssessments.id, input.assessmentId)).for("update").limit(1);
  if (!current) throw new AppError("Assessment not found.");
  const ranges = await activeRanges(tx);
  const calc = computed(input.measurements, current.sex as "male" | "female", current.ageYears, input.rules, ranges);
  const before = {
    ...measurementColumns({
      heightCm: Number(current.heightCm),
      weightKg: Number(current.weightKg),
      bodyFatPct: current.bodyFatPct === null ? null : Number(current.bodyFatPct),
      visceralFat: current.visceralFat === null ? null : Number(current.visceralFat),
      muscleMassKg: current.muscleMassKg === null ? null : Number(current.muscleMassKg),
      skeletalMusclePct: current.skeletalMusclePct === null ? null : Number(current.skeletalMusclePct),
      bodyWaterPct: current.bodyWaterPct === null ? null : Number(current.bodyWaterPct),
      boneMassKg: current.boneMassKg === null ? null : Number(current.boneMassKg),
      metabolicAge: current.metabolicAge,
      waistCm: current.waistCm === null ? null : Number(current.waistCm),
      tsfMm: current.tsfMm === null ? null : Number(current.tsfMm),
      deviceBmr: current.deviceBmr,
    }),
    bmi: current.bmi,
    bmrEstimate: current.bmrEstimate,
  };
  const afterCols = measurementColumns(input.measurements);
  const after = { ...afterCols, bmi: calc.bmi.toFixed(1), bmrEstimate: calc.bmr };
  await tx.insert(assessmentCorrections).values({ clinicId: current.clinicId, assessmentId: current.id, before, after, reason: input.reason, correctedBy: input.actorId });
  await tx
    .update(nutritionAssessments)
    .set({
      ...afterCols,
      bmi: calc.bmi.toFixed(1),
      bmrEstimate: calc.bmr,
      indicators: calc.indicators,
      observations: input.observations ?? current.observations,
      recommendations: input.recommendations ?? current.recommendations,
      version: current.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(nutritionAssessments.id, current.id));
  await notifyLive(tx, { c: current.clinicId, k: "assessment", m: current.memberId });
  return current;
}

export async function memberAssessments(tx: Tx, memberId: string): Promise<Assessment[]> {
  return tx.select().from(nutritionAssessments).where(eq(nutritionAssessments.memberId, memberId)).orderBy(asc(nutritionAssessments.assessedOn), asc(nutritionAssessments.createdAt));
}

export async function getAssessment(tx: Tx, id: string) {
  const [row] = await tx.select().from(nutritionAssessments).where(eq(nutritionAssessments.id, id)).limit(1);
  if (!row) return null;
  const corrections = await tx.select().from(assessmentCorrections).where(eq(assessmentCorrections.assessmentId, id)).orderBy(desc(assessmentCorrections.createdAt));
  return { assessment: row, corrections };
}

export async function recentAssessments(tx: Tx, limit = 50) {
  return tx
    .select({
      id: nutritionAssessments.id,
      assessedOn: nutritionAssessments.assessedOn,
      memberId: nutritionAssessments.memberId,
      memberName: members.fullName,
      memberCode: members.memberCode,
      bmi: nutritionAssessments.bmi,
      weightKg: nutritionAssessments.weightKg,
    })
    .from(nutritionAssessments)
    .innerJoin(members, eq(members.id, nutritionAssessments.memberId))
    .orderBy(desc(nutritionAssessments.assessedOn), desc(nutritionAssessments.createdAt))
    .limit(limit);
}

/** Members whose next assessment is due on or before `date`. */
export async function dueAssessments(tx: Tx, date: string, limit = 50) {
  return tx
    .select({ id: members.id, memberCode: members.memberCode, fullName: members.fullName, nextAssessmentOn: members.nextAssessmentOn })
    .from(members)
    .where(and(eq(members.status, "active"), sql`${members.nextAssessmentOn} <= ${date}`))
    .orderBy(asc(members.nextAssessmentOn))
    .limit(limit);
}

/** A share link for one assessment's report. Returns the raw token once. */
export async function createShare(tx: Tx, input: { clinicId: string; assessmentId: string; channel: "link" | "whatsapp" | "email"; recipient?: string; days: number; actorId: string }) {
  const [a] = await tx.select({ memberId: nutritionAssessments.memberId }).from(nutritionAssessments).where(eq(nutritionAssessments.id, input.assessmentId)).limit(1);
  if (!a) throw new AppError("Assessment not found.");
  const { token, hash } = newToken(24);
  const expiresAt = new Date(Date.now() + input.days * 86400_000);
  const [share] = await tx
    .insert(reportShares)
    .values({ clinicId: input.clinicId, assessmentId: input.assessmentId, memberId: a.memberId, tokenHash: hash, channel: input.channel, recipient: input.recipient || null, expiresAt, createdBy: input.actorId })
    .returning();
  return { share, token };
}

export async function listShares(tx: Tx, assessmentId: string) {
  return tx.select().from(reportShares).where(eq(reportShares.assessmentId, assessmentId)).orderBy(desc(reportShares.createdAt));
}

export async function revokeShare(tx: Tx, shareId: string, actorId: string) {
  const [share] = await tx.select().from(reportShares).where(eq(reportShares.id, shareId)).for("update").limit(1);
  if (!share) throw new AppError("Link not found.");
  if (share.revokedAt) return share;
  await tx.update(reportShares).set({ revokedAt: new Date(), revokedBy: actorId }).where(eq(reportShares.id, share.id));
  return share;
}

export type RangeInput = { measurement: string; unit: string; sex: "any" | "male" | "female"; ageMin: number; ageMax: number; low: string | null; high: string | null; veryHigh: string | null; source?: string };

/** Adds a range, retiring any active one for the same measurement, sex and age band (new version). */
export async function upsertRange(tx: Tx, clinicId: string, input: RangeInput, actorId: string) {
  const [existing] = await tx
    .select()
    .from(nutritionReferenceRanges)
    .where(
      and(
        eq(nutritionReferenceRanges.measurement, input.measurement),
        eq(nutritionReferenceRanges.sex, input.sex),
        eq(nutritionReferenceRanges.ageMin, input.ageMin),
        eq(nutritionReferenceRanges.ageMax, input.ageMax),
        isNull(nutritionReferenceRanges.retiredAt),
      ),
    )
    .for("update")
    .limit(1);
  if (existing) await tx.update(nutritionReferenceRanges).set({ retiredAt: new Date() }).where(eq(nutritionReferenceRanges.id, existing.id));
  await tx.insert(nutritionReferenceRanges).values({ clinicId, ...input, source: input.source || null, version: (existing?.version ?? 0) + 1, createdBy: actorId });
}

export async function retireRange(tx: Tx, id: string) {
  await tx.update(nutritionReferenceRanges).set({ retiredAt: new Date() }).where(and(eq(nutritionReferenceRanges.id, id), isNull(nutritionReferenceRanges.retiredAt)));
}
