// Shared building blocks for the NUVA CLUB schema.
//
// Postgres schemas:
//   platform - organisations, clubs (table "clinics"), plans, operators. Never holds member data.
//   org      - an organisation's own records: admin users, default club rules, saved club groups.
//              Row-level security on organization_id (db/sql/security.sql).
//   app      - everything a club owns. Every table has clinic_id (the club) and is
//              protected by row-level security (db/sql/security.sql).
//   sys      - infrastructure tables (rate limits).
import { pgSchema, timestamp, uuid } from "drizzle-orm/pg-core";

export const platformSchema = pgSchema("platform");
export const orgSchema = pgSchema("org");
export const appSchema = pgSchema("app");
export const sysSchema = pgSchema("sys");

export const id = () => uuid("id").defaultRandom().primaryKey();

export const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/** clinic_id column: the club. The FK to platform.clinics is declared per table. */
export const clinicId = () => uuid("clinic_id").notNull();

/** organization_id column for org.* tables. */
export const organizationId = () => uuid("organization_id").notNull();
