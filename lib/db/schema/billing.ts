import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, jsonb, numeric, text, timestamp, unique, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { appSchema, clinicId, createdAt, id, updatedAt } from "./_shared";
import { clinics } from "./platform";
import { members } from "./members";

const money = (name: string) => numeric(name, { precision: 12, scale: 2 });

/**
 * A package a club sells (e.g. "26 visits + 4 free, 30 days").
 * Packages made together in the Admin panel share a template_key, so a
 * template can be priced per club and edited across clubs.
 */
export const membershipPlans = appSchema.table(
  "membership_plans",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    templateKey: uuid("template_key"),
    name: varchar("name", { length: 120 }).notNull(),
    description: text("description"),
    price: money("price").notNull(),
    paidVisits: integer("paid_visits").notNull(),
    freeVisits: integer("free_visits").notNull().default(0),
    validityDays: integer("validity_days").notNull(),
    assessmentsIncluded: integer("assessments_included").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("membership_plans_clinic_id_uq").on(t.clinicId, t.id),
    uniqueIndex("membership_plans_name_uq").on(t.clinicId, sql`lower(${t.name})`),
    index("membership_plans_template_idx").on(t.templateKey),
    check("membership_plans_price_check", sql`${t.price} >= 0`),
    check("membership_plans_visits_check", sql`${t.paidVisits} >= 0 AND ${t.freeVisits} >= 0 AND ${t.paidVisits} + ${t.freeVisits} BETWEEN 1 AND 1000`),
    check("membership_plans_validity_check", sql`${t.validityDays} BETWEEN 1 AND 3660`),
    check("membership_plans_assess_check", sql`${t.assessmentsIncluded} BETWEEN 0 AND 100`),
  ],
);

/** What a member bought: visit counters and validity. */
export const subscriptions = appSchema.table(
  "subscriptions",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    memberId: uuid("member_id").notNull(),
    planId: uuid("plan_id").notNull(),
    invoiceId: uuid("invoice_id"),
    status: varchar("status", { length: 20 }).notNull().default("pending_payment"),
    startsOn: date("starts_on"),
    endsOn: date("ends_on"),
    /** The start date chosen when it was sold; used when it activates (payment may come later). Null: the club's renewal rule decides. */
    requestedStart: date("requested_start"),
    /** A freeze (illness, travel): no visits between these days; ends_on was pushed back by the same length. */
    pausedFrom: date("paused_from"),
    pausedUntil: date("paused_until"),
    visitsAllocated: integer("visits_allocated").notNull().default(0),
    visitsConsumed: integer("visits_consumed").notNull().default(0),
    visitsReserved: integer("visits_reserved").notNull().default(0),
    carriedOver: integer("carried_over").notNull().default(0),
    assessmentsAllocated: integer("assessments_allocated").notNull().default(0),
    assessmentsUsed: integer("assessments_used").notNull().default(0),
    /** The package as sold (name, price, visits, validity): later edits to the package don't change it. */
    planSnapshot: jsonb("plan_snapshot").$type<Record<string, unknown>>().notNull(),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: varchar("cancel_reason", { length: 300 }),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("subscriptions_clinic_id_uq").on(t.clinicId, t.id),
    index("subscriptions_member_idx").on(t.clinicId, t.memberId, t.createdAt),
    index("subscriptions_clinic_status_idx").on(t.clinicId, t.status, t.endsOn),
    foreignKey({ columns: [t.clinicId, t.memberId], foreignColumns: [members.clinicId, members.id], name: "subscriptions_member_fk" }),
    foreignKey({ columns: [t.clinicId, t.planId], foreignColumns: [membershipPlans.clinicId, membershipPlans.id], name: "subscriptions_plan_fk" }),
    check("subscriptions_status_check", sql`${t.status} IN ('pending_payment', 'active', 'expired', 'cancelled')`),
    check("subscriptions_counters_check", sql`${t.visitsConsumed} >= 0 AND ${t.visitsReserved} >= 0 AND ${t.visitsConsumed} + ${t.visitsReserved} <= ${t.visitsAllocated}`),
    check("subscriptions_assess_check", sql`${t.assessmentsUsed} >= 0 AND ${t.assessmentsUsed} <= ${t.assessmentsAllocated}`),
    check("subscriptions_dates_check", sql`${t.endsOn} IS NULL OR ${t.startsOn} IS NULL OR ${t.endsOn} >= ${t.startsOn}`),
    check("subscriptions_pause_check", sql`(${t.pausedFrom} IS NULL) = (${t.pausedUntil} IS NULL) AND (${t.pausedUntil} IS NULL OR ${t.pausedUntil} >= ${t.pausedFrom})`),
  ],
);

/** An invoice. Payment status is derived from amount_paid vs total. */
export const invoices = appSchema.table(
  "invoices",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    number: varchar("number", { length: 40 }).notNull(),
    memberId: uuid("member_id").notNull(),
    subscriptionId: uuid("subscription_id"),
    kind: varchar("kind", { length: 20 }).notNull(),
    description: varchar("description", { length: 300 }).notNull(),
    status: varchar("status", { length: 10 }).notNull().default("issued"),
    subtotal: money("subtotal").notNull(),
    discount: money("discount").notNull().default("0"),
    discountReason: varchar("discount_reason", { length: 300 }),
    taxRate: numeric("tax_rate", { precision: 5, scale: 2 }).notNull().default("0"),
    taxInclusive: boolean("tax_inclusive").notNull().default(true),
    taxAmount: money("tax_amount").notNull().default("0"),
    total: money("total").notNull(),
    amountPaid: money("amount_paid").notNull().default("0"),
    /** Closed without payment (a cancelled package, a refund that is not owed again): no longer a due. */
    writtenOff: money("written_off").notNull().default("0"),
    writeOffReason: varchar("write_off_reason", { length: 300 }),
    dueOn: date("due_on"),
    /** GST details as at issue, so a later settings change does not alter a printed invoice. */
    sellerGstin: varchar("seller_gstin", { length: 15 }),
    sacCode: varchar("sac_code", { length: 10 }),
    issuedBy: uuid("issued_by"),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
    voidedBy: uuid("voided_by"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: varchar("void_reason", { length: 300 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("invoices_clinic_id_uq").on(t.clinicId, t.id),
    uniqueIndex("invoices_clinic_number_uq").on(t.clinicId, t.number),
    index("invoices_clinic_time_idx").on(t.clinicId, t.issuedAt),
    index("invoices_member_idx").on(t.clinicId, t.memberId, t.issuedAt),
    foreignKey({ columns: [t.clinicId, t.memberId], foreignColumns: [members.clinicId, members.id], name: "invoices_member_fk" }),
    check("invoices_kind_check", sql`${t.kind} IN ('package', 'single_visit', 'other')`),
    check("invoices_status_check", sql`${t.status} IN ('issued', 'void')`),
    check("invoices_amounts_check", sql`${t.subtotal} >= 0 AND ${t.discount} >= 0 AND ${t.discount} <= ${t.subtotal} AND ${t.taxAmount} >= 0 AND ${t.total} >= 0`),
    check("invoices_paid_check", sql`${t.amountPaid} >= 0 AND ${t.amountPaid} <= ${t.total}`),
    check("invoices_written_off_check", sql`${t.writtenOff} >= 0 AND ${t.amountPaid} + ${t.writtenOff} <= ${t.total}`),
    check("invoices_void_check", sql`(${t.status} = 'void') = (${t.voidedAt} IS NOT NULL)`),
  ],
);

/** Append-only: money received or refunded against an invoice. */
export const payments = appSchema.table(
  "payments",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    invoiceId: uuid("invoice_id").notNull(),
    memberId: uuid("member_id").notNull(),
    kind: varchar("kind", { length: 10 }).notNull().default("payment"),
    method: varchar("method", { length: 20 }).notNull(),
    amount: money("amount").notNull(),
    reference: varchar("reference", { length: 120 }),
    note: varchar("note", { length: 300 }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    receivedBy: uuid("received_by"),
    createdAt: createdAt(),
  },
  (t) => [
    index("payments_clinic_time_idx").on(t.clinicId, t.receivedAt),
    index("payments_invoice_idx").on(t.clinicId, t.invoiceId),
    foreignKey({ columns: [t.clinicId, t.invoiceId], foreignColumns: [invoices.clinicId, invoices.id], name: "payments_invoice_fk" }),
    check("payments_kind_check", sql`${t.kind} IN ('payment', 'refund')`),
    check("payments_method_check", sql`${t.method} IN ('cash', 'upi', 'card', 'bank_transfer', 'other')`),
    check("payments_amount_check", sql`${t.amount} > 0`),
  ],
);
