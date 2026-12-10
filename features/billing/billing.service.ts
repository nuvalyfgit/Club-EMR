import "server-only";

// Selling packages, invoices and payments. Money moves only through
// payments (append-only); an invoice's amounts never change once issued
// (database guard); a mistake is corrected with a void or a refund.
import { and, asc, desc, eq, gte, lt, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { invoices, members, membershipPlans, payments, subscriptions, visitSessions } from "@/lib/db/schema";
import type { RuleValues } from "@/lib/club-rules/registry";
import { AppError } from "@/lib/errors";
import { notifyLive } from "@/lib/live";
import { fromMinor, toMinor } from "@/lib/money";
import { nextCounter } from "@/features/clubs/club.service";
import { formatDate } from "@/lib/format";
import { activateSubscription, lockSubscription, settleExpired, type PlanSnapshot } from "./subscriptions.service";
import { discountPercent, financialYear, formatInvoiceNumber, invoiceTotals, planPackageStart, shouldActivate, type StartRefusal } from "./billing-rules";

export type Invoice = typeof invoices.$inferSelect;
export type Actor = { type: "staff" | "admin"; id: string };

export async function listPlans(tx: Tx, includeInactive = false) {
  return tx
    .select()
    .from(membershipPlans)
    .where(includeInactive ? undefined : eq(membershipPlans.isActive, true))
    .orderBy(asc(membershipPlans.sortOrder), asc(membershipPlans.name));
}

/** Who may give how much discount: reception's limit, a manager's (with the permission), or any (admin). */
export function assertDiscountAllowed(input: { price: string; discount: string; rules: RuleValues; canDiscountAbove: boolean; isAdmin?: boolean; reason?: string }) {
  if (toMinor(input.discount) <= 0) return;
  if (toMinor(input.discount) > toMinor(input.price)) throw new AppError("The discount cannot be more than the price.");
  if (!input.reason) throw new AppError("Give a reason for the discount.");
  if (input.isAdmin) return;
  const pct = discountPercent(input.price, input.discount);
  const limit = input.canDiscountAbove ? input.rules["billing.discountManager"] : input.rules["billing.discountReception"];
  if (pct > limit) throw new AppError(`Discounts above ${limit}% need ${input.canDiscountAbove ? "an admin" : "a Club Manager"}.`);
}

function assertPaymentDetails(method: string, reference: string | undefined, rules: RuleValues) {
  if (!rules["billing.methods"].includes(method)) throw new AppError("That payment method is not accepted at this club.");
  if (method !== "cash" && rules["billing.referenceRequired"] && !reference?.trim()) throw new AppError("Enter the transaction reference for UPI, card or bank payments.");
}

async function newInvoiceNumber(tx: Tx, club: { id: string; code: string }, rules: RuleValues, today: string) {
  const fy = financialYear(today);
  const n = await nextCounter(tx, club.id, `invoice:${fy}`);
  return formatInvoiceNumber(rules["billing.invoicePrefix"], club.code, fy, n);
}

export type PaymentInput = { amount: string; method: string; reference?: string; note?: string };

/** A date-only string (YYYY-MM-DD) for messages: "12 Dec 2026". */
const day = (d: string) => formatDate(d, "UTC");

function startRefusalMessage(r: StartRefusal): string {
  if (r.reason === "too_far") return `Choose a start date up to ${day(r.latest)}.`;
  if (r.reason === "ended") return `Starting then, this package would have ended on ${day(r.endsOn)}. Choose a later date.`;
  return `This member already has a package from ${day(r.other.startsOn)} to ${day(r.other.endsOn)}. Choose a date after it.`;
}

/**
 * Sells a package: a subscription waiting for payment, its invoice and,
 * optionally, a first payment. The package activates by the club's rule,
 * valid from `startsOn` (reception's choice, today by default).
 */
export async function sellPackage(
  tx: Tx,
  input: {
    club: { id: string; code: string };
    memberId: string;
    planId: string;
    /** YYYY-MM-DD. Omitted: the club's renewal rule decides when it activates. */
    startsOn?: string;
    discount: string;
    discountReason?: string;
    payment?: PaymentInput;
    actor: Actor;
    rules: RuleValues;
    today: string;
    canDiscountAbove: boolean;
  },
) {
  const [member] = await tx.select({ id: members.id, status: members.status }).from(members).where(eq(members.id, input.memberId)).limit(1);
  if (!member) throw new AppError("Member not found.");
  if (member.status === "blocked") throw new AppError("This member is blocked.");
  const [plan] = await tx.select().from(membershipPlans).where(eq(membershipPlans.id, input.planId)).limit(1);
  if (!plan || !plan.isActive) throw new AppError("Choose an active package.");

  if (input.startsOn) {
    await settleExpired(tx, member.id, input.today, input.rules);
    const active = await tx
      .select({ id: subscriptions.id, startsOn: subscriptions.startsOn, endsOn: subscriptions.endsOn })
      .from(subscriptions)
      .where(and(eq(subscriptions.memberId, member.id), eq(subscriptions.status, "active")));
    const check = planPackageStart({ today: input.today, validityDays: plan.validityDays, rule: input.rules["packages.renewalStarts"], requested: input.startsOn, active });
    if (!check.ok) {
      const message = startRefusalMessage(check.refusal);
      throw new AppError(message, { startsOn: message });
    }
  }

  assertDiscountAllowed({ price: plan.price, discount: input.discount, rules: input.rules, canDiscountAbove: input.canDiscountAbove, isAdmin: input.actor.type === "admin", reason: input.discountReason });
  const totals = invoiceTotals({
    price: plan.price,
    discount: input.discount || "0",
    taxEnabled: input.rules["billing.taxEnabled"],
    taxRate: input.rules["billing.taxRate"],
    taxInclusive: input.rules["billing.taxInclusive"],
  });
  const snapshot: PlanSnapshot = {
    name: plan.name,
    price: plan.price,
    paidVisits: plan.paidVisits,
    freeVisits: plan.freeVisits,
    validityDays: plan.validityDays,
    assessmentsIncluded: plan.assessmentsIncluded,
  };

  const [sub] = await tx
    .insert(subscriptions)
    .values({ clinicId: input.club.id, memberId: member.id, planId: plan.id, status: "pending_payment", requestedStart: input.startsOn ?? null, planSnapshot: snapshot, createdBy: input.actor.id })
    .returning();
  const number = await newInvoiceNumber(tx, input.club, input.rules, input.today);
  const [invoice] = await tx
    .insert(invoices)
    .values({
      clinicId: input.club.id,
      number,
      memberId: member.id,
      subscriptionId: sub.id,
      kind: "package",
      description: `${plan.name} package: ${plan.paidVisits}${plan.freeVisits ? ` + ${plan.freeVisits} free` : ""} visit${plan.paidVisits + plan.freeVisits === 1 ? "" : "s"}, ${plan.validityDays} day${plan.validityDays === 1 ? "" : "s"}`,
      subtotal: totals.subtotal,
      discount: totals.discount,
      discountReason: toMinor(totals.discount) > 0 ? input.discountReason ?? null : null,
      taxRate: totals.taxRate,
      taxInclusive: input.rules["billing.taxInclusive"],
      taxAmount: totals.taxAmount,
      total: totals.total,
      issuedBy: input.actor.id,
    })
    .returning();
  await tx.update(subscriptions).set({ invoiceId: invoice.id }).where(eq(subscriptions.id, sub.id));

  let activated = false;
  if (input.payment && toMinor(input.payment.amount) > 0) {
    const result = await recordPayment(tx, { invoiceId: invoice.id, payment: input.payment, actor: input.actor, rules: input.rules, today: input.today });
    activated = result.activated;
  } else if (toMinor(totals.total) === 0) {
    await activateSubscription(tx, sub.id, input.rules, input.today, input.actor.id);
    activated = true;
  }
  await notifyLive(tx, { c: input.club.id, k: "billing", m: member.id });
  return { invoiceId: invoice.id, number, subscriptionId: sub.id, total: totals.total, activated };
}

export async function lockInvoice(tx: Tx, id: string): Promise<Invoice> {
  const [row] = await tx.select().from(invoices).where(eq(invoices.id, id)).for("update").limit(1);
  if (!row) throw new AppError("Invoice not found.");
  return row;
}

/** Records money received; activates the invoice's package when the rule is met. */
export async function recordPayment(tx: Tx, input: { invoiceId: string; payment: PaymentInput; actor: Actor; rules: RuleValues; today: string }) {
  const invoice = await lockInvoice(tx, input.invoiceId);
  if (invoice.status === "void") throw new AppError("This invoice is void.");
  assertPaymentDetails(input.payment.method, input.payment.reference, input.rules);
  const amount = toMinor(input.payment.amount);
  if (amount <= 0) throw new AppError("Enter an amount above zero.");
  const due = toMinor(invoice.total) - toMinor(invoice.amountPaid);
  if (due <= 0) throw new AppError("This invoice is already paid.");
  if (amount > due) throw new AppError(`Only ₹${fromMinor(due)} is due on this invoice.`);

  await tx.insert(payments).values({
    clinicId: invoice.clinicId,
    invoiceId: invoice.id,
    memberId: invoice.memberId,
    kind: "payment",
    method: input.payment.method,
    amount: fromMinor(amount),
    reference: input.payment.reference?.trim() || null,
    note: input.payment.note?.trim() || null,
    receivedBy: input.actor.id,
  });
  const amountPaid = fromMinor(toMinor(invoice.amountPaid) + amount);
  await tx.update(invoices).set({ amountPaid, updatedAt: new Date() }).where(eq(invoices.id, invoice.id));

  let activated = false;
  if (invoice.subscriptionId && shouldActivate({ total: invoice.total, amountPaid, rule: input.rules["billing.activation"], percent: input.rules["billing.activationPercent"] })) {
    const sub = await lockSubscription(tx, invoice.subscriptionId);
    if (sub.status === "pending_payment") {
      await activateSubscription(tx, sub.id, input.rules, input.today, input.actor.id);
      activated = true;
    }
  }
  if (invoice.kind === "single_visit") {
    await tx.update(visitSessions).set({ billingStatus: "billed", updatedAt: new Date() }).where(and(eq(visitSessions.invoiceId, invoice.id), eq(visitSessions.billingStatus, "to_bill")));
  }
  await notifyLive(tx, { c: invoice.clinicId, k: "billing", m: invoice.memberId });
  return { amountPaid, activated };
}

/** Bills a visit that no package covered, at the club's single-visit price. */
export async function billVisit(tx: Tx, input: { club: { id: string; code: string }; visitId: string; payment?: PaymentInput; actor: Actor; rules: RuleValues; today: string }) {
  const [visit] = await tx.select().from(visitSessions).where(eq(visitSessions.id, input.visitId)).for("update").limit(1);
  if (!visit) throw new AppError("Visit not found.");
  if (visit.billingStatus !== "to_bill") throw new AppError("This visit does not need billing.");
  if (visit.invoiceId) throw new AppError("This visit already has an invoice.");
  const totals = invoiceTotals({
    price: input.rules["billing.singleVisitPrice"].toFixed(2),
    discount: "0",
    taxEnabled: input.rules["billing.taxEnabled"],
    taxRate: input.rules["billing.taxRate"],
    taxInclusive: input.rules["billing.taxInclusive"],
  });
  const number = await newInvoiceNumber(tx, input.club, input.rules, input.today);
  const [invoice] = await tx
    .insert(invoices)
    .values({
      clinicId: input.club.id,
      number,
      memberId: visit.memberId,
      kind: "single_visit",
      description: "Single visit",
      subtotal: totals.subtotal,
      discount: "0",
      taxRate: totals.taxRate,
      taxInclusive: input.rules["billing.taxInclusive"],
      taxAmount: totals.taxAmount,
      total: totals.total,
      issuedBy: input.actor.id,
    })
    .returning();
  await tx.update(visitSessions).set({ invoiceId: invoice.id, updatedAt: new Date() }).where(eq(visitSessions.id, visit.id));
  if (input.payment && toMinor(input.payment.amount) > 0) {
    await recordPayment(tx, { invoiceId: invoice.id, payment: input.payment, actor: input.actor, rules: input.rules, today: input.today });
  }
  await notifyLive(tx, { c: input.club.id, k: "billing", m: visit.memberId });
  return { invoiceId: invoice.id, number, total: totals.total };
}

/** Waives a visit's charge (manager), with a reason. */
export async function waiveVisit(tx: Tx, visitId: string) {
  const [visit] = await tx.select().from(visitSessions).where(eq(visitSessions.id, visitId)).for("update").limit(1);
  if (!visit) throw new AppError("Visit not found.");
  if (visit.billingStatus !== "to_bill" || visit.invoiceId) throw new AppError("Only an unbilled visit can be waived.");
  await tx.update(visitSessions).set({ billingStatus: "waived", updatedAt: new Date() }).where(eq(visitSessions.id, visit.id));
  await notifyLive(tx, { c: visit.clinicId, k: "billing", m: visit.memberId });
  return visit;
}

/** Voids an invoice that has no money on it; its package is cancelled if no visit was used. */
export async function voidInvoice(tx: Tx, input: { invoiceId: string; reason: string; actor: Actor }) {
  const invoice = await lockInvoice(tx, input.invoiceId);
  if (invoice.status === "void") throw new AppError("This invoice is already void.");
  if (toMinor(invoice.amountPaid) > 0) throw new AppError("Refund the payments on this invoice before voiding it.");
  if (invoice.subscriptionId) {
    const sub = await lockSubscription(tx, invoice.subscriptionId);
    if (sub.visitsConsumed > 0 || sub.visitsReserved > 0) throw new AppError("Visits have already been used on this package, so its invoice cannot be voided.");
    await tx.update(subscriptions).set({ status: "cancelled", cancelledAt: new Date(), cancelReason: input.reason, updatedAt: new Date() }).where(eq(subscriptions.id, sub.id));
  }
  if (invoice.kind === "single_visit") {
    await tx.update(visitSessions).set({ invoiceId: null, billingStatus: "to_bill", updatedAt: new Date() }).where(eq(visitSessions.invoiceId, invoice.id));
  }
  await tx.update(invoices).set({ status: "void", voidedAt: new Date(), voidedBy: input.actor.id, voidReason: input.reason, updatedAt: new Date() }).where(eq(invoices.id, invoice.id));
  await notifyLive(tx, { c: invoice.clinicId, k: "billing", m: invoice.memberId });
  return invoice;
}

/** Money given back: an append-only refund row; the invoice's paid amount goes down. */
export async function refundPayment(tx: Tx, input: { invoiceId: string; amount: string; method: string; reason: string; actor: Actor }) {
  const invoice = await lockInvoice(tx, input.invoiceId);
  const amount = toMinor(input.amount);
  if (amount <= 0) throw new AppError("Enter an amount above zero.");
  if (amount > toMinor(invoice.amountPaid)) throw new AppError("You cannot refund more than was paid.");
  await tx.insert(payments).values({
    clinicId: invoice.clinicId,
    invoiceId: invoice.id,
    memberId: invoice.memberId,
    kind: "refund",
    method: input.method,
    amount: fromMinor(amount),
    note: input.reason,
    receivedBy: input.actor.id,
  });
  await tx.update(invoices).set({ amountPaid: fromMinor(toMinor(invoice.amountPaid) - amount), updatedAt: new Date() }).where(eq(invoices.id, invoice.id));
  await notifyLive(tx, { c: invoice.clinicId, k: "billing", m: invoice.memberId });
  return invoice;
}

export async function getInvoice(tx: Tx, id: string) {
  const [row] = await tx
    .select({ invoice: invoices, memberName: members.fullName, memberCode: members.memberCode, memberMobile: members.mobile })
    .from(invoices)
    .innerJoin(members, eq(members.id, invoices.memberId))
    .where(eq(invoices.id, id))
    .limit(1);
  if (!row) return null;
  const paid = await tx.select().from(payments).where(eq(payments.invoiceId, id)).orderBy(asc(payments.receivedAt));
  return { ...row, payments: paid };
}

export async function listInvoices(tx: Tx, input: { from: Date; to: Date; status?: "due" | "all"; limit?: number }) {
  return tx
    .select({
      id: invoices.id,
      number: invoices.number,
      kind: invoices.kind,
      description: invoices.description,
      status: invoices.status,
      total: invoices.total,
      amountPaid: invoices.amountPaid,
      issuedAt: invoices.issuedAt,
      memberId: invoices.memberId,
      memberName: members.fullName,
      memberCode: members.memberCode,
    })
    .from(invoices)
    .innerJoin(members, eq(members.id, invoices.memberId))
    .where(
      and(
        input.status === "due" ? and(eq(invoices.status, "issued"), sql`${invoices.amountPaid} < ${invoices.total}`) : and(gte(invoices.issuedAt, input.from), lt(invoices.issuedAt, input.to)),
      ),
    )
    .orderBy(desc(invoices.issuedAt))
    .limit(input.limit ?? 200);
}

/** Money in (payments minus refunds) per method, for a time range. */
export async function collections(tx: Tx, range: { from: Date; to: Date }) {
  const rows = await tx
    .select({
      method: payments.method,
      net: sql<string>`coalesce(sum(case when ${payments.kind} = 'refund' then -${payments.amount} else ${payments.amount} end), 0)::numeric(12,2)::text`,
      count: sql<number>`count(*) filter (where ${payments.kind} = 'payment')::int`,
    })
    .from(payments)
    .where(and(gte(payments.receivedAt, range.from), lt(payments.receivedAt, range.to)))
    .groupBy(payments.method);
  const total = fromMinor(rows.reduce((n, r) => n + toMinor(r.net), 0));
  return { byMethod: rows, total };
}

export async function recentPayments(tx: Tx, range: { from: Date; to: Date }, limit = 100) {
  return tx
    .select({
      id: payments.id,
      kind: payments.kind,
      method: payments.method,
      amount: payments.amount,
      reference: payments.reference,
      receivedAt: payments.receivedAt,
      invoiceId: payments.invoiceId,
      invoiceNumber: invoices.number,
      memberName: members.fullName,
      memberCode: members.memberCode,
    })
    .from(payments)
    .innerJoin(invoices, eq(invoices.id, payments.invoiceId))
    .innerJoin(members, eq(members.id, payments.memberId))
    .where(and(gte(payments.receivedAt, range.from), lt(payments.receivedAt, range.to)))
    .orderBy(desc(payments.receivedAt))
    .limit(limit);
}

export async function unbilledVisits(tx: Tx) {
  return tx
    .select({ id: visitSessions.id, memberId: visitSessions.memberId, memberName: members.fullName, memberCode: members.memberCode, checkInAt: visitSessions.checkInAt, status: visitSessions.status })
    .from(visitSessions)
    .innerJoin(members, eq(members.id, visitSessions.memberId))
    .where(and(eq(visitSessions.billingStatus, "to_bill"), sql`${visitSessions.invoiceId} is null`))
    .orderBy(desc(visitSessions.checkInAt))
    .limit(100);
}
