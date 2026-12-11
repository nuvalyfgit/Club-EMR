// An organisation's own records. Row-level security limits every query to the
// organisation in the session (app.current_org_id(), db/sql/security.sql).
import { boolean, check, foreignKey, index, integer, jsonb, primaryKey, text, timestamp, unique, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createdAt, id, orgSchema, organizationId, updatedAt } from "./_shared";
import { encryptedText } from "./_encrypted";
import { clinics, organizations } from "./platform";

/** Admin panel users: the client's head office. */
export const admins = orgSchema.table(
  "admins",
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id, { onDelete: "restrict" }),
    email: varchar("email", { length: 255 }).notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    phone: varchar("phone", { length: 50 }),
    passwordHash: text("password_hash").notNull(),
    status: varchar("status", { length: 20 }).notNull().default("active"),
    /** Owners manage other admin users. Every organisation keeps at least one active owner. */
    isOwner: boolean("is_owner").notNull().default(false),
    /** False: limited to the clubs in admin_clubs. */
    allClubs: boolean("all_clubs").notNull().default(true),
    /** Detailed nutrition measurements need an explicit grant (spec page 9). */
    canViewNutrition: boolean("can_view_nutrition").notNull().default(false),
    /** What a non-owner admin may change (lib/access/admin-permissions.ts). Owners may do everything. */
    permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
    mustChangePassword: boolean("must_change_password").notNull().default(true),
    sessionVersion: integer("session_version").notNull().default(1),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    mfaSecret: encryptedText("admins", "mfa_secret"),
    mfaPendingSecret: encryptedText("admins", "mfa_pending_secret"),
    mfaEnabledAt: timestamp("mfa_enabled_at", { withTimezone: true }),
    mfaLastStep: integer("mfa_last_step"),
    mfaRecoveryHashes: jsonb("mfa_recovery_hashes").$type<string[]>().notNull().default([]),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("admins_org_id_id_key").on(t.organizationId, t.id),
    // Admins sign in with their email alone, so it is unique across NUVA CLUB.
    uniqueIndex("admins_email_lower_idx").on(sql`lower(${t.email})`),
    check("admins_status_check", sql`${t.status} IN ('active', 'disabled')`),
  ],
);

/** Clubs an admin may open when allClubs is false. */
export const adminClubs = orgSchema.table(
  "admin_clubs",
  {
    organizationId: organizationId(),
    adminId: uuid("admin_id").notNull(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.adminId, t.clinicId] }),
    foreignKey({ name: "admin_clubs_admin_fk", columns: [t.organizationId, t.adminId], foreignColumns: [admins.organizationId, admins.id] }).onDelete("cascade"),
  ],
);

/** Organisation-wide defaults for the club rules (lib/club-rules). Only keys that differ from the built-in default. */
export const orgSettings = orgSchema.table("settings", {
  organizationId: organizationId()
    .primaryKey()
    .references(() => organizations.id, { onDelete: "restrict" }),
  rules: jsonb("rules").$type<Record<string, unknown>>().notNull().default({}),
  updatedBy: uuid("updated_by"),
  updatedAt: updatedAt(),
});

/** Saved selections of clubs, e.g. "Chennai clubs". */
export const clubGroups = orgSchema.table(
  "club_groups",
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 100 }).notNull(),
    clinicIds: uuid("clinic_ids").array().notNull().default(sql`'{}'::uuid[]`),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("club_groups_org_name_idx").on(t.organizationId, sql`lower(${t.name})`)],
);

/** Organisation-wide number sequences (member IDs when numbered across clubs). */
export const orgCounters = orgSchema.table(
  "counters",
  {
    organizationId: organizationId().references(() => organizations.id, { onDelete: "restrict" }),
    key: varchar("key", { length: 40 }).notNull(),
    value: integer("value").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.key] })],
);

/** Admin panel audit trail (sign-ins, organisation settings, admin users). Append-only. */
export const orgAuditEvents = orgSchema.table(
  "audit_events",
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id, { onDelete: "restrict" }),
    adminId: uuid("admin_id"),
    action: varchar("action", { length: 100 }).notNull(),
    targetType: varchar("target_type", { length: 50 }),
    targetId: varchar("target_id", { length: 100 }),
    /** Set when the event concerns one club. */
    clinicId: uuid("clinic_id"),
    outcome: varchar("outcome", { length: 20 }).notNull().default("success"),
    details: jsonb("details"),
    ipAddress: varchar("ip_address", { length: 45 }),
    userAgent: varchar("user_agent", { length: 300 }),
    createdAt: createdAt(),
  },
  (t) => [
    index("org_audit_org_time_idx").on(t.organizationId, t.createdAt),
    check("org_audit_outcome_check", sql`${t.outcome} IN ('success', 'denied', 'error')`),
  ],
);
