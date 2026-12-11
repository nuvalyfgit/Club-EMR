import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { appSchema, clinicId, createdAt, id, updatedAt } from "./_shared";
import { clinics } from "./platform";
import { members } from "./members";

/** One visit to the club: opened at check-in, closed at check-out. */
export const visitSessions = appSchema.table(
  "visit_sessions",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    memberId: uuid("member_id").notNull(),
    subscriptionId: uuid("subscription_id"),
    status: varchar("status", { length: 10 }).notNull().default("open"),
    /** covered: a package visit · to_bill: no visit left, reception must bill · free_trial: the club's free first visit. */
    billingStatus: varchar("billing_status", { length: 20 }).notNull(),
    checkInAt: timestamp("check_in_at", { withTimezone: true }).notNull().defaultNow(),
    checkOutAt: timestamp("check_out_at", { withTimezone: true }),
    durationMinutes: integer("duration_minutes"),
    /** member (QR + code) or reception. */
    checkInSource: varchar("check_in_source", { length: 20 }).notNull(),
    checkInBy: uuid("check_in_by"),
    checkOutSource: varchar("check_out_source", { length: 20 }),
    checkOutBy: uuid("check_out_by"),
    /** member · reception · auto (closing time / forgotten from an earlier day) · forgotten (closed by reception, length unknown) · cancelled */
    closedReason: varchar("closed_reason", { length: 20 }),
    invoiceId: uuid("invoice_id"),
    /** A closed visit given back to the package by a manager (wrong member, staff mistake). */
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
    reversedBy: uuid("reversed_by"),
    reverseReason: varchar("reverse_reason", { length: 300 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("visit_one_open_per_member_uq").on(t.clinicId, t.memberId).where(sql`${t.status} = 'open'`),
    index("visit_clinic_time_idx").on(t.clinicId, t.checkInAt),
    index("visit_clinic_member_idx").on(t.clinicId, t.memberId, t.checkInAt),
    index("visit_clinic_open_idx").on(t.clinicId).where(sql`${t.status} = 'open'`),
    foreignKey({ columns: [t.clinicId, t.memberId], foreignColumns: [members.clinicId, members.id], name: "visit_member_fk" }),
    check("visit_status_check", sql`${t.status} IN ('open', 'closed')`),
    check("visit_billing_check", sql`${t.billingStatus} IN ('covered', 'to_bill', 'billed', 'free_trial', 'waived')`),
    check("visit_source_check", sql`${t.checkInSource} IN ('member', 'reception')`),
    check("visit_closed_check", sql`(${t.status} = 'open') = (${t.checkOutAt} IS NULL)`),
    check("visit_order_check", sql`${t.checkOutAt} IS NULL OR ${t.checkOutAt} >= ${t.checkInAt}`),
  ],
);

/**
 * Append-only ledger of visit credits. The counters on the subscription are
 * the fast path; this ledger is the history and the audit.
 */
export const visitCredits = appSchema.table(
  "visit_credits",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    subscriptionId: uuid("subscription_id").notNull(),
    memberId: uuid("member_id").notNull(),
    sessionId: uuid("session_id"),
    /** allocate · reserve · consume · release · adjust · carry_over · expire · reverse */
    kind: varchar("kind", { length: 20 }).notNull(),
    visits: integer("visits").notNull(),
    reason: varchar("reason", { length: 300 }),
    recordedBy: uuid("recorded_by"),
    createdAt: createdAt(),
  },
  (t) => [
    index("visit_credits_sub_idx").on(t.clinicId, t.subscriptionId, t.createdAt),
    check("visit_credits_kind_check", sql`${t.kind} IN ('allocate', 'reserve', 'consume', 'release', 'adjust', 'carry_over', 'expire', 'reverse')`),
  ],
);
