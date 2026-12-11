import "server-only";

// What the desk needs to bill a visit right after a check-in (the Bill visit
// dialog): the single-visit price, tax, payment methods and discount limits.
// Null when this person can't take money (no billing:manage).
import { can, type ClinicContext } from "@/lib/auth/clinic-session";
import { currencySymbol } from "@/lib/currency";
import type { RuleValues } from "@/lib/club-rules/registry";
import type { BillingSetup } from "@/app/(clinic)/members/[id]/ProfileActions";

export function visitBillingSetup(ctx: ClinicContext, rules: RuleValues, currency: string, today: string): BillingSetup | null {
  if (!can(ctx, "billing:manage")) return null;
  const manager = can(ctx, "billing:discount");
  return {
    price: String(rules["billing.singleVisitPrice"]),
    currencySymbol: currencySymbol(currency),
    tax: { enabled: rules["billing.taxEnabled"], rate: rules["billing.taxRate"], inclusive: rules["billing.taxInclusive"] },
    methods: rules["billing.methods"],
    referenceRequired: rules["billing.referenceRequired"],
    discountLimit: manager ? rules["billing.discountManager"] : rules["billing.discountReception"],
    canDiscountAbove: manager,
    today,
    dueDays: rules["billing.dueDays"],
  };
}
