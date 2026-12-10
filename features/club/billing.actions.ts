"use server";

// Club panel: selling packages, taking payments, billing single visits,
// voids and refunds. Discount limits and permissions come from the club's rules.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { can } from "@/lib/auth/clinic-session";
import { AppError } from "@/lib/errors";
import { idField, optionalMoney, optionalText, requiredText } from "@/lib/validation";
import { billVisit, lockInvoice, recordPayment, refundPayment, sellPackage, voidInvoice, waiveVisit, type PaymentInput } from "@/features/billing/billing.service";
import type { RuleValues } from "@/lib/club-rules/registry";
import { clubScope } from "./club-context";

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
      startsOn: z.union([z.literal(""), z.iso.date("Choose a valid date")]).optional().transform((v) => v || undefined),
      discount: optionalMoney,
      discountReason: optionalText(200),
      ...paymentFields,
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { club, rules, today } = await clubScope(tx, session.clinicId);
      const result = await sellPackage(tx, {
        club,
        memberId: input.memberId,
        planId: input.planId,
        startsOn: input.startsOn,
        discount: input.discount ?? "0",
        discountReason: input.discountReason,
        payment: paymentFrom(input, rules),
        actor: { type: "staff", id: session.userId },
        rules,
        today,
        canDiscountAbove: can(session, "billing:discount"),
      });
      await audit(tx, {
        action: "PACKAGE_SOLD",
        targetType: "invoice",
        targetId: result.invoiceId,
        memberId: input.memberId,
        details: { number: result.number, total: result.total, discount: input.discount ?? "0", startsOn: input.startsOn ?? null, status: result.activated ? "active" : "pending_payment" },
      });
      return { invoiceId: result.invoiceId };
    }),
);

export const recordPaymentAction = clinicAction(
  { name: "billing.payment", permission: "billing:manage", schema: z.object({ invoiceId: idField, amount: money, method: methodField, reference: optionalText(80), note: optionalText(200) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { rules, today } = await clubScope(tx, session.clinicId);
      const payment = paymentFrom({ payNow: input.amount, method: input.method, reference: input.reference }, rules);
      if (!payment) throw new AppError("Enter an amount above zero.", { amount: "Must be above zero" });
      const invoice = await lockInvoice(tx, input.invoiceId);
      const result = await recordPayment(tx, { invoiceId: input.invoiceId, payment: { ...payment, note: input.note }, actor: { type: "staff", id: session.userId }, rules, today });
      await audit(tx, { action: "PAYMENT_RECORDED", targetType: "invoice", targetId: input.invoiceId, memberId: invoice.memberId, details: { amount: input.amount, method: input.method, number: invoice.number, status: result.activated ? "activated" : undefined } });
      return { invoiceId: input.invoiceId };
    }),
);

export const billVisitAction = clinicAction(
  { name: "billing.bill_visit", permission: "billing:manage", schema: z.object({ visitId: idField, ...paymentFields }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { club, rules, today } = await clubScope(tx, session.clinicId);
      const result = await billVisit(tx, { club, visitId: input.visitId, payment: paymentFrom(input, rules), actor: { type: "staff", id: session.userId }, rules, today });
      await audit(tx, { action: "INVOICE_ISSUED", targetType: "invoice", targetId: result.invoiceId, details: { number: result.number, total: result.total, kind: "single_visit" } });
      return { invoiceId: result.invoiceId };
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
  { name: "billing.refund", permission: "billing:void", schema: z.object({ invoiceId: idField, amount: money, method: methodField, reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const invoice = await refundPayment(tx, { invoiceId: input.invoiceId, amount: input.amount, method: input.method, reason: input.reason, actor: { type: "staff", id: session.userId } });
      await audit(tx, { action: "REFUND_RECORDED", targetType: "invoice", targetId: invoice.id, memberId: invoice.memberId, severity: "warning", details: { number: invoice.number, amount: input.amount, method: input.method } });
    }),
);
