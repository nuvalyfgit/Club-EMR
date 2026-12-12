"use server";

// Club panel: selling packages, taking payments, billing single visits,
// voids and refunds. Discount limits and permissions come from the club's rules.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { can } from "@/lib/auth/clinic-session";
import { AppError } from "@/lib/errors";
import { checkbox, idField, optionalMoney, optionalText, requiredText } from "@/lib/validation";
import { checkIn, openVisitFor, VisitDoneError } from "@/features/attendance/attendance.service";
import { pickSubscription } from "@/features/attendance/visit-rules";
import { memberSubscriptions } from "@/features/billing/subscriptions.service";
import {
  billVisit,
  cancelPackage,
  changePackage,
  collectDues,
  lockInvoice,
  recordPayment,
  refundPayment,
  reversePayment,
  sellPackage,
  voidInvoice,
  waiveVisit,
  writeOffBalance,
  type PaymentInput,
} from "@/features/billing/billing.service";
import { queueReceiptEmails } from "@/features/billing/receipt-email";
import { adjustVisits, changePackageStart, endFreeze, extendPackage, freezePackage } from "@/features/billing/subscriptions.service";
import { formatDate } from "@/lib/format";
import type { RuleValues } from "@/lib/club-rules/registry";
import { clubScope, dayRange } from "./club-context";

const isoDate = z.iso.date("Choose a valid date");
const optionalDate = z.union([z.literal(""), isoDate]).optional().transform((v) => v || undefined);

const money = z.string({ message: "Enter an amount" }).trim().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter an amount like 120 or 120.50");
const methodField = z.enum(["cash", "upi", "card", "bank_transfer", "other"]);

const paymentFields = {
  payNow: optionalMoney,
  method: methodField.optional(),
  reference: optionalText(80),
};

function paymentFrom(input: { payNow?: string; method?: string; reference?: string }, rules: RuleValues): PaymentInput | undefined {
  if (!input.payNow || Number(input.payNow) <= 0) return undefined;
  if (!input.method) throw new AppError("Choose how the member paid.", { method: "Choose a payment method" });
  if (!rules["billing.methods"].includes(input.method)) throw new AppError("This club does not accept that payment method.", { method: "Not accepted at this club" });
  if (rules["billing.referenceRequired"] && input.method !== "cash" && !input.reference) {
    throw new AppError("Enter the payment reference.", { reference: "Required for non-cash payments" });
  }
  return { amount: input.payNow, method: input.method, reference: input.reference };
}

export const sellPackageAction = clinicAction(
  {
    name: "billing.sell_package",
    permission: "billing:manage",
    schema: z.object({
      memberId: idField,
      planId: idField,
      startsOn: optionalDate,
      dueOn: optionalDate,
      discount: optionalMoney,
      discountReason: optionalText(200),
      /** Also check the member in on the new package (a new member buying at the desk). */
      checkInNow: checkbox,
      ...paymentFields,
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { club, rules, today } = await clubScope(tx, session.clinicId);
      if (input.checkInNow && !can(session, "attendance:manage")) throw new AppError("You are not allowed to check members in.");
      const payment = paymentFrom(input, rules);
      const result = await sellPackage(tx, {
        club,
        memberId: input.memberId,
        planId: input.planId,
        startsOn: input.startsOn,
        dueOn: input.dueOn,
        discount: input.discount ?? "0",
        discountReason: input.discountReason,
        payment,
        actor: { type: "staff", id: session.userId },
        rules,
        today,
        canDiscountAbove: can(session, "billing:discount"),
      });
      if (payment) await queueReceiptEmails(tx, { invoiceIds: [result.invoiceId], club, rules });
      await audit(tx, {
        action: "PACKAGE_SOLD",
        targetType: "invoice",
        targetId: result.invoiceId,
        memberId: input.memberId,
        details: { number: result.number, total: result.total, balance: result.balance, discount: input.discount ?? "0", startsOn: input.startsOn ?? null, dueOn: input.dueOn ?? null, status: "active", coveredVisits: result.coveredVisits || undefined },
      });
      // "Check in now": only on a package that gives a visit today, so this never makes a visit to bill.
      let checkedIn: "yes" | "starts_later" | "done_today" | "inside" | null = null;
      if (input.checkInNow) {
        if (await openVisitFor(tx, input.memberId)) checkedIn = "inside";
        else if (!pickSubscription(await memberSubscriptions(tx, input.memberId), today)) checkedIn = "starts_later";
        else {
          try {
            const { visit } = await checkIn(tx, { memberId: input.memberId, source: "reception", actor: { type: "staff", id: session.userId }, today, rules, timeZone: club.timezone });
            await audit(tx, { action: "CHECK_IN", targetType: "visit", targetId: visit.id, memberId: input.memberId, details: { source: "reception", billingStatus: visit.billingStatus, with: "package_sale" } });
            checkedIn = "yes";
          } catch (error) {
            if (!(error instanceof VisitDoneError)) throw error;
            checkedIn = "done_today";
          }
        }
      }
      return { invoiceId: result.invoiceId, number: result.number, total: result.total, balance: result.balance, activated: result.activated, coveredVisits: result.coveredVisits, checkedIn };
    }),
);

export const recordPaymentAction = clinicAction(
  { name: "billing.payment", permission: "billing:manage", schema: z.object({ invoiceId: idField, amount: money, method: methodField, reference: optionalText(80), note: optionalText(200) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { club, rules, today } = await clubScope(tx, session.clinicId);
      const payment = paymentFrom({ payNow: input.amount, method: input.method, reference: input.reference }, rules);
      if (!payment) throw new AppError("Enter an amount above zero.", { amount: "Must be above zero" });
      const invoice = await lockInvoice(tx, input.invoiceId);
      const result = await recordPayment(tx, { invoiceId: input.invoiceId, payment: { ...payment, note: input.note }, actor: { type: "staff", id: session.userId }, rules, today });
      await audit(tx, { action: "PAYMENT_RECORDED", targetType: "invoice", targetId: input.invoiceId, memberId: invoice.memberId, details: { amount: input.amount, method: input.method, number: invoice.number, status: result.activated ? "activated" : undefined } });
      await queueReceiptEmails(tx, { invoiceIds: [input.invoiceId], club, rules });
      return { invoiceId: input.invoiceId };
    }),
);

export const billVisitAction = clinicAction(
  {
    name: "billing.bill_visit",
    permission: "billing:manage",
    schema: z.object({ visitId: idField, discount: optionalMoney, discountReason: optionalText(200), dueOn: optionalDate, ...paymentFields }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { club, rules, today } = await clubScope(tx, session.clinicId);
      const payment = paymentFrom(input, rules);
      const result = await billVisit(tx, {
        club,
        visitId: input.visitId,
        payment,
        discount: input.discount,
        discountReason: input.discountReason,
        canDiscountAbove: can(session, "billing:discount"),
        dueOn: input.dueOn,
        actor: { type: "staff", id: session.userId },
        rules,
        today,
      });
      await audit(tx, { action: "INVOICE_ISSUED", targetType: "invoice", targetId: result.invoiceId, details: { number: result.number, total: result.total, kind: "single_visit", discount: input.discount ?? "0" } });
      if (payment) await queueReceiptEmails(tx, { invoiceIds: [result.invoiceId], club, rules });
      return { invoiceId: result.invoiceId, number: result.number };
    }),
);

export const waiveVisitAction = clinicAction(
  { name: "billing.waive_visit", permission: ["billing:manage", "billing:discount"], schema: z.object({ visitId: idField, reason: requiredText(200, "Reason") }) },
  async ({ db, audit }, input) =>
    db(async (tx) => {
      const visit = await waiveVisit(tx, input.visitId);
      await audit(tx, { action: "VISIT_WAIVED", targetType: "visit", targetId: input.visitId, memberId: visit.memberId, details: { reason: input.reason } });
    }),
);

export const voidInvoiceAction = clinicAction(
  { name: "billing.void", permission: "billing:void", schema: z.object({ invoiceId: idField, reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const invoice = await voidInvoice(tx, { invoiceId: input.invoiceId, reason: input.reason, actor: { type: "staff", id: session.userId } });
      await audit(tx, { action: "INVOICE_VOIDED", targetType: "invoice", targetId: invoice.id, memberId: invoice.memberId, severity: "warning", details: { number: invoice.number, total: invoice.total, reason: input.reason } });
    }),
);

export const refundPaymentAction = clinicAction(
  {
    name: "billing.refund",
    permission: "billing:void",
    schema: z.object({
      invoiceId: idField,
      amount: money,
      method: methodField,
      reason: requiredText(300, "Reason"),
      // "close": the refunded amount is not owed again (the usual case); "owed": it becomes a due again.
      afterwards: z.enum(["close", "owed"]).default("close"),
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const invoice = await refundPayment(tx, {
        invoiceId: input.invoiceId,
        amount: input.amount,
        method: input.method,
        reason: input.reason,
        actor: { type: "staff", id: session.userId },
        writeOff: input.afterwards === "close",
      });
      await audit(tx, {
        action: "REFUND_RECORDED",
        targetType: "invoice",
        targetId: invoice.id,
        memberId: invoice.memberId,
        severity: "warning",
        details: { number: invoice.number, amount: input.amount, method: input.method, reason: input.reason, owedAgain: input.afterwards === "owed" },
      });
    }),
);

/** Closes an unpaid balance without payment (bad debt, goodwill), with a reason. */
export const writeOffAction = clinicAction(
  { name: "billing.write_off", permission: "billing:void", schema: z.object({ invoiceId: idField, reason: requiredText(300, "Reason") }) },
  async ({ db, audit }, input) =>
    db(async (tx) => {
      const { invoice, amount } = await writeOffBalance(tx, { invoiceId: input.invoiceId, reason: input.reason });
      await audit(tx, { action: "BALANCE_WRITTEN_OFF", targetType: "invoice", targetId: invoice.id, memberId: invoice.memberId, severity: "warning", details: { number: invoice.number, amount, reason: input.reason } });
      return { amount };
    }),
);

/**
 * Reverses a payment recorded by mistake. Reception: their own, today. Staff
 * who can refund: any payment. The amount is owed again until re-recorded.
 */
export const reversePaymentAction = clinicAction(
  { name: "billing.reverse_payment", permission: "billing:manage", schema: z.object({ paymentId: idField, reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { club, today } = await clubScope(tx, session.clinicId);
      const { invoice, payment } = await reversePayment(tx, {
        paymentId: input.paymentId,
        reason: input.reason,
        actor: { type: "staff", id: session.userId },
        dayStart: dayRange(today, today, club.timezone).from,
        anyone: can(session, "billing:void"),
      });
      await audit(tx, {
        action: "PAYMENT_REVERSED",
        targetType: "invoice",
        targetId: invoice.id,
        memberId: invoice.memberId,
        severity: "warning",
        details: { number: invoice.number, amount: payment.amount, method: payment.method, reason: input.reason },
      });
    }),
);

/** One payment for all of a member's dues, oldest first. */
export const collectDuesAction = clinicAction(
  { name: "billing.collect_dues", permission: "billing:manage", schema: z.object({ memberId: idField, amount: money, method: methodField, reference: optionalText(80), note: optionalText(200) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { club, rules, today } = await clubScope(tx, session.clinicId);
      const payment = paymentFrom({ payNow: input.amount, method: input.method, reference: input.reference }, rules);
      if (!payment) throw new AppError("Enter an amount above zero.", { amount: "Must be above zero" });
      const result = await collectDues(tx, { memberId: input.memberId, payment: { ...payment, note: input.note }, actor: { type: "staff", id: session.userId }, rules, today });
      for (const p of result.paid) {
        await audit(tx, { action: "PAYMENT_RECORDED", targetType: "invoice", targetId: p.invoiceId, memberId: input.memberId, details: { amount: p.amount, method: input.method, number: p.number, via: "collect_all" } });
      }
      await queueReceiptEmails(tx, { invoiceIds: result.paid.map((p) => p.invoiceId), club, rules });
      return { paid: result.paid.length, remaining: result.remaining };
    }),
);

// ---------------------------------------------------------------------------
// Package changes (Club Manager: "packages:adjust")
// ---------------------------------------------------------------------------

/** Cancels a package with an optional refund; what was still owed on it is written off. */
export const cancelPackageAction = clinicAction(
  {
    name: "billing.cancel_package",
    permission: "packages:adjust",
    schema: z.object({ subscriptionId: idField, reason: requiredText(300, "Reason"), refundAmount: optionalMoney, refundMethod: methodField.optional() }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const refunding = !!input.refundAmount && Number(input.refundAmount) > 0;
      if (refunding && !can(session, "billing:void")) throw new AppError("You are not allowed to record refunds.", { refundAmount: "Needs permission to refund" });
      if (refunding && !input.refundMethod) throw new AppError("Choose how the money was given back.", { refundMethod: "Choose a method" });
      const result = await cancelPackage(tx, {
        subscriptionId: input.subscriptionId,
        reason: input.reason,
        refund: refunding && input.refundMethod ? { amount: input.refundAmount!, method: input.refundMethod } : undefined,
        actor: { type: "staff", id: session.userId },
      });
      await audit(tx, {
        action: "PACKAGE_CANCELLED",
        targetType: "subscription",
        targetId: input.subscriptionId,
        memberId: result.sub.memberId,
        severity: "warning",
        details: { reason: input.reason, visitsRemoved: result.remainingVisits, refunded: result.refunded, writtenOff: result.writtenOff, invoice: result.invoice?.number ?? null },
      });
      return { refunded: result.refunded, writtenOff: result.writtenOff };
    }),
);

/** Moves the member to another package today, with credit for the unused paid visits. */
export const changePackageAction = clinicAction(
  {
    name: "billing.change_package",
    permission: ["packages:adjust", "billing:manage"],
    schema: z.object({ subscriptionId: idField, planId: idField, reason: requiredText(300, "Reason"), dueOn: optionalDate, ...paymentFields }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { club, rules, today } = await clubScope(tx, session.clinicId);
      const result = await changePackage(tx, {
        club,
        subscriptionId: input.subscriptionId,
        planId: input.planId,
        reason: input.reason,
        payment: paymentFrom(input, rules),
        dueOn: input.dueOn,
        actor: { type: "staff", id: session.userId },
        rules,
        today,
      });
      await audit(tx, {
        action: "PACKAGE_CHANGED",
        targetType: "invoice",
        targetId: result.invoiceId,
        details: { from: input.subscriptionId, oldInvoice: result.oldInvoiceNumber, number: result.number, credit: result.credit, excessCredit: result.excessCredit, total: result.total, reason: input.reason },
      });
      return { invoiceId: result.invoiceId, number: result.number, credit: result.credit, excessCredit: result.excessCredit, balance: result.balance };
    }),
);

export const freezePackageAction = clinicAction(
  { name: "billing.freeze_package", permission: "packages:adjust", schema: z.object({ subscriptionId: idField, from: isoDate, until: isoDate, reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { today } = await clubScope(tx, session.clinicId);
      const result = await freezePackage(tx, { subscriptionId: input.subscriptionId, from: input.from, until: input.until, today });
      await audit(tx, { action: "PACKAGE_FROZEN", targetType: "subscription", targetId: input.subscriptionId, details: { from: input.from, until: input.until, days: result.days, endsBefore: result.before, endsAfter: result.after, reason: input.reason } });
      return { endsOn: formatDate(result.after, "UTC") };
    }),
);

export const endFreezeAction = clinicAction(
  { name: "billing.end_freeze", permission: "packages:adjust", schema: z.object({ subscriptionId: idField }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { today } = await clubScope(tx, session.clinicId);
      const result = await endFreeze(tx, { subscriptionId: input.subscriptionId, today });
      await audit(tx, { action: "PACKAGE_FREEZE_ENDED", targetType: "subscription", targetId: input.subscriptionId, details: { endsBefore: result.before, endsAfter: result.after } });
    }),
);

export const extendPackageAction = clinicAction(
  { name: "billing.extend_package", permission: "packages:adjust", schema: z.object({ subscriptionId: idField, days: z.coerce.number({ message: "Enter days" }).int("Whole days").min(1, "At least 1").max(180, "At most 180"), reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { today } = await clubScope(tx, session.clinicId);
      const result = await extendPackage(tx, { subscriptionId: input.subscriptionId, days: input.days, today });
      await audit(tx, { action: "PACKAGE_EXTENDED", targetType: "subscription", targetId: input.subscriptionId, details: { days: input.days, endsBefore: result.before, endsAfter: result.after, reason: input.reason } });
      return { endsOn: formatDate(result.after, "UTC") };
    }),
);

export const changeStartAction = clinicAction(
  { name: "billing.change_start", permission: "packages:adjust", schema: z.object({ subscriptionId: idField, startsOn: isoDate, reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { rules, today } = await clubScope(tx, session.clinicId);
      const result = await changePackageStart(tx, { subscriptionId: input.subscriptionId, startsOn: input.startsOn, today, rules });
      if (!result.ok) {
        const r = result.refusal;
        const day = (d: string) => formatDate(d, "UTC");
        const message =
          r.reason === "too_far" ? `Choose a start date up to ${day(r.latest)}.` : r.reason === "ended" ? `Starting then, it would have ended on ${day(r.endsOn)}.` : `It would overlap the package from ${day(r.other.startsOn)} to ${day(r.other.endsOn)}.`;
        throw new AppError(message, { startsOn: message });
      }
      await audit(tx, { action: "PACKAGE_START_CHANGED", targetType: "subscription", targetId: input.subscriptionId, details: { before: result.before, startsOn: result.startsOn, endsOn: result.endsOn, reason: input.reason } });
    }),
);

export const adjustVisitsClubAction = clinicAction(
  {
    name: "billing.adjust_visits",
    permission: "packages:adjust",
    schema: z.object({ subscriptionId: idField, delta: z.coerce.number({ message: "Enter a number" }).int("Whole visits").min(-100, "At most 100").max(100, "At most 100").refine((n) => n !== 0, "Not zero"), reason: requiredText(300, "Reason") }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const result = await adjustVisits(tx, input.subscriptionId, input.delta, input.reason, session.userId);
      await audit(tx, { action: "VISITS_ADJUSTED", targetType: "subscription", targetId: input.subscriptionId, severity: "warning", details: { delta: input.delta, before: result.before, after: result.after, reason: input.reason } });
    }),
);
