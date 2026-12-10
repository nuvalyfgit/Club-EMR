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

export type PackageWindow = { id: string; startsOn: string | null; endsOn: string | null };

/** How far ahead a start date may be chosen. */
export const MAX_START_DAYS_AHEAD = 365;

export type StartPlan = {
  startsOn: string;
  endsOn: string;
  /**
   * What happens to the package running today:
   * replace_now - it ends today and its unused visits move by the carry-over rule (a start on or before today);
   * shorten     - it stays in use until the day before the new start, then hands over its unused visits.
   */
  running: { id: string; action: "replace_now" } | { id: string; action: "shorten"; endsOn: string } | null;
};

export type StartRefusal =
  | { reason: "too_far"; latest: string }
  | { reason: "ended"; endsOn: string }
  | { reason: "overlap"; other: { startsOn: string; endsOn: string } };

/**
 * Works out a package's validity when it activates.
 *
 * `requested` is the start date reception chose when selling it (today by
 * default); without one, the club's renewal rule decides, as before. A chosen
 * date may be in the past (a membership entered late) or the future, but the
 * package must still be valid today or later, and it may not overlap a package
 * that has not started yet. `active` is the member's other active packages.
 */
export function planPackageStart(input: {
  today: string;
  validityDays: number;
  rule: string;
  requested?: string | null;
  active: PackageWindow[];
}): { ok: true; plan: StartPlan } | { ok: false; refusal: StartRefusal } {
  const { today } = input;
  const live = input.active.filter((p) => !p.endsOn || p.endsOn >= today);
  const running = live
    .filter((p) => !p.startsOn || p.startsOn <= today)
    .sort((a, b) => (a.endsOn ?? "9999-12-31").localeCompare(b.endsOn ?? "9999-12-31"))[0];
  const upcoming = live.filter((p): p is PackageWindow & { startsOn: string } => !!p.startsOn && p.startsOn > today);

  let startsOn: string;
  if (input.requested) {
    startsOn = input.requested;
    const latest = addDaysToDateString(today, MAX_START_DAYS_AHEAD);
    if (startsOn > latest) return { ok: false, refusal: { reason: "too_far", latest } };
  } else {
    const latestEnd = live.reduce<string | null>((max, p) => (p.endsOn && (!max || p.endsOn > max) ? p.endsOn : max), null);
    startsOn = renewalStart({ today, currentEndsOn: latestEnd, rule: input.rule });
  }
  const endsOn = packageEndsOn(startsOn, input.validityDays);

  if (input.requested) {
    if (endsOn < today) return { ok: false, refusal: { reason: "ended", endsOn } };
    const clash = upcoming.find((u) => startsOn <= (u.endsOn ?? "9999-12-31") && endsOn >= u.startsOn);
    if (clash) return { ok: false, refusal: { reason: "overlap", other: { startsOn: clash.startsOn, endsOn: clash.endsOn ?? clash.startsOn } } };
  }

  let runningPlan: StartPlan["running"] = null;
  if (running && (!running.endsOn || startsOn <= running.endsOn)) {
    runningPlan = startsOn <= today ? { id: running.id, action: "replace_now" } : { id: running.id, action: "shorten", endsOn: addDaysToDateString(startsOn, -1) };
  }
  return { ok: true, plan: { startsOn, endsOn, running: runningPlan } };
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
