import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, jsonb, numeric, text, timestamp, unique, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { appSchema, clinicId, createdAt, id, updatedAt } from "./_shared";
import { encryptedText } from "./_encrypted";
import { clinics } from "./platform";

/**
 * A club member. Created when reception approves a registration request
 * (or adds a walk-in). The mobile number is collected but not verified.
 */
export const members = appSchema.table(
  "members",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    /** Human member ID shown on cards and receipts, e.g. "NC-0007". Unique per club. */
    memberCode: varchar("member_code", { length: 30 }).notNull(),
    fullName: varchar("full_name", { length: 200 }).notNull(),
    /** Digits only, with country code (lib/phone.ts). Indexed for lookups; uniqueness is a club rule. */
    mobile: varchar("mobile", { length: 20 }).notNull(),
    email: varchar("email", { length: 255 }),
    sex: varchar("sex", { length: 10 }),
    dateOfBirth: date("date_of_birth"),
    /** Age as told at registration, and the day it was told: age today is computed from both. */
    age: integer("age"),
    ageRecordedOn: date("age_recorded_on"),
    weightKg: numeric("weight_kg", { precision: 5, scale: 1 }),
    heightCm: numeric("height_cm", { precision: 5, scale: 1 }),
    notes: encryptedText("members", "notes"),
    status: varchar("status", { length: 20 }).notNull().default("active"),
    /** Bumped to sign out every phone that remembers this member. */
    deviceVersion: integer("device_version").notNull().default(1),
    nextAssessmentOn: date("next_assessment_on"),
    source: varchar("source", { length: 20 }).notNull().default("qr"),
    approvedBy: uuid("approved_by"),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("members_clinic_id_uq").on(t.clinicId, t.id),
    uniqueIndex("members_clinic_code_uq").on(t.clinicId, t.memberCode),
    index("members_clinic_mobile_idx").on(t.clinicId, t.mobile),
    index("members_clinic_name_idx").on(t.clinicId, sql`lower(${t.fullName})`),
    check("members_status_check", sql`${t.status} IN ('active', 'inactive', 'blocked')`),
    check("members_sex_check", sql`${t.sex} IS NULL OR ${t.sex} IN ('male', 'female', 'other')`),
    check("members_source_check", sql`${t.source} IN ('qr', 'reception', 'import')`),
    check("members_age_check", sql`${t.age} IS NULL OR ${t.age} BETWEEN 1 AND 120`),
    check("members_weight_check", sql`${t.weightKg} IS NULL OR ${t.weightKg} BETWEEN 10 AND 400`),
    check("members_height_check", sql`${t.heightCm} IS NULL OR ${t.heightCm} BETWEEN 50 AND 250`),
  ],
);

/** The consent wording a member agreed to, versioned per club. */
export const consentNotices = appSchema.table(
  "consent_notices",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    purpose: varchar("purpose", { length: 30 }).notNull(),
    version: integer("version").notNull(),
    text: text("text").notNull(),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("consent_notices_uq").on(t.clinicId, t.purpose, t.version),
    check("consent_notices_purpose_check", sql`${t.purpose} IN ('data_collection', 'assessment', 'sharing')`),
  ],
);

/** A member's self-registration from the club QR, waiting for reception. */
export const registrationRequests = appSchema.table(
  "registration_requests",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    status: varchar("status", { length: 30 }).notNull().default("pending"),
    fullName: varchar("full_name", { length: 200 }).notNull(),
    mobile: varchar("mobile", { length: 20 }).notNull(),
    email: varchar("email", { length: 255 }),
    sex: varchar("sex", { length: 10 }),
    age: integer("age"),
    weightKg: numeric("weight_kg", { precision: 5, scale: 1 }),
    heightCm: numeric("height_cm", { precision: 5, scale: 1 }),
    extra: jsonb("extra").$type<Record<string, string>>(),
    consentGiven: boolean("consent_given").notNull(),
    noticeVersion: integer("notice_version").notNull(),
    correctionNote: varchar("correction_note", { length: 500 }),
    decisionReason: varchar("decision_reason", { length: 500 }),
    reviewedBy: uuid("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    memberId: uuid("member_id"),
    /** SHA-256 of the token in the member's status link (the raw token is only in their cookie). */
    accessTokenHash: varchar("access_token_hash", { length: 64 }).notNull(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("registration_token_uq").on(t.accessTokenHash),
    index("registration_clinic_status_idx").on(t.clinicId, t.status, t.submittedAt),
    index("registration_clinic_mobile_idx").on(t.clinicId, t.mobile),
    foreignKey({ columns: [t.clinicId, t.memberId], foreignColumns: [members.clinicId, members.id], name: "registration_member_fk" }),
    check("registration_status_check", sql`${t.status} IN ('pending', 'correction_requested', 'approved', 'rejected', 'withdrawn')`),
    check("registration_consent_check", sql`${t.consentGiven}`),
    check("registration_sex_check", sql`${t.sex} IS NULL OR ${t.sex} IN ('male', 'female', 'other')`),
  ],
);

/** Append-only record of every consent given or withdrawn. */
export const memberConsents = appSchema.table(
  "member_consents",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    memberId: uuid("member_id"),
    requestId: uuid("request_id"),
    purpose: varchar("purpose", { length: 30 }).notNull(),
    noticeVersion: integer("notice_version").notNull(),
    granted: boolean("granted").notNull(),
    source: varchar("source", { length: 20 }).notNull(),
    recordedBy: uuid("recorded_by"),
    createdAt: createdAt(),
  },
  (t) => [
    index("member_consents_member_idx").on(t.clinicId, t.memberId, t.createdAt),
    foreignKey({ columns: [t.clinicId, t.memberId], foreignColumns: [members.clinicId, members.id], name: "member_consents_member_fk" }),
    check("member_consents_purpose_check", sql`${t.purpose} IN ('data_collection', 'assessment', 'sharing')`),
    check("member_consents_source_check", sql`${t.source} IN ('member', 'reception')`),
    check("member_consents_subject_check", sql`${t.memberId} IS NOT NULL OR ${t.requestId} IS NOT NULL`),
  ],
);
