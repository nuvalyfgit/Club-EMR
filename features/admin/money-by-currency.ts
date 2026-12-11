// Clubs may bill in different currencies: head-office totals are kept per
// currency and never added across them (AD-13). Pure, unit tested.
import { formatMoney, fromMinor, toMinor } from "@/lib/money";

export function sumByCurrency(items: readonly { currency: string; amount: string }[]): { currency: string; amount: string }[] {
  const sums = new Map<string, number>();
  for (const i of items) sums.set(i.currency, (sums.get(i.currency) ?? 0) + toMinor(i.amount));
  return [...sums.entries()].map(([currency, minor]) => ({ currency, amount: fromMinor(minor) }));
}

/** "₹12,000" or "₹12,000 · AED 300" when clubs bill in several currencies. */
export function formatByCurrency(items: readonly { currency: string; amount: string }[], fallbackCurrency = "INR"): string {
  const sums = sumByCurrency(items);
  if (sums.length === 0) return formatMoney("0", fallbackCurrency);
  return sums.map((s) => formatMoney(s.amount, s.currency)).join(" · ");
}
