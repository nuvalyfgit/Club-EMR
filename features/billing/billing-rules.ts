// Pure billing rules (unit tested). Money is handled in minor units (paise)
// as integers; amounts in the database are NUMERIC strings.
import { addDaysToDateString } from "@/lib/time";
import { fromMinor, toMinor } from "@/lib/money";
import { shortClubPrefix } from "@/lib/club-code";

export type InvoiceTotals = { subtotal: string; discount: string; taxRate: string; taxAmount: string; total: string };

/**
 * Totals for a price, a discount and GST. With prices including tax, the tax
 * is the part of the (discounted) price that is GST; otherwise it is added on top.
 */
export function invoiceTotals(input: { price: string; discount: string; taxEnabled: boolean; taxRate: number; taxInclusive: boolean }): InvoiceTotals {
  const subtotal = toMinor(input.price);
  const discount = Math.min(toMinor(input.discount), subtotal);
  const net = subtotal - discount;
  const rate = input.taxEnabled ? input.taxRate : 0;
  let tax = 0;
  let total = net;
  if (rate > 0) {
    if (input.taxInclusive) {
      tax = Math.round((net * rate) / (100 + rate));
    } else {
      tax = Math.round((net * rate) / 100);
      total = net + tax;
    }
  }
  return { subtotal: fromMinor(subtotal), discount: fromMinor(discount), taxRate: rate.toFixed(2), taxAmount: fromMinor(tax), total: fromMinor(total) };
}

export type PaymentStatus = "paid" | "partial" | "pending" | "void";

export function paymentStatus(invoice: { status: string; total: string; amountPaid: string }): PaymentStatus {
  if (invoice.status === "void") return "void";
  const total = toMinor(invoice.total);
  const paid = toMinor(invoice.amountPaid);
  if (paid >= total) return "paid";
  return paid > 0 ? "partial" : "pending";
}

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = { paid: "Paid", partial: "Partial", pending: "Pending", void: "Void" };

export function balanceDue(invoice: { total: string; amountPaid: string }): string {
  return fromMinor(Math.max(0, toMinor(invoice.total) - toMinor(invoice.amountPaid)));
}

/** Whether payments so far activate the package, by the club's rule. */
export function shouldActivate(input: { total: string; amountPaid: string; rule: string; percent: number }): boolean {
  const total = toMinor(input.total);
  const paid = toMinor(input.amountPaid);
  if (total === 0) return true;
  if (input.rule === "any") return paid > 0;
  if (input.rule === "percent") return paid * 100 >= total * input.percent;
  return paid >= total;
}

/** Discount as a percentage of the price, rounded up to 2 decimals. */
export function discountPercent(price: string, discount: string): number {
  const p = toMinor(price);
  if (p === 0) return 0;
  return Math.ceil((toMinor(discount) * 10000) / p) / 100;
}

/** Indian financial year label for a date: 2026-04-01 → "2026-27"; 2027-03-31 → "2026-27". */
export function financialYear(date: string): string {
  const [y, m] = date.split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export function formatInvoiceNumber(prefixRule: string, clubCode: string, fy: string, n: number): string {
  const prefix = (prefixRule.trim() ? prefixRule.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 12) : shortClubPrefix(clubCode)) || "INV";
  return `${prefix}/${fy}/${String(n).padStart(6, "0")}`;
}

/**
 * When a new package's validity starts. "after_current" starts the day after
 * the running package ends (if one is running); otherwise today.
 */
export function renewalStart(input: { today: string; currentEndsOn: string | null; rule: string }): string {
  if (input.rule === "after_current" && input.currentEndsOn && input.currentEndsOn >= input.today) {
    return addDaysToDateString(input.currentEndsOn, 1);
  }
  return input.today;
}

/** The last valid day for a package starting on `startsOn` with `validityDays` days. */
export function packageEndsOn(startsOn: string, validityDays: number): string {
  return addDaysToDateString(startsOn, Math.max(1, validityDays) - 1);
}

/** Visits carried into a renewal from a package that has not expired. */
export function carryOverVisits(input: { remaining: number; expired: boolean; rule: string; max: number }): number {
  if (input.expired || input.remaining <= 0) return 0;
  if (input.rule === "lose") return 0;
  if (input.rule === "carry_up_to") return Math.min(input.remaining, input.max);
  return input.remaining;
}

export const METHOD_LABELS: Record<string, string> = { cash: "Cash", upi: "UPI", card: "Card", bank_transfer: "Bank transfer", other: "Other" };
