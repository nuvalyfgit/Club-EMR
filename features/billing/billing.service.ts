import "server-only";

// Selling packages, invoices and payments. Money moves only through
// payments (append-only); an invoice's amounts never change once issued
// (database guard); a mistake is corrected with a void or a refund.
import { and, asc, desc, eq, gte, ilike, inArray, lt, or, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { invoices, members, membershipPlans, payments, subscriptions, users, visitSessions } from "@/lib/db/schema";
import type { RuleValues } from "@/lib/club-rules/registry";
import { AppError } from "@/lib/errors";
import { notifyLive } from "@/lib/live";
import { fromMinor, toMinor } from "@/lib/money";
import { getClub, nextCounter } from "@/features/clubs/club.service";
import { coverTodaysUnbilledVisits } from "@/features/attendance/attendance.service";
import { formatDate } from "@/lib/format";
import { addDaysToDateString } from "@/lib/time";
import { activateSubscription, cancelSubscription, lockSubscription, settleExpired, type PlanSnapshot } from "./subscriptions.service";
import { balanceDue, discountPercent, financialYear, formatInvoiceNumber, invoiceTotals, planPackageStart, proRataRefund, type StartRefusal } from "./billing-rules";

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

/** GST details frozen on an invoice when it is issued. */
function gstSnapshot(rules: RuleValues) {
  return rules["billing.taxEnabled"] ? { sellerGstin: rules["billing.gstin"] || null, sacCode: rules["billing.sacCode"] || null } : { sellerGstin: null, sacCode: null };
}

/** What is still owed on an invoice, in minor units. */
const owedMinor = (i: { total: string; amountPaid: string; writtenOff: string }) => toMinor(i.total) - toMinor(i.amountPaid) - toMinor(i.writtenOff);

/** A date-only string (YYYY-MM-DD) for messages: "12 Dec 2026". */
const day = (d: string) => formatDate(d, "UTC");

/** How far ahead a balance may be set to fall due. */
const MAX_DUE_DAYS_AHEAD = 365;

function assertDueDate(dueOn: string, today: string) {
  if (dueOn < today) throw new AppError("The due date cannot be in the past.", { dueOn: "Today or later" });
  const latest = addDaysToDateString(today, MAX_DUE_DAYS_AHEAD);
  if (dueOn > latest) throw new AppError(`Choose a due date up to ${day(latest)}.`, { dueOn: `Up to ${day(latest)}` });
}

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
    /** The club's time zone finds today's visit to cover; read from the club when not given. */
    club: { id: string; code: string; timezone?: string };
    memberId: string;
    planId: string;
    /** YYYY-MM-DD. Omitted: the club's renewal rule decides when it starts. */
    startsOn?: string;
    /** YYYY-MM-DD: when the balance should be paid, if not paid in full now. */
    dueOn?: string;
    discount: string;
    discountReason?: string;
    /** The discount is credit from a cancelled package (a change of package): not limited by the discount rules. */
    discountIsCredit?: boolean;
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

  assertDiscountAllowed({ price: plan.price, discount: input.discount, rules: input.rules, canDiscountAbove: input.canDiscountAbove, isAdmin: input.actor.type === "admin" || !!input.discountIsCredit, reason: input.discountReason });
  if (input.dueOn) assertDueDate(input.dueOn, input.today);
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
      // Only meaningful while something is owed.
      dueOn: input.dueOn && toMinor(input.payment?.amount ?? "0") < toMinor(totals.total) ? input.dueOn : null,
      ...gstSnapshot(input.rules),
      issuedBy: input.actor.id,
    })
    .returning();
  await tx.update(subscriptions).set({ invoiceId: invoice.id }).where(eq(subscriptions.id, sub.id));

  // The package starts when it is sold, whatever is paid: payment is tracked
  // on the invoice (paid, part paid, unpaid) and the rest stays as a due.
  await activateSubscription(tx, sub.id, input.rules, input.today, input.actor.id);
  let amountPaid = "0.00";
  if (input.payment && toMinor(input.payment.amount) > 0) {
    amountPaid = (await recordPayment(tx, { invoiceId: invoice.id, payment: input.payment, actor: input.actor, rules: input.rules, today: input.today })).amountPaid;
  }
  // Today's visit waiting to be billed is covered by the package instead (never billed twice).
  const timeZone = input.club.timezone ?? (await getClub(tx, input.club.id)).timezone;
  const coveredVisits = await coverTodaysUnbilledVisits(tx, { memberId: member.id, today: input.today, timeZone, actor: input.actor.id });
  await notifyLive(tx, { c: input.club.id, k: "billing", m: member.id });
  return { invoiceId: invoice.id, number, subscriptionId: sub.id, total: totals.total, balance: fromMinor(Math.max(0, toMinor(totals.total) - toMinor(amountPaid))), activated: true, coveredVisits };
}

export async function lockInvoice(tx: Tx, id: string): Promise<Invoice> {
  const [row] = await tx.select().from(invoices).where(eq(invoices.id, id)).for("update").limit(1);
  if (!row) throw new AppError("Invoice not found.");
  return row;
}

/** Records money received against an invoice. A package already started at its sale; payment never changes it (except one left waiting from before). */
export async function recordPayment(tx: Tx, input: { invoiceId: string; payment: PaymentInput; actor: Actor; rules: RuleValues; today: string }) {
  const invoice = await lockInvoice(tx, input.invoiceId);
  if (invoice.status === "void") throw new AppError("This invoice is void.");
  assertPaymentDetails(input.payment.method, input.payment.reference, input.rules);
  const amount = toMinor(input.payment.amount);
  if (amount <= 0) throw new AppError("Enter an amount above zero.");
  const due = owedMinor(invoice);
  if (due <= 0) throw new AppError("Nothing is due on this invoice.");
  if (amount > due) throw new AppError(`Only ${fromMinor(due)} is due on this invoice.`);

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
  if (invoice.subscriptionId) {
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
export async function billVisit(
  tx: Tx,
  input: {
    club: { id: string; code: string };
    visitId: string;
    payment?: PaymentInput;
    discount?: string;
    discountReason?: string;
    canDiscountAbove?: boolean;
    dueOn?: string;
    actor: Actor;
    rules: RuleValues;
    today: string;
  },
) {
  const [visit] = await tx.select().from(visitSessions).where(eq(visitSessions.id, input.visitId)).for("update").limit(1);
  if (!visit) throw new AppError("Visit not found.");
  if (visit.billingStatus !== "to_bill") throw new AppError("This visit does not need billing.");
  if (visit.invoiceId) throw new AppError("This visit already has an invoice.");
  const price = input.rules["billing.singleVisitPrice"].toFixed(2);
  const discount = input.discount || "0";
  assertDiscountAllowed({ price, discount, rules: input.rules, canDiscountAbove: !!input.canDiscountAbove, isAdmin: input.actor.type === "admin", reason: input.discountReason });
  if (input.dueOn) assertDueDate(input.dueOn, input.today);
  const totals = invoiceTotals({
    price,
    discount,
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
      discount: totals.discount,
      discountReason: toMinor(totals.discount) > 0 ? input.discountReason ?? null : null,
      taxRate: totals.taxRate,
      taxInclusive: input.rules["billing.taxInclusive"],
      taxAmount: totals.taxAmount,
      total: totals.total,
      dueOn: input.dueOn && toMinor(input.payment?.amount ?? "0") < toMinor(totals.total) ? input.dueOn : null,
      ...gstSnapshot(input.rules),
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

/**
 * Money given back: an append-only refund row; the invoice's paid amount goes
 * down. With `writeOff` (the usual case) the refunded amount is also written
 * off, so it does not come back as a due; without it (a payment recorded by
 * mistake) the amount is owed again.
 */
export async function refundPayment(tx: Tx, input: { invoiceId: string; amount: string; method: string; reason: string; actor: Actor; writeOff: boolean }) {
  const invoice = await lockInvoice(tx, input.invoiceId);
  if (invoice.status === "void") throw new AppError("This invoice is void.");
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
  await tx
    .update(invoices)
    .set({
      amountPaid: fromMinor(toMinor(invoice.amountPaid) - amount),
      ...(input.writeOff ? { writtenOff: fromMinor(toMinor(invoice.writtenOff) + amount), writeOffReason: input.reason } : {}),
      updatedAt: new Date(),
    })
    .where(eq(invoices.id, invoice.id));
  await notifyLive(tx, { c: invoice.clinicId, k: "billing", m: invoice.memberId });
  return invoice;
}

/** Closes what is still owed on an invoice without payment (it stops being a due). */
export async function writeOffBalance(tx: Tx, input: { invoiceId: string; reason: string }) {
  const invoice = await lockInvoice(tx, input.invoiceId);
  if (invoice.status === "void") throw new AppError("This invoice is void.");
  const owed = owedMinor(invoice);
  if (owed <= 0) return { invoice, amount: "0.00" };
  await tx
    .update(invoices)
    .set({ writtenOff: fromMinor(toMinor(invoice.writtenOff) + owed), writeOffReason: input.reason, updatedAt: new Date() })
    .where(eq(invoices.id, invoice.id));
  await notifyLive(tx, { c: invoice.clinicId, k: "billing", m: invoice.memberId });
  return { invoice, amount: fromMinor(owed) };
}

/**
 * Reverses a payment recorded by mistake (wrong amount or method): a refund
 * row with the reason, and the amount is owed again until it is recorded
 * correctly. Staff may reverse their own payments of the same day; with
 * `anyone`, any payment (a Club Manager).
 */
export async function reversePayment(tx: Tx, input: { paymentId: string; reason: string; actor: Actor; dayStart: Date; anyone: boolean }) {
  const [payment] = await tx.select().from(payments).where(eq(payments.id, input.paymentId)).limit(1);
  if (!payment || payment.kind !== "payment") throw new AppError("Payment not found.");
  if (!input.anyone && payment.receivedBy !== input.actor.id) throw new AppError("You can only reverse a payment you recorded. Ask a Club Manager.");
  if (!input.anyone && payment.receivedAt < input.dayStart) throw new AppError("Only today's payments can be reversed here. Ask a Club Manager.");
  const marker = `payment ${payment.id}`;
  const [already] = await tx
    .select({ id: payments.id })
    .from(payments)
    .where(and(eq(payments.invoiceId, payment.invoiceId), eq(payments.kind, "refund"), ilike(payments.note, `%${marker}%`)))
    .limit(1);
  if (already) throw new AppError("This payment was already reversed.");
  const invoice = await refundPayment(tx, { invoiceId: payment.invoiceId, amount: payment.amount, method: payment.method, reason: `Reversed: ${input.reason} (${marker})`, actor: input.actor, writeOff: false });
  return { invoice, payment };
}

/**
 * One payment against all of a member's dues: the oldest invoice (by due date,
 * then issue date) is paid first. Each invoice gets its own payment row.
 */
export async function collectDues(tx: Tx, input: { memberId: string; payment: PaymentInput; actor: Actor; rules: RuleValues; today: string }) {
  const open = await tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.memberId, input.memberId), eq(invoices.status, "issued"), sql`${invoices.amountPaid} + ${invoices.writtenOff} < ${invoices.total}`))
    .orderBy(sql`${invoices.dueOn} asc nulls last`, asc(invoices.issuedAt))
    .for("update");
  const owed = open.reduce((n, i) => n + owedMinor(i), 0);
  let left = toMinor(input.payment.amount);
  if (left <= 0) throw new AppError("Enter an amount above zero.", { amount: "Must be above zero" });
  if (owed === 0) throw new AppError("This member owes nothing.");
  if (left > owed) throw new AppError(`This member owes ${fromMinor(owed)} in all.`, { amount: `At most ${fromMinor(owed)}` });
  const paid: { invoiceId: string; number: string; amount: string }[] = [];
  for (const invoice of open) {
    if (left <= 0) break;
    const part = Math.min(left, owedMinor(invoice));
    await recordPayment(tx, { invoiceId: invoice.id, payment: { ...input.payment, amount: fromMinor(part) }, actor: input.actor, rules: input.rules, today: input.today });
    paid.push({ invoiceId: invoice.id, number: invoice.number, amount: fromMinor(part) });
    left -= part;
  }
  return { paid, remaining: fromMinor(owed - toMinor(input.payment.amount)) };
}

/**
 * Cancels a package (the member is leaving, or it was sold by mistake): its
 * remaining visits are removed, an optional refund is paid back, and whatever
 * was still owed on its invoice is written off so it does not become a due.
 */
export async function cancelPackage(tx: Tx, input: { subscriptionId: string; reason: string; refund?: { amount: string; method: string }; actor: Actor }) {
  const sub = await lockSubscription(tx, input.subscriptionId);
  const invoice = sub.invoiceId ? await lockInvoice(tx, sub.invoiceId) : null;
  const refundMinor = input.refund ? toMinor(input.refund.amount) : 0;
  if (refundMinor > 0) {
    if (!invoice || invoice.status !== "issued") throw new AppError("This package has no invoice to refund.");
    if (refundMinor > toMinor(invoice.amountPaid)) throw new AppError(`At most ${invoice.amountPaid} was paid for this package.`, { refundAmount: `At most ${invoice.amountPaid}` });
  }
  const { remaining } = await cancelSubscription(tx, { subscriptionId: sub.id, reason: input.reason, actor: input.actor.id });
  let refunded = "0.00";
  let writtenOff = "0.00";
  if (invoice && invoice.status === "issued") {
    if (input.refund && refundMinor > 0) {
      await refundPayment(tx, { invoiceId: invoice.id, amount: input.refund.amount, method: input.refund.method, reason: `Package cancelled: ${input.reason}`, actor: input.actor, writeOff: true });
      refunded = fromMinor(refundMinor);
    }
    writtenOff = (await writeOffBalance(tx, { invoiceId: invoice.id, reason: `Package cancelled: ${input.reason}` })).amount;
  }
  await notifyLive(tx, { c: sub.clinicId, k: "billing", m: sub.memberId });
  return { sub, invoice, remainingVisits: remaining, refunded, writtenOff };
}

/** What cancelling a package means for money: paid so far, the suggested refund, and what is still owed. */
export async function cancellationQuote(tx: Tx, subscriptionId: string) {
  const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.id, subscriptionId)).limit(1);
  if (!sub) throw new AppError("Package not found.");
  const [invoice] = sub.invoiceId ? await tx.select().from(invoices).where(eq(invoices.id, sub.invoiceId)).limit(1) : [];
  const snapshot = sub.planSnapshot as PlanSnapshot;
  const paid = invoice && invoice.status === "issued" ? invoice.amountPaid : "0.00";
  return {
    paid,
    suggested: proRataRefund({ paid, paidVisits: snapshot.paidVisits, consumed: sub.visitsConsumed }),
    owed: invoice && invoice.status === "issued" ? balanceDue(invoice) : "0.00",
  };
}

/**
 * Moves a member to another package today: the current one is cancelled, the
 * paid value of its unused visits becomes credit on the new one (not limited
 * by the discount rules), and anything still owed on the old one is written off.
 */
export async function changePackage(
  tx: Tx,
  input: { club: { id: string; code: string }; subscriptionId: string; planId: string; payment?: PaymentInput; dueOn?: string; actor: Actor; rules: RuleValues; today: string; reason: string },
) {
  const quote = await cancellationQuote(tx, input.subscriptionId);
  const [plan] = await tx.select().from(membershipPlans).where(eq(membershipPlans.id, input.planId)).limit(1);
  if (!plan || !plan.isActive) throw new AppError("Choose an active package.");
  const cancelled = await cancelPackage(tx, { subscriptionId: input.subscriptionId, reason: `Changed to ${plan.name}: ${input.reason}`, actor: input.actor });
  const credit = Math.min(toMinor(quote.suggested), toMinor(plan.price));
  const sold = await sellPackage(tx, {
    club: input.club,
    memberId: cancelled.sub.memberId,
    planId: plan.id,
    startsOn: input.today,
    dueOn: input.dueOn,
    discount: fromMinor(credit),
    discountReason: credit > 0 ? `Credit from ${cancelled.invoice?.number ?? "the previous package"} (package changed)` : undefined,
    discountIsCredit: true,
    payment: input.payment,
    actor: input.actor,
    rules: input.rules,
    today: input.today,
    canDiscountAbove: false,
  });
  return { ...sold, credit: fromMinor(credit), excessCredit: fromMinor(Math.max(0, toMinor(quote.suggested) - credit)), oldInvoiceNumber: cancelled.invoice?.number ?? null };
}

export async function getInvoice(tx: Tx, id: string) {
  const [row] = await tx
    .select({ invoice: invoices, memberName: members.fullName, memberCode: members.memberCode, memberMobile: members.mobile, memberEmail: members.email })
    .from(invoices)
    .innerJoin(members, eq(members.id, invoices.memberId))
    .where(eq(invoices.id, id))
    .limit(1);
  if (!row) return null;
  const paid = await tx
    .select({ payment: payments, staffFirst: users.firstName, staffLast: users.lastName })
    .from(payments)
    .leftJoin(users, eq(users.id, payments.receivedBy))
    .where(eq(payments.invoiceId, id))
    .orderBy(asc(payments.receivedAt));
  const [pkg] = row.invoice.subscriptionId
    ? await tx
        .select({ id: subscriptions.id, status: subscriptions.status, startsOn: subscriptions.startsOn, endsOn: subscriptions.endsOn, requestedStart: subscriptions.requestedStart, planSnapshot: subscriptions.planSnapshot })
        .from(subscriptions)
        .where(eq(subscriptions.id, row.invoice.subscriptionId))
        .limit(1)
    : [];
  return {
    ...row,
    payments: paid.map((p) => ({ ...p.payment, receivedByName: p.staffFirst ? `${p.staffFirst} ${p.staffLast ?? ""}`.trim() : null })),
    package: pkg ? { id: pkg.id, status: pkg.status, startsOn: pkg.startsOn, endsOn: pkg.endsOn, requestedStart: pkg.requestedStart, snapshot: pkg.planSnapshot as PlanSnapshot } : null,
  };
}

export type InvoiceListInput = { from: Date; to: Date; status?: "due" | "all"; limit?: number; offset?: number; search?: string; memberId?: string };

function invoiceWhere(input: InvoiceListInput) {
  const due = input.status === "due";
  const q = input.search?.trim();
  const digits = q?.replace(/\D/g, "") ?? "";
  return and(
    due
      ? and(eq(invoices.status, "issued"), sql`${invoices.amountPaid} + ${invoices.writtenOff} < ${invoices.total}`)
      : and(gte(invoices.issuedAt, input.from), lt(invoices.issuedAt, input.to)),
    input.memberId ? eq(invoices.memberId, input.memberId) : undefined,
    q
      ? or(
          ilike(invoices.number, `%${q}%`),
          ilike(members.fullName, `%${q}%`),
          ilike(members.memberCode, `%${q}%`),
          digits.length >= 4 ? ilike(members.mobile, `%${digits}%`) : undefined,
        )
      : undefined,
  );
}

/** How many invoices a list would show without its limit (for "Showing 200 of 340"). */
export async function countInvoices(tx: Tx, input: InvoiceListInput) {
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(invoices).innerJoin(members, eq(members.id, invoices.memberId)).where(invoiceWhere(input));
  return Number(row?.n ?? 0);
}

export async function listInvoices(tx: Tx, input: InvoiceListInput) {
  const due = input.status === "due";
  return tx
    .select({
      id: invoices.id,
      number: invoices.number,
      kind: invoices.kind,
      description: invoices.description,
      status: invoices.status,
      subtotal: invoices.subtotal,
      discount: invoices.discount,
      taxAmount: invoices.taxAmount,
      total: invoices.total,
      amountPaid: invoices.amountPaid,
      writtenOff: invoices.writtenOff,
      dueOn: invoices.dueOn,
      issuedAt: invoices.issuedAt,
      memberId: invoices.memberId,
      memberName: members.fullName,
      memberCode: members.memberCode,
      memberMobile: members.mobile,
    })
    .from(invoices)
    .innerJoin(members, eq(members.id, invoices.memberId))
    .where(invoiceWhere(input))
    // Dues: the ones with the earliest due date first, then the oldest.
    .orderBy(...(due ? [sql`${invoices.dueOn} asc nulls last`, asc(invoices.issuedAt)] : [desc(invoices.issuedAt)]))
    .limit(input.limit ?? 200)
    .offset(input.offset ?? 0);
}

const owedSql = sql`${invoices.total} - ${invoices.amountPaid} - ${invoices.writtenOff}`;

/** Everything still owed in the club: the total, how much is past its due date, its age, and how many members owe. */
export async function duesSummary(tx: Tx, today: string) {
  const [row] = await tx
    .select({
      total: sql<string>`coalesce(sum(${owedSql}), 0)::numeric(12,2)::text`,
      overdue: sql<string>`coalesce(sum(${owedSql}) filter (where ${invoices.dueOn} < ${today}::date), 0)::numeric(12,2)::text`,
      d0to30: sql<string>`coalesce(sum(${owedSql}) filter (where ${invoices.issuedAt} >= now() - interval '30 days'), 0)::numeric(12,2)::text`,
      d31to60: sql<string>`coalesce(sum(${owedSql}) filter (where ${invoices.issuedAt} < now() - interval '30 days' and ${invoices.issuedAt} >= now() - interval '60 days'), 0)::numeric(12,2)::text`,
      d61plus: sql<string>`coalesce(sum(${owedSql}) filter (where ${invoices.issuedAt} < now() - interval '60 days'), 0)::numeric(12,2)::text`,
      invoices: sql<number>`count(*)::int`,
      members: sql<number>`count(distinct ${invoices.memberId})::int`,
    })
    .from(invoices)
    .where(and(eq(invoices.status, "issued"), sql`${invoices.amountPaid} + ${invoices.writtenOff} < ${invoices.total}`));
  return {
    total: row.total,
    overdue: row.overdue,
    ages: { d0to30: row.d0to30, d31to60: row.d31to60, d61plus: row.d61plus },
    invoices: Number(row.invoices),
    members: Number(row.members),
  };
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
  rows.sort((a, b) => toMinor(b.net) - toMinor(a.net) || a.method.localeCompare(b.method));
  const total = fromMinor(rows.reduce((n, r) => n + toMinor(r.net), 0));
  return { byMethod: rows, total };
}

/**
 * Day close: money in per staff member and method for a range (payments less
 * refunds), so each receptionist's cash can be checked against the drawer.
 */
export async function dayClose(tx: Tx, range: { from: Date; to: Date }) {
  const rows = await tx
    .select({
      staffId: payments.receivedBy,
      staffFirst: users.firstName,
      staffLast: users.lastName,
      method: payments.method,
      received: sql<string>`coalesce(sum(${payments.amount}) filter (where ${payments.kind} = 'payment'), 0)::numeric(12,2)::text`,
      refunded: sql<string>`coalesce(sum(${payments.amount}) filter (where ${payments.kind} = 'refund'), 0)::numeric(12,2)::text`,
      count: sql<number>`(count(*) filter (where ${payments.kind} = 'payment'))::int`,
    })
    .from(payments)
    .leftJoin(users, eq(users.id, payments.receivedBy))
    .where(and(gte(payments.receivedAt, range.from), lt(payments.receivedAt, range.to)))
    .groupBy(payments.receivedBy, users.firstName, users.lastName, payments.method);
  type Line = { method: string; received: string; refunded: string; net: string; count: number };
  const byStaff = new Map<string, { staffId: string | null; name: string; methods: Line[]; netMinor: number }>();
  for (const r of rows) {
    const key = r.staffId ?? "none";
    const entry = byStaff.get(key) ?? { staffId: r.staffId, name: r.staffFirst ? `${r.staffFirst} ${r.staffLast ?? ""}`.trim() : "Admin panel", methods: [], netMinor: 0 };
    const net = toMinor(r.received) - toMinor(r.refunded);
    entry.methods.push({ method: r.method, received: r.received, refunded: r.refunded, net: fromMinor(net), count: Number(r.count) });
    entry.netMinor += net;
    byStaff.set(key, entry);
  }
  return [...byStaff.values()]
    .map((s) => ({ staffId: s.staffId, name: s.name, methods: s.methods.sort((a, b) => a.method.localeCompare(b.method)), net: fromMinor(s.netMinor) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type PaymentListInput = { from: Date; to: Date; staffId?: string; method?: string; limit?: number; offset?: number };

function paymentWhere(input: PaymentListInput) {
  return and(
    gte(payments.receivedAt, input.from),
    lt(payments.receivedAt, input.to),
    input.staffId ? eq(payments.receivedBy, input.staffId) : undefined,
    input.method ? eq(payments.method, input.method) : undefined,
  );
}

export async function countPayments(tx: Tx, input: PaymentListInput) {
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(payments).where(paymentWhere(input));
  return Number(row?.n ?? 0);
}

export async function recentPayments(tx: Tx, input: PaymentListInput) {
  const rows = await tx
    .select({
      id: payments.id,
      kind: payments.kind,
      method: payments.method,
      amount: payments.amount,
      reference: payments.reference,
      note: payments.note,
      receivedAt: payments.receivedAt,
      receivedBy: payments.receivedBy,
      staffFirst: users.firstName,
      staffLast: users.lastName,
      invoiceId: payments.invoiceId,
      invoiceNumber: invoices.number,
      memberId: payments.memberId,
      memberName: members.fullName,
      memberCode: members.memberCode,
    })
    .from(payments)
    .innerJoin(invoices, eq(invoices.id, payments.invoiceId))
    .innerJoin(members, eq(members.id, payments.memberId))
    .leftJoin(users, eq(users.id, payments.receivedBy))
    .where(paymentWhere(input))
    .orderBy(desc(payments.receivedAt))
    .limit(input.limit ?? 200)
    .offset(input.offset ?? 0);
  return rows.map(({ staffFirst, staffLast, ...r }) => ({ ...r, receivedByName: staffFirst ? `${staffFirst} ${staffLast ?? ""}`.trim() : "Admin panel" }));
}

/** Staff who took payments in a range (for the "Received by" filter). */
export async function paymentStaff(tx: Tx, range: { from: Date; to: Date }) {
  return tx
    .selectDistinct({ id: users.id, firstName: users.firstName, lastName: users.lastName })
    .from(payments)
    .innerJoin(users, eq(users.id, payments.receivedBy))
    .where(and(gte(payments.receivedAt, range.from), lt(payments.receivedAt, range.to)))
    .orderBy(users.firstName);
}

export async function unbilledVisits(tx: Tx, input: { memberId?: string; limit?: number; offset?: number } = {}) {
  return tx
    .select({ id: visitSessions.id, memberId: visitSessions.memberId, memberName: members.fullName, memberCode: members.memberCode, checkInAt: visitSessions.checkInAt, status: visitSessions.status })
    .from(visitSessions)
    .innerJoin(members, eq(members.id, visitSessions.memberId))
    .where(and(eq(visitSessions.billingStatus, "to_bill"), sql`${visitSessions.invoiceId} is null`, input.memberId ? eq(visitSessions.memberId, input.memberId) : undefined))
    .orderBy(desc(visitSessions.checkInAt))
    .limit(input.limit ?? 200)
    .offset(input.offset ?? 0);
}

/** Unbilled visits in all (for "Showing 200 of N"). */
export async function countUnbilledVisits(tx: Tx) {
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(visitSessions).where(and(eq(visitSessions.billingStatus, "to_bill"), sql`${visitSessions.invoiceId} is null`));
  return Number(row?.n ?? 0);
}

/** Open invoices of the given members (for "Collect all" and the dues list grouped by member). */
export async function memberOpenInvoices(tx: Tx, memberIds: string[]) {
  if (memberIds.length === 0) return [];
  return tx
    .select({ id: invoices.id, memberId: invoices.memberId, number: invoices.number, total: invoices.total, amountPaid: invoices.amountPaid, writtenOff: invoices.writtenOff, dueOn: invoices.dueOn })
    .from(invoices)
    .where(and(inArray(invoices.memberId, memberIds), eq(invoices.status, "issued"), sql`${invoices.amountPaid} + ${invoices.writtenOff} < ${invoices.total}`));
}

/** Dues grouped per member (BP-10): what each member owes, the overdue part and the earliest due date. Largest overdue first. */
export async function duesByMember(tx: Tx, today: string, input: { q?: string; limit?: number; offset?: number } = {}) {
  const q = input.q?.trim().replace(/[%_\\]/g, "");
  const digits = q?.replace(/\D/g, "") ?? "";
  const where = and(
    eq(invoices.status, "issued"),
    sql`${invoices.amountPaid} + ${invoices.writtenOff} < ${invoices.total}`,
    q ? or(ilike(members.fullName, `%${q}%`), ilike(members.memberCode, `%${q}%`), ilike(invoices.number, `%${q}%`), digits.length >= 4 ? ilike(members.mobile, `%${digits}`) : undefined) : undefined,
  );
  const [count] = await tx.select({ n: sql<number>`count(distinct ${invoices.memberId})::int` }).from(invoices).innerJoin(members, eq(members.id, invoices.memberId)).where(where);
  const rows = await tx
    .select({
      memberId: invoices.memberId,
      memberName: members.fullName,
      memberCode: members.memberCode,
      memberMobile: members.mobile,
      owed: sql<string>`sum(${owedSql})::numeric(12,2)::text`,
      overdue: sql<string>`coalesce(sum(${owedSql}) filter (where ${invoices.dueOn} < ${today}::date), 0)::numeric(12,2)::text`,
      invoices: sql<number>`count(*)::int`,
      firstDue: sql<string | null>`min(${invoices.dueOn})::text`,
      oldest: sql<Date>`min(${invoices.issuedAt})`,
      numbers: sql<string[]>`array_agg(${invoices.number} order by ${invoices.issuedAt})`,
      invoiceIds: sql<string[]>`array_agg(${invoices.id} order by ${invoices.issuedAt})`,
    })
    .from(invoices)
    .innerJoin(members, eq(members.id, invoices.memberId))
    .where(where)
    .groupBy(invoices.memberId, members.fullName, members.memberCode, members.mobile)
    .orderBy(sql`coalesce(sum(${owedSql}) filter (where ${invoices.dueOn} < ${today}::date), 0) desc`, sql`min(${invoices.dueOn}) asc nulls last`, members.fullName)
    .limit(input.limit ?? 50)
    .offset(input.offset ?? 0);
  return { total: Number(count?.n ?? 0), rows: rows.map((r) => ({ ...r, invoices: Number(r.invoices), oldest: new Date(r.oldest) })) };
}
