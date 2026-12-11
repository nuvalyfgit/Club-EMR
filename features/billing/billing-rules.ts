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

/** "closed": settled partly or wholly by a write-off (a cancelled package, a refund that is not owed again). */
export type PaymentStatus = "paid" | "partial" | "pending" | "closed" | "void";

export function paymentStatus(invoice: { status: string; total: string; amountPaid: string; writtenOff: string }): PaymentStatus {
  if (invoice.status === "void") return "void";
  const total = toMinor(invoice.total);
  const paid = toMinor(invoice.amountPaid);
  const off = toMinor(invoice.writtenOff);
  if (paid >= total) return "paid";
  if (off > 0 && paid + off >= total) return "closed";
  return paid > 0 ? "partial" : "pending";
}

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = { paid: "Paid", partial: "Partial", pending: "Pending", closed: "Closed", void: "Void" };

/** What is still owed on an invoice: total less payments and anything written off. */
export function balanceDue(invoice: { total: string; amountPaid: string; writtenOff: string }): string {
  return fromMinor(Math.max(0, toMinor(invoice.total) - toMinor(invoice.amountPaid) - toMinor(invoice.writtenOff)));
}

/**
 * The fair refund for cancelling a package: the paid share of the visits not
 * used. Used visits count against paid visits first (free visits are a bonus).
 */
export function proRataRefund(input: { paid: string; paidVisits: number; consumed: number }): string {
  const paid = toMinor(input.paid);
  if (paid <= 0 || input.paidVisits <= 0) return "0.00";
  const unusedPaid = Math.max(0, input.paidVisits - input.consumed);
  return fromMinor(Math.floor((paid * unusedPaid) / input.paidVisits));
}

/** GST for a supply within the state: half central (CGST), half state (SGST). */
export function gstSplit(taxAmount: string): { cgst: string; sgst: string } {
  const tax = toMinor(taxAmount);
  const cgst = Math.round(tax / 2);
  return { cgst: fromMinor(cgst), sgst: fromMinor(tax - cgst) };
}

/** GST state codes (the first two digits of a GSTIN). */
export const GST_STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand",
  "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim",
  "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya",
  "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
  "24": "Gujarat", "25": "Daman and Diu", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra",
  "28": "Andhra Pradesh (old)", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu",
  "34": "Puducherry", "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
  "97": "Other Territory",
};

/** "29 - Karnataka" from a GSTIN; null when the GSTIN is missing or its state code unknown. */
export function placeOfSupply(gstin: string | null | undefined): string | null {
  const code = gstin?.slice(0, 2);
  return code && GST_STATES[code] ? `${code} - ${GST_STATES[code]}` : null;
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function belowHundred(n: number): string {
  return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}

function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", rest ? belowHundred(rest) : ""].filter(Boolean).join(" ");
}

/** Whole number in words, Indian style (lakh, crore): 150000 → "One Lakh Fifty Thousand". */
export function numberInWords(n: number): string {
  if (n === 0) return "Zero";
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${numberInWords(crore)} Crore`);
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (rest) parts.push(belowThousand(rest));
  return parts.join(" ");
}

/** "Rupees One Thousand Five Hundred and Fifty Paise Only" for 1500.50. */
export function amountInWords(amount: string): string {
  const minor = Math.max(0, toMinor(amount));
  const rupees = Math.floor(minor / 100);
  const paise = minor % 100;
  return `Rupees ${numberInWords(rupees)}${paise ? ` and ${belowHundred(paise)} Paise` : ""} Only`;
}

/** Whether payments so far activate the package, by the club's rule. */
export function shouldActivate(input: { total: string; amountPaid: string; rule: string; percent: number }): boolean {
  const total = toMinor(input.total);
  const paid = toMinor(input.amountPaid);
  if (total === 0) return true;
  if (input.rule === "sale") return true;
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
