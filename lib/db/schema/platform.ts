import { boolean, check, date, index, integer, jsonb, numeric, primaryKey, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createdAt, id, platformSchema, updatedAt } from "./_shared";
import { encryptedText } from "./_encrypted";

/** What NuvaLyf sells to an organisation: modules and limits. */
export const plans = platformSchema.table(
  "plans",
  {
    id: id(),
    name: varchar("name", { length: 100 }).notNull(),
    description: text("description"),
    /** Most clubs an organisation on this plan may run. Null: no limit. */
    maxClubs: integer("max_clubs"),
    /** Most admin users an organisation on this plan may have. Null: no limit. */
    maxAdmins: integer("max_admins"),
    /** What the plan costs per billing cycle (for NuvaLyf's own records). Null: not priced. */
    price: numeric("price", { precision: 12, scale: 2 }),
    billingCycle: varchar("billing_cycle", { length: 10 }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("plans_name_lower_idx").on(sql`lower(${t.name})`),
    check("plans_max_clubs_check", sql`${t.maxClubs} IS NULL OR ${t.maxClubs} BETWEEN 1 AND 10000`),
    check("plans_max_admins_check", sql`${t.maxAdmins} IS NULL OR ${t.maxAdmins} BETWEEN 1 AND 10000`),
    check("plans_price_check", sql`${t.price} IS NULL OR ${t.price} >= 0`),
    check("plans_cycle_check", sql`${t.billingCycle} IS NULL OR ${t.billingCycle} IN ('monthly', 'quarterly', 'yearly')`),
  ],
);

export const planModules = platformSchema.table(
  "plan_modules",
  {
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    module: varchar("module", { length: 50 }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.planId, t.module] })],
);

/**
 * The most active staff accounts a plan allows per club for a role (e.g. 2 reception).
 * No row for a role: no limit. A club's own limit replaces this one.
 */
export const planSeatLimits = platformSchema.table(
  "plan_seat_limits",
  {
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    roleKey: varchar("role_key", { length: 50 }).notNull(),
    maxUsers: integer("max_users").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.planId, t.roleKey] }),
    check("plan_seat_limits_max_check", sql`${t.maxUsers} BETWEEN 0 AND 10000`),
  ],
);

/** A NuvaLyf customer: the company that runs one or more clubs. */
export const organizations = platformSchema.table(
  "organizations",
  {
    id: id(),
    name: varchar("name", { length: 200 }).notNull(),
    /** Short code, e.g. "fitlife". Prefixes nothing; identifies the organisation in the console. */
    code: varchar("code", { length: 40 }).notNull(),
    status: varchar("status", { length: 20 }).notNull().default("active"),
    planId: uuid("plan_id").references(() => plans.id, { onDelete: "set null" }),
    contactName: varchar("contact_name", { length: 200 }),
    contactEmail: varchar("contact_email", { length: 255 }),
    contactPhone: varchar("contact_phone", { length: 50 }),
    /** Time zone for organisation-wide pages (Admin dashboard, finance, audit). */
    timezone: varchar("timezone", { length: 64 }).notNull().default("Asia/Kolkata"),
    /** Subscription with NuvaLyf: trial end and the date paid up to. Null: not tracked. */
    trialEndsOn: date("trial_ends_on"),
    paidUntil: date("paid_until"),
    /** A message shown to the organisation's admins (e.g. a payment reminder). */
    notice: text("notice"),
    /** Admins and staff can read and export but not change anything (before a suspension). */
    readOnly: boolean("read_only").notNull().default(false),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    suspendedReason: text("suspended_reason"),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("organizations_code_idx").on(t.code),
    check("organizations_status_check", sql`${t.status} IN ('active', 'suspended')`),
    check("organizations_code_format_check", sql`${t.code} ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'`),
  ],
);

/**
 * The clubs. The table keeps its technical name ("clinics") and every club-owned
 * table refers to it through clinic_id.
 */
export const clinics = platformSchema.table(
  "clinics",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 200 }).notNull(),
    /** Short code staff use to sign in, e.g. "anna-nagar". Unique across NUVA CLUB. */
    code: varchar("code", { length: 40 }).notNull(),
    /** Opaque token printed in the club's QR code. Regenerating it retires old prints. */
    qrToken: varchar("qr_token", { length: 64 }).notNull(),
    status: varchar("status", { length: 20 }).notNull().default("active"),
    contactName: varchar("contact_name", { length: 200 }),
    contactEmail: varchar("contact_email", { length: 255 }),
    contactPhone: varchar("contact_phone", { length: 50 }),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    suspendedReason: text("suspended_reason"),
    /** Who suspended it: "platform" (NuvaLyf) or "organization" (its own owner). Null on old rows means NuvaLyf. */
    suspendedBy: varchar("suspended_by", { length: 20 }),
    /** Deleted by the organisation's owner: hidden everywhere, records kept for tax. NuvaLyf can restore it. */
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedBy: uuid("closed_by"),
    closedReason: text("closed_reason"),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("clinics_code_idx").on(t.code),
    uniqueIndex("clinics_qr_token_idx").on(t.qrToken),
    index("clinics_organization_idx").on(t.organizationId),
    check("clinics_status_check", sql`${t.status} IN ('active', 'suspended', 'closed')`),
    check("clinics_suspended_by_check", sql`${t.suspendedBy} IS NULL OR ${t.suspendedBy} IN ('platform', 'organization')`),
    check("clinics_code_format_check", sql`${t.code} ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'`),
  ],
);

export const operators = platformSchema.table(
  "operators",
  {
    id: id(),
    email: varchar("email", { length: 255 }).notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    passwordHash: text("password_hash").notNull(),
    role: varchar("role", { length: 30 }).notNull(),
    status: varchar("status", { length: 20 }).notNull().default("active"),
    mustChangePassword: boolean("must_change_password").notNull().default(true),
    sessionVersion: integer("session_version").notNull().default(1),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    /** Two-step sign-in (TOTP). The secrets are encrypted in the application. */
    mfaSecret: encryptedText("operators", "mfa_secret"),
    /** Set while the person is adding the account to their authenticator app. */
    mfaPendingSecret: encryptedText("operators", "mfa_pending_secret"),
    mfaEnabledAt: timestamp("mfa_enabled_at", { withTimezone: true }),
    /** The last time step accepted: a code cannot be used twice. */
    mfaLastStep: integer("mfa_last_step"),
    /** SHA-256 of each unused recovery code. */
    mfaRecoveryHashes: jsonb("mfa_recovery_hashes").$type<string[]>().notNull().default([]),
    /** Proved by a code sent to the address; changing the address clears it. */
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    /** HMAC of the code emailed for verification; never the code itself. */
    emailCodeHash: varchar("email_code_hash", { length: 64 }),
    emailCodeExpiresAt: timestamp("email_code_expires_at", { withTimezone: true }),
    emailCodeSentAt: timestamp("email_code_sent_at", { withTimezone: true }),
    /** Wrong entries for the current code; at the limit a new code is needed. */
    emailCodeAttempts: integer("email_code_attempts").notNull().default(0),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("operators_email_lower_idx").on(sql`lower(${t.email})`),
    check("operators_role_check", sql`${t.role} IN ('platform_admin', 'operator')`),
    check("operators_status_check", sql`${t.status} IN ('active', 'disabled')`),
  ],
);

/**
 * A club's own limit for a role, set by the platform; it replaces the plan's
 * limit for that role. maxUsers null: no limit. No row: the plan's limit applies.
 */
export const clinicSeatLimits = platformSchema.table(
  "clinic_seat_limits",
  {
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id, { onDelete: "cascade" }),
    roleKey: varchar("role_key", { length: 50 }).notNull(),
    maxUsers: integer("max_users"),
    updatedBy: uuid("updated_by"),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.clinicId, t.roleKey] }),
    check("clinic_seat_limits_max_check", sql`${t.maxUsers} IS NULL OR ${t.maxUsers} BETWEEN 0 AND 10000`),
  ],
);

/** Append-only (trigger in db/sql/security.sql). */
export const platformAuditEvents = platformSchema.table(
  "audit_events",
  {
    id: id(),
    operatorId: uuid("operator_id"),
    action: varchar("action", { length: 100 }).notNull(),
    targetType: varchar("target_type", { length: 50 }),
    targetId: varchar("target_id", { length: 100 }),
    outcome: varchar("outcome", { length: 20 }).notNull().default("success"),
    details: jsonb("details"),
    ipAddress: varchar("ip_address", { length: 45 }),
    createdAt: createdAt(),
  },
  (t) => [
    index("platform_audit_created_idx").on(t.createdAt),
    check("platform_audit_outcome_check", sql`${t.outcome} IN ('success', 'denied', 'error')`),
  ],
);

/**
 * Per-club usage counts (db/sql/views.sql). Counts only: the platform role
 * can read this view but has no grant on any club table.
 */
export const clinicUsage = platformSchema
  .view("clinic_usage", {
    clinicId: uuid("clinic_id").notNull(),
    staffTotal: integer("staff_total").notNull(),
    staffActive: integer("staff_active").notNull(),
    membersTotal: integer("members_total").notNull(),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }),
  })
  .existing();

/** Active staff accounts per club and role (db/sql/views.sql). Counts only. */
export const clinicRoleUsage = platformSchema
  .view("clinic_role_usage", {
    clinicId: uuid("clinic_id").notNull(),
    roleKey: varchar("role_key", { length: 50 }).notNull(),
    activeUsers: integer("active_users").notNull(),
  })
  .existing();

/**
 * The club in the session's account limits, plan and own limits combined
 * (db/sql/views.sql). maxUsers null: no limit; a role not listed: no limit.
 */
export const currentClinicSeatLimits = platformSchema
  .view("current_clinic_seat_limits", {
    roleKey: varchar("role_key", { length: 50 }).notNull(),
    maxUsers: integer("max_users"),
  })
  .existing();

/** Per-organisation counts for the Super Admin console (db/sql/views.sql). Counts only. */
export const organizationUsage = platformSchema
  .view("organization_usage", {
    organizationId: uuid("organization_id").notNull(),
    clubsTotal: integer("clubs_total").notNull(),
    clubsActive: integer("clubs_active").notNull(),
    adminsTotal: integer("admins_total").notNull(),
    membersTotal: integer("members_total").notNull(),
    lastAdminLoginAt: timestamp("last_admin_login_at", { withTimezone: true }),
  })
  .existing();

/** Payments an organisation made to NuvaLyf for its subscription (recorded by an operator). */
export const organizationPayments = platformSchema.table(
  "organization_payments",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    /** The subscription period this payment covers. */
    periodFrom: date("period_from").notNull(),
    periodTo: date("period_to").notNull(),
    method: varchar("method", { length: 20 }).notNull(),
    reference: varchar("reference", { length: 120 }),
    note: varchar("note", { length: 300 }),
    recordedBy: uuid("recorded_by"),
    createdAt: createdAt(),
  },
  (t) => [
    index("organization_payments_org_idx").on(t.organizationId, t.createdAt),
    check("organization_payments_amount_check", sql`${t.amount} > 0`),
    check("organization_payments_period_check", sql`${t.periodTo} >= ${t.periodFrom}`),
    check("organization_payments_method_check", sql`${t.method} IN ('bank_transfer', 'upi', 'card', 'cash', 'cheque', 'other')`),
  ],
);
