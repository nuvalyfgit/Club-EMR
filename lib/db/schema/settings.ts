import { integer, jsonb, primaryKey, text, uuid, varchar } from "drizzle-orm/pg-core";
import { appSchema, clinicId, createdAt, updatedAt } from "./_shared";
import { encryptedText } from "./_encrypted";
import { clinics } from "./platform";

/** One row per club: identity shown on screens, invoices and reports. Edited in the Admin panel. */
export const clinicSettings = appSchema.table("clinic_settings", {
  clinicId: uuid("clinic_id")
    .primaryKey()
    .references(() => clinics.id, { onDelete: "restrict" }),
  displayName: varchar("display_name", { length: 200 }).notNull(),
  addressLine: text("address_line"),
  city: varchar("city", { length: 100 }),
  phone: varchar("phone", { length: 50 }),
  email: varchar("email", { length: 255 }),
  timezone: varchar("timezone", { length: 64 }).notNull().default("Asia/Kolkata"),
  /** Shown on the member page, e.g. "Mon–Sat 6:00–10:00". */
  openingHours: varchar("opening_hours", { length: 200 }),
  /** Extra lines printed under the club name on invoices and reports. */
  letterheadText: text("letterhead_text"),
  footerText: text("footer_text"),
  currency: varchar("currency", { length: 3 }).notNull().default("INR"),
  /** Club logo as a small data: URL (PNG, JPEG or WebP, at most ~150 KB), shown on member pages, invoices and reports. */
  logoDataUrl: text("logo_data_url"),
  /** Seeds the rotating check-in code shown at reception. Encrypted. */
  checkinSecret: encryptedText("clinic_settings", "checkin_secret").notNull(),
  updatedBy: uuid("updated_by"),
  updatedAt: updatedAt(),
});

/** The club's own rule values (lib/club-rules). Only keys that differ from the organisation default. */
export const clubRules = appSchema.table("club_rules", {
  clinicId: uuid("clinic_id")
    .primaryKey()
    .references(() => clinics.id, { onDelete: "restrict" }),
  rules: jsonb("rules").$type<Record<string, unknown>>().notNull().default({}),
  updatedBy: uuid("updated_by"),
  updatedAt: updatedAt(),
});

/** Per-club number sequences: member IDs, invoice numbers. */
export const clinicCounters = appSchema.table(
  "clinic_counters",
  {
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    key: varchar("key", { length: 40 }).notNull(),
    value: integer("value").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.clinicId, t.key] })],
);

/** Retry-safe operations (lib/idempotency.ts): a key, its input fingerprint and its result. */
export const idempotencyKeys = appSchema.table(
  "idempotency_keys",
  {
    clinicId: clinicId(),
    scope: varchar("scope", { length: 40 }).notNull(),
    key: varchar("key", { length: 64 }).notNull(),
    fingerprint: varchar("fingerprint", { length: 64 }).notNull(),
    result: jsonb("result"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.clinicId, t.scope, t.key] })],
);
