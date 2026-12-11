import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, jsonb, numeric, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { appSchema, clinicId, createdAt, id, updatedAt } from "./_shared";
import { encryptedText } from "./_encrypted";
import { clinics } from "./platform";
import { members } from "./members";

/**
 * Reference ranges that turn a measurement into a category
 * (low / normal / high / very high). Edited in the Admin panel and copied to
 * each club; a change makes a new version and retires the old one, so past
 * assessments keep the ranges they were judged by (they also snapshot them).
 */
export const nutritionReferenceRanges = appSchema.table(
  "nutrition_reference_ranges",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    measurement: varchar("measurement", { length: 40 }).notNull(),
    unit: varchar("unit", { length: 20 }).notNull(),
    sex: varchar("sex", { length: 10 }).notNull().default("any"),
    ageMin: integer("age_min").notNull().default(0),
    ageMax: integer("age_max").notNull().default(120),
    /** Category boundaries: value < low → "low"; < high → "normal"; < veryHigh → "high"; else "very high". */
    low: numeric("low", { precision: 8, scale: 2 }),
    high: numeric("high", { precision: 8, scale: 2 }),
    veryHigh: numeric("very_high", { precision: 8, scale: 2 }),
    source: varchar("source", { length: 200 }),
    version: integer("version").notNull().default(1),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
  },
  (t) => [
    index("nutrition_ranges_lookup_idx").on(t.clinicId, t.measurement).where(sql`${t.retiredAt} IS NULL`),
    check("nutrition_ranges_sex_check", sql`${t.sex} IN ('any', 'male', 'female')`),
    check("nutrition_ranges_age_check", sql`${t.ageMin} >= 0 AND ${t.ageMax} <= 150 AND ${t.ageMin} <= ${t.ageMax}`),
    check("nutrition_ranges_order_check", sql`(${t.low} IS NULL OR ${t.high} IS NULL OR ${t.low} <= ${t.high}) AND (${t.high} IS NULL OR ${t.veryHigh} IS NULL OR ${t.high} <= ${t.veryHigh})`),
  ],
);

/** One nutrition evaluation of a member: measurements, computed values and a coach's notes. */
export const nutritionAssessments = appSchema.table(
  "nutrition_assessments",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    memberId: uuid("member_id").notNull(),
    assessedOn: date("assessed_on").notNull(),
    ageYears: integer("age_years").notNull(),
    sex: varchar("sex", { length: 10 }).notNull(),
    heightCm: numeric("height_cm", { precision: 5, scale: 1 }).notNull(),
    weightKg: numeric("weight_kg", { precision: 5, scale: 1 }).notNull(),
    bodyFatPct: numeric("body_fat_pct", { precision: 4, scale: 1 }),
    visceralFat: numeric("visceral_fat", { precision: 4, scale: 1 }),
    muscleMassKg: numeric("muscle_mass_kg", { precision: 5, scale: 1 }),
    skeletalMusclePct: numeric("skeletal_muscle_pct", { precision: 4, scale: 1 }),
    /** Triceps skinfold, mm. */
    tsfMm: numeric("tsf_mm", { precision: 4, scale: 1 }),
    bodyWaterPct: numeric("body_water_pct", { precision: 4, scale: 1 }),
    boneMassKg: numeric("bone_mass_kg", { precision: 4, scale: 1 }),
    metabolicAge: integer("metabolic_age"),
    waistCm: numeric("waist_cm", { precision: 5, scale: 1 }),
    /** BMR read from the body-composition device, if it shows one. */
    deviceBmr: integer("device_bmr"),
    deviceModel: varchar("device_model", { length: 80 }),
    bmi: numeric("bmi", { precision: 4, scale: 1 }).notNull(),
    /** Mifflin–St Jeor estimate, kcal/day. */
    bmrEstimate: integer("bmr_estimate").notNull(),
    /** Category per measurement plus the range used, frozen at the time of the assessment. */
    indicators: jsonb("indicators").$type<Record<string, unknown>>().notNull(),
    goals: varchar("goals", { length: 300 }),
    observations: encryptedText("nutrition_assessments", "observations"),
    recommendations: encryptedText("nutrition_assessments", "recommendations"),
    nextAssessmentOn: date("next_assessment_on"),
    consentRecorded: boolean("consent_recorded").notNull(),
    subscriptionId: uuid("subscription_id"),
    version: integer("version").notNull().default(1),
    /** Withdrawn by a manager (wrong member or date); kept for the record, left out of reports and progress. */
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedBy: uuid("voided_by"),
    voidReason: varchar("void_reason", { length: 300 }),
    assessedBy: uuid("assessed_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("assessments_member_idx").on(t.clinicId, t.memberId, t.assessedOn),
    index("assessments_clinic_time_idx").on(t.clinicId, t.assessedOn),
    foreignKey({ columns: [t.clinicId, t.memberId], foreignColumns: [members.clinicId, members.id], name: "assessments_member_fk" }),
    check("assessments_sex_check", sql`${t.sex} IN ('male', 'female')`),
    check("assessments_consent_check", sql`${t.consentRecorded}`),
    check("assessments_height_check", sql`${t.heightCm} BETWEEN 50 AND 250`),
    check("assessments_weight_check", sql`${t.weightKg} BETWEEN 10 AND 400`),
    check("assessments_fat_check", sql`${t.bodyFatPct} IS NULL OR ${t.bodyFatPct} BETWEEN 1 AND 75`),
    check("assessments_water_check", sql`${t.bodyWaterPct} IS NULL OR ${t.bodyWaterPct} BETWEEN 20 AND 80`),
  ],
);

/** Append-only: every correction to an assessment, with the values before and after. */
export const assessmentCorrections = appSchema.table(
  "assessment_corrections",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    assessmentId: uuid("assessment_id").notNull(),
    before: jsonb("before").$type<Record<string, unknown>>().notNull(),
    after: jsonb("after").$type<Record<string, unknown>>().notNull(),
    reason: varchar("reason", { length: 500 }).notNull(),
    correctedBy: uuid("corrected_by"),
    createdAt: createdAt(),
  },
  (t) => [index("assessment_corrections_idx").on(t.clinicId, t.assessmentId, t.createdAt)],
);

/** A link that lets a member open their nutrition report. Only the token's hash is stored. */
export const reportShares = appSchema.table(
  "report_shares",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    assessmentId: uuid("assessment_id").notNull(),
    memberId: uuid("member_id").notNull(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    channel: varchar("channel", { length: 20 }).notNull(),
    recipient: varchar("recipient", { length: 255 }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by"),
    openCount: integer("open_count").notNull().default(0),
    lastOpenedAt: timestamp("last_opened_at", { withTimezone: true }),
    failedChecks: integer("failed_checks").notNull().default(0),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("report_shares_token_uq").on(t.tokenHash),
    index("report_shares_assessment_idx").on(t.clinicId, t.assessmentId),
    check("report_shares_channel_check", sql`${t.channel} IN ('link', 'whatsapp', 'email')`),
  ],
);
