// Money is stored as NUMERIC(…, 2) and travels as a string; never as a float.
import { DEFAULT_LOCALE } from "@/lib/format";

/**
 * ₹22,000 rather than ₹22,000.00: nobody at a club counter says the paise, so
 * a whole amount drops them on screen. An amount with paise keeps both
 * digits (₹180.50). Invoices and receipts pass `exact` so every line of a
 * tax document shows two decimals.
 */
export function formatMoney(amount: string | number | null | undefined, currency: string, opts: { exact?: boolean } = {}): string {
  const value = typeof amount === "string" ? Number(amount) : (amount ?? 0);
  const whole = !opts.exact && Number.isInteger(Math.round(value * 100) / 100);
  try {
    return new Intl.NumberFormat(DEFAULT_LOCALE, {
      style: "currency",
      currency,
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: whole ? 0 : 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

/**
 * Exact arithmetic for amounts: work in integer minor units (paise, cents),
 * convert back to a 2-decimal string for the database.
 */
export function toMinor(amount: string | number | null | undefined): number {
  if (amount === null || amount === undefined || amount === "") return 0;
  const text = typeof amount === "number" ? amount.toFixed(2) : amount.trim();
  const match = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new Error(`Not an amount: ${text}`);
  const minor = Number(match[2]) * 100 + Number((match[3] ?? "").padEnd(2, "0"));
  return match[1] ? -minor : minor;
}

export function fromMinor(minor: number): string {
  if (!Number.isSafeInteger(minor)) throw new Error("Amount out of range");
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}
