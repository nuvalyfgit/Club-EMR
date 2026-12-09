// The symbol for a currency code (₹ for INR), for form labels.
import { DEFAULT_LOCALE } from "@/lib/format";

export function currencySymbol(currency: string): string {
  try {
    return new Intl.NumberFormat(DEFAULT_LOCALE, { style: "currency", currency }).formatToParts(0).find((p) => p.type === "currency")?.value ?? currency;
  } catch {
    return currency;
  }
}
