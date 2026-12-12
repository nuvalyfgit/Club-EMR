"use client";

// Check in at the desk (the Attendance page), then: a visit to bill opens Bill
// visit (CI-8); overdue dues show a warning (CI-7). After today's visit (one
// visit a day) it says so instead. With no package visits left, reception
// first chooses: sell or renew a package (today's visit then uses it), a
// single visit billed now, or a free trial.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, Gift, Loader2, LogIn, Package, ReceiptIndianRupee as Receipt } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { FormDialog } from "@/components/app/dialogs";
import { checkInAction } from "@/features/club/attendance.actions";
import { BillVisitDialog } from "../billing/BillingForms";
import type { BillingSetup } from "../members/[id]/ProfileActions";

type Choice = "renew" | "single" | "trial";

export function CheckInButton({
  memberId,
  memberName,
  hasPackage,
  billing,
  size = "md",
  doneToday = false,
  renewHref = null,
  freeTrial = false,
}: {
  memberId: string;
  memberName: string;
  hasPackage: boolean;
  billing: BillingSetup | null;
  size?: "sm" | "md";
  /** Checked in and out today with the one-visit-a-day rule on. */
  doneToday?: boolean;
  /** Where Sell package opens with "Check in now" ticked; null when this person cannot sell. */
  renewHref?: string | null;
  /** Offer a free trial visit (this person may give one and the club allows them). */
  freeTrial?: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [, startTransition] = useTransition();
  const [toBill, setToBill] = useState<string | null>(null);

  async function run(billingOverride?: "free_trial") {
    setPending(true);
    const result = await checkInAction({ memberId, billingOverride }).catch(() => ({ ok: false as const, error: "Could not reach the server. Check your connection and try again." }));
    setPending(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    const r = result.data;
    if (r.replayed) toast.info(`${memberName} is already checked in.`);
    else {
      const first = memberName.split(/\s+/)[0] || memberName;
      const left = r.visitsLeft === null || r.visitsLeft === undefined ? "" : r.visitsLeft === 0 ? " · that was the last visit on the package" : ` · ${r.visitsLeft} visit${r.visitsLeft === 1 ? "" : "s"} left`;
      toast.success(r.billingStatus === "to_bill" ? `${first} checked in · this visit is to bill` : r.billingStatus === "free_trial" ? `${first} checked in · free trial` : `${first} checked in${left}`);
    }
    if (Number(r.overdue) > 0) toast.warning(`${memberName} has ${billing?.currencySymbol ?? ""}${Number(r.overdue).toLocaleString("en-IN")} past its due date. Collect it at the desk.`, { duration: 10_000 });
    if (r.billingStatus === "to_bill" && !r.replayed && billing) setToBill(r.visitId);
    startTransition(() => router.refresh());
  }

  if (doneToday) {
    return (
      <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400" title="Checked in and out today. The next check-in is available tomorrow.">
        <CheckCircle2 className="h-4 w-4" aria-hidden /> Visit done today
      </span>
    );
  }

  const icon = pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <LogIn className="h-4 w-4" aria-hidden />;
  const billDialog = toBill && billing && <BillVisitDialog key={toBill} visitId={toBill} memberName={memberName} {...billing} trigger="Bill this visit" defaultOpen size="md" />;

  const choices: Choice[] = hasPackage ? [] : [...(renewHref ? (["renew"] as const) : []), "single", ...(freeTrial ? (["trial"] as const) : [])];
  if (choices.length > 1) {
    const price = billing ? `${billing.currencySymbol}${Number(billing.price).toLocaleString("en-IN")}` : null;
    const card = "rounded-2xl border border-zinc-200 p-4 text-left transition-colors hover:border-(--accent-soft-border) hover:bg-(--accent-soft) disabled:opacity-60 dark:border-zinc-800";
    return (
      <>
        <FormDialog
          trigger={
            <>
              {icon} Check in
            </>
          }
          size={size}
          wide={choices.length > 2}
          title={`No package visits for ${memberName}`}
          description="Their package is used up or ended, or they have not bought one. Choose how today's visit works."
        >
          {(close) => (
            <div className={choices.length > 2 ? "grid gap-3 sm:grid-cols-3" : "grid gap-3 sm:grid-cols-2"}>
              {renewHref && (
                <button
                  type="button"
                  onClick={() => {
                    close();
                    // A fresh value each time, so the page opens Sell package again even from the same link.
                    router.push(`${renewHref}&at=${Date.now()}`);
                  }}
                  className={card}
                >
                  <Package className="mb-2 h-5 w-5 text-(--accent-text)" aria-hidden />
                  <span className="block text-sm font-semibold text-zinc-900 dark:text-zinc-100">Sell or renew a package</span>
                  <span className="mt-1 block text-xs text-zinc-500">Today&apos;s visit uses the new package.</span>
                </button>
              )}
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  close();
                  void run();
                }}
                className={card}
              >
                <Receipt className="mb-2 h-5 w-5 text-(--accent-text)" aria-hidden />
                <span className="block text-sm font-semibold text-zinc-900 dark:text-zinc-100">Single visit</span>
                <span className="mt-1 block text-xs text-zinc-500">{price ? `Check in now and bill ${price} for today.` : "Check in now; the visit is billed at the desk."}</span>
              </button>
              {freeTrial && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    close();
                    void run("free_trial");
                  }}
                  className={card}
                >
                  <Gift className="mb-2 h-5 w-5 text-(--accent-text)" aria-hidden />
                  <span className="block text-sm font-semibold text-zinc-900 dark:text-zinc-100">Free trial</span>
                  <span className="mt-1 block text-xs text-zinc-500">Check in now. Nothing is billed (within the club&apos;s free trial limit).</span>
                </button>
              )}
            </div>
          )}
        </FormDialog>
        {billDialog}
      </>
    );
  }

  return (
    <>
      <button type="button" onClick={() => void run()} disabled={pending} className={buttonClass("primary", size)} aria-label={`Check in ${memberName}`}>
        {icon} Check in{hasPackage ? "" : " (to bill)"}
      </button>
      {billDialog}
    </>
  );
}
