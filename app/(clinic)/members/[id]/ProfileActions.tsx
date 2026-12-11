"use client";

// Member profile actions: check in (and what follows: bill the visit, a dues
// warning), the More menu (free trial, status, duplicate, phones) and the
// package menu (hold, extend, change start, adjust visits, change, cancel).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, LogIn } from "lucide-react";
import { ActionMenu, type MenuEntry } from "@/components/app/action-menu";
import { buttonClass } from "@/components/app/buttons";
import { ActionForm, CheckboxCard, ChoiceCards, Field, SelectInput, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import { checkInAction } from "@/features/club/attendance.actions";
import { forgetDevicesAction, markDuplicateAction, setMemberStatusAction } from "@/features/club/members.actions";
import {
  adjustVisitsClubAction,
  cancelPackageAction,
  changePackageAction,
  changeStartAction,
  endFreezeAction,
  extendPackageAction,
  freezePackageAction,
} from "@/features/club/billing.actions";
import { addDaysToDateString } from "@/lib/time";
import { formatDate } from "@/lib/format";
import { BillVisitDialog, type TaxRule } from "../../billing/BillingForms";
import { METHOD_OPTIONS, MethodFields } from "../MemberForms";

const day = (d: string) => formatDate(d, "UTC");

export type BillingSetup = {
  price: string;
  currencySymbol: string;
  tax: TaxRule;
  methods: string[];
  referenceRequired: boolean;
  discountLimit: number;
  canDiscountAbove: boolean;
  today: string;
  dueDays: number;
};

/** Check in, then: a visit to bill opens Bill visit (CI-8); overdue dues show a warning (CI-7). */
export function CheckInButton({ memberId, memberName, hasPackage, billing, size = "md" }: { memberId: string; memberName: string; hasPackage: boolean; billing: BillingSetup | null; size?: "sm" | "md" }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [, startTransition] = useTransition();
  const [toBill, setToBill] = useState<string | null>(null);

  async function run() {
    setPending(true);
    const result = await checkInAction({ memberId }).catch(() => ({ ok: false as const, error: "Could not reach the server. Check your connection and try again." }));
    setPending(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    const r = result.data;
    if (r.replayed) toast.info(`${memberName} is already checked in.`);
    else toast.success(r.billingStatus === "to_bill" ? "Checked in: this visit is to bill" : "Checked in");
    if (Number(r.overdue) > 0) toast.warning(`${memberName} has ${billing?.currencySymbol ?? ""}${Number(r.overdue).toLocaleString("en-IN")} past its due date. Collect it at the desk.`, { duration: 10_000 });
    if (r.billingStatus === "to_bill" && !r.replayed && billing) setToBill(r.visitId);
    startTransition(() => router.refresh());
  }

  return (
    <>
      <button type="button" onClick={run} disabled={pending} className={buttonClass("primary", size)} aria-label={`Check in ${memberName}`}>
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <LogIn className="h-4 w-4" aria-hidden />} Check in{hasPackage ? "" : " (to bill)"}
      </button>
      {toBill && billing && <BillVisitDialog key={toBill} visitId={toBill} memberName={memberName} {...billing} trigger="Bill this visit" defaultOpen size="md" />}
    </>
  );
}

const REASON = (placeholder?: string) => (
  <Field label="Reason" name="reason" required>
    <TextArea name="reason" maxLength={300} required placeholder={placeholder} />
  </Field>
);

/** The member's More menu: free trial, status, duplicate, phones (BP-1, UI-11, UI-10). */
export function MemberMoreActions({
  memberId,
  memberName,
  status,
  freeTrial,
  canStatus,
  canWrite,
}: {
  memberId: string;
  memberName: string;
  status: string;
  /** null: not offered here (no permission, or the member has a package). */
  freeTrial: { allowed: number; used: number } | null;
  canStatus: boolean;
  canWrite: boolean;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const entries: MenuEntry[] = [];
  if (freeTrial) {
    const left = freeTrial.allowed - freeTrial.used;
    entries.push({
      key: "trial",
      label: "Free trial visit",
      unavailable: status !== "active" ? "The member is not active." : freeTrial.allowed === 0 ? "This club gives no free trials." : left <= 0 ? `Already had ${freeTrial.used} (the limit).` : undefined,
      title: `Check ${memberName} in as a free trial?`,
      description: `No package visit is used and nothing is billed. ${left} of ${freeTrial.allowed} free trial visit${freeTrial.allowed === 1 ? "" : "s"} left for this member.`,
      render: (close) => (
        <ActionForm
          action={(fd: FormData) => checkInAction({ memberId: String(fd.get("memberId")), billingOverride: "free_trial" })}
          successMessage="Checked in as a free trial"
          refresh={false}
          onSuccess={() => {
            close();
            startTransition(() => router.refresh());
          }}
        >
          <input type="hidden" name="memberId" value={memberId} />
          <div className="flex justify-end">
            <SubmitButton>Check in as free trial</SubmitButton>
          </div>
        </ActionForm>
      ),
    });
  }
  if (canStatus) {
    const statusForm = (to: "active" | "inactive" | "blocked", label: string, placeholder: string, close: () => void) => (
      <ActionForm action={setMemberStatusAction} successMessage="Saved" onSuccess={close}>
        <input type="hidden" name="memberId" value={memberId} />
        <input type="hidden" name="status" value={to} />
        {REASON(placeholder)}
        <div className="flex justify-end">
          <SubmitButton variant={to === "active" ? "primary" : "danger"}>{label}</SubmitButton>
        </div>
      </ActionForm>
    );
    if (status !== "active") {
      entries.push({ key: "reactivate", label: "Re-activate", separated: entries.length > 0, title: `Re-activate ${memberName}?`, description: "They can check in again.", render: (close) => statusForm("active", "Re-activate", "Came back", close) });
    }
    if (status === "active") {
      entries.push({ key: "deactivate", label: "Deactivate", separated: entries.length > 0, title: `Deactivate ${memberName}?`, description: "They cannot check in, and every phone that remembers them signs out. Their history is kept.", render: (close) => statusForm("inactive", "Deactivate", "Moved away", close) });
    }
    if (status !== "blocked") {
      entries.push({ key: "block", label: "Block", danger: true, title: `Block ${memberName}?`, description: "They cannot check in or register again with this number. Every phone that remembers them signs out.", render: (close) => statusForm("blocked", "Block member", "Behaviour at the club", close) });
    }
    entries.push({
      key: "duplicate",
      label: "Mark as duplicate",
      title: `Is ${memberName} a duplicate?`,
      description: "For someone who registered twice (for example with a new number). This record is deactivated with a note pointing to the member kept. Visits and invoices stay on this record.",
      render: (close) => (
        <ActionForm action={markDuplicateAction} successMessage="Marked as duplicate" refresh={false} onSuccess={(r) => {
          close();
          router.push(`/members/${r.keepId}`);
        }}>
          <input type="hidden" name="memberId" value={memberId} />
          <Field label="Member ID to keep" name="keepCode" required hint="The other record of the same person, for example GLI-00042.">
            <TextInput name="keepCode" maxLength={30} autoCapitalize="characters" />
          </Field>
          <CheckboxCard name="takeMobile" value="on" label="Move this record's mobile number to the member kept" description="Use when the person changed their number." />
          <div className="flex justify-end">
            <SubmitButton variant="danger">Mark as duplicate</SubmitButton>
          </div>
        </ActionForm>
      ),
    });
  }
  if (canWrite) {
    entries.push({
      key: "phones",
      label: "Forget all phones",
      separated: true,
      title: "Forget all phones?",
      description: "Every phone that remembers this member must enter the mobile number again. Use this if a phone was lost or shared.",
      render: (close) => (
        <ActionForm action={(fd: FormData) => forgetDevicesAction({ memberId: String(fd.get("memberId")) })} successMessage="Phones forgotten" onSuccess={close}>
          <input type="hidden" name="memberId" value={memberId} />
          <div className="flex justify-end">
            <SubmitButton>Forget phones</SubmitButton>
          </div>
        </ActionForm>
      ),
    });
  }
  return <ActionMenu entries={entries} label="More" />;
}

export type PackageForActions = {
  id: string;
  name: string;
  status: string;
  startsOn: string | null;
  endsOn: string | null;
  pausedFrom: string | null;
  pausedUntil: string | null;
  visitsConsumed: number;
  visitsReserved: number;
  remaining: number;
};

/** Package changes for a Club Manager (RP-2, F-1, F-2, BL-2). */
export function PackageActions({
  pkg,
  quote,
  plans,
  canAdjust,
  canRefund,
  canSell,
  today,
  currencySymbol,
  methods,
  referenceRequired,
  dueDays,
}: {
  pkg: PackageForActions;
  /** What cancelling means for money (decimal strings). */
  quote: { paid: string; suggested: string; owed: string };
  plans: { id: string; name: string; price: string }[];
  canAdjust: boolean;
  canRefund: boolean;
  canSell: boolean;
  today: string;
  currencySymbol: string;
  methods: string[];
  referenceRequired: boolean;
  dueDays: number;
}) {
  const money = (v: string | number) => `${currencySymbol}${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  if (!canAdjust) return null;
  const active = pkg.status === "active" && !!pkg.startsOn && !!pkg.endsOn;
  const ended = !!pkg.endsOn && pkg.endsOn < today;
  const onHold = !!pkg.pausedUntil && pkg.pausedUntil >= today;
  const inside = pkg.visitsReserved > 0 ? "The member is checked in on this package. Check them out first." : undefined;
  const entries: MenuEntry[] = [];

  if (active && !ended) {
    entries.push(
      onHold
        ? {
            key: "endhold",
            label: "End the hold",
            title: "End the hold now?",
            description: `On hold ${day(pkg.pausedFrom!)} to ${day(pkg.pausedUntil!)}. The end date comes forward by the days not used.`,
            render: (close) => (
              <ActionForm action={(fd: FormData) => endFreezeAction({ subscriptionId: String(fd.get("subscriptionId")) })} successMessage="Hold ended" onSuccess={close}>
                <input type="hidden" name="subscriptionId" value={pkg.id} />
                <div className="flex justify-end">
                  <SubmitButton>End the hold</SubmitButton>
                </div>
              </ActionForm>
            ),
          }
        : {
            key: "hold",
            label: "Put on hold",
            title: "Put the package on hold",
            description: "No visits during the hold. The end date moves back by the same number of days (at most 180).",
            render: (close) => (
              <ActionForm action={freezePackageAction} successMessage="Package on hold" onSuccess={close}>
                <input type="hidden" name="subscriptionId" value={pkg.id} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="From" name="from" required>
                    <TextInput name="from" type="date" min={today} max={pkg.endsOn ?? undefined} defaultValue={today} />
                  </Field>
                  <Field label="Until" name="until" required>
                    <TextInput name="until" type="date" min={today} max={addDaysToDateString(today, 365)} />
                  </Field>
                </div>
                {REASON("Travelling")}
                <div className="flex justify-end">
                  <SubmitButton>Put on hold</SubmitButton>
                </div>
              </ActionForm>
            ),
          },
      {
        key: "extend",
        label: "Extend validity",
        title: "Extend the package",
        description: `Ends on ${day(pkg.endsOn!)} now. The visits do not change.`,
        render: (close) => (
          <ActionForm action={extendPackageAction} successMessage="Package extended" onSuccess={close}>
            <input type="hidden" name="subscriptionId" value={pkg.id} />
            <Field label="Extra days" name="days" required>
              <TextInput name="days" inputMode="numeric" className="sm:w-40" />
            </Field>
            {REASON("Club closed for Diwali")}
            <div className="flex justify-end">
              <SubmitButton>Extend</SubmitButton>
            </div>
          </ActionForm>
        ),
      },
    );
  }
  if ((pkg.status === "active" || pkg.status === "pending_payment") && pkg.visitsConsumed === 0 && pkg.visitsReserved === 0) {
    entries.push({
      key: "start",
      label: "Change start date",
      unavailable: pkg.pausedFrom ? "End the hold first." : undefined,
      title: "Change the start date",
      description: "Only while no visit has been used. The end date moves with it.",
      render: (close) => (
        <ActionForm action={changeStartAction} successMessage="Start date changed" onSuccess={close}>
          <input type="hidden" name="subscriptionId" value={pkg.id} />
          <Field label="Starts on" name="startsOn" required>
            <TextInput name="startsOn" type="date" defaultValue={pkg.startsOn ?? today} className="sm:w-56" />
          </Field>
          {REASON("Member asked to start next week")}
          <div className="flex justify-end">
            <SubmitButton>Change start</SubmitButton>
          </div>
        </ActionForm>
      ),
    });
  }
  if (pkg.status === "active") {
    entries.push({
      key: "adjust",
      label: "Adjust visits",
      title: "Adjust visits",
      description: `${pkg.remaining} visit${pkg.remaining === 1 ? "" : "s"} left now. Use + to add and - to remove.`,
      render: (close) => (
        <ActionForm action={adjustVisitsClubAction} successMessage="Visits adjusted" onSuccess={close}>
          <input type="hidden" name="subscriptionId" value={pkg.id} />
          <Field label="Change" name="delta" required hint="For example 2 or -1.">
            <TextInput name="delta" inputMode="numeric" className="sm:w-40" />
          </Field>
          {REASON("Visit counted twice by mistake")}
          <div className="flex justify-end">
            <SubmitButton>Adjust</SubmitButton>
          </div>
        </ActionForm>
      ),
    });
  }
  if (pkg.status === "active" && canSell && plans.length > 0) {
    entries.push({
      key: "change",
      label: "Change package",
      separated: true,
      unavailable: inside,
      wide: true,
      title: "Change to another package",
      description: `This package ends today. The paid value of its unused visits (${money(quote.suggested)}) is credited to the new one${Number(quote.owed) > 0 ? `, and the ${money(quote.owed)} still owed on it is written off` : ""}.`,
      render: (close) => <ChangePackageForm pkgId={pkg.id} plans={plans} credit={quote.suggested} money={money} methods={methods} referenceRequired={referenceRequired} today={today} dueDays={dueDays} close={close} />,
    });
  }
  if (pkg.status === "active" || pkg.status === "pending_payment") {
    entries.push({
      key: "cancel",
      label: "Cancel package",
      danger: true,
      separated: !entries.some((e) => e.separated),
      unavailable: inside,
      title: "Cancel this package?",
      description: `Its ${pkg.remaining} remaining visit${pkg.remaining === 1 ? " is" : "s are"} removed. Paid so far: ${money(quote.paid)}.${Number(quote.owed) > 0 ? ` The ${money(quote.owed)} still owed is written off.` : ""}`,
      render: (close) => <CancelPackageForm pkgId={pkg.id} quote={quote} money={money} methods={methods} canRefund={canRefund} close={close} />,
    });
  }
  return <ActionMenu entries={entries} label="Manage" size="sm" />;
}

function CancelPackageForm({ pkgId, quote, money, methods, canRefund, close }: { pkgId: string; quote: { paid: string; suggested: string }; money: (v: string) => string; methods: string[]; canRefund: boolean; close: () => void }) {
  const [refund, setRefund] = useState<"none" | "refund">(Number(quote.suggested) > 0 && canRefund ? "refund" : "none");
  return (
    <ActionForm action={cancelPackageAction} successMessage="Package cancelled" onSuccess={close}>
      <input type="hidden" name="subscriptionId" value={pkgId} />
      {canRefund && Number(quote.paid) > 0 && (
        <Field label="Money back" name="refundMode">
          <ChoiceCards
            name="refundMode"
            label="Money back"
            value={refund}
            onChange={setRefund}
            options={[
              { value: "refund", label: "Refund", description: `Suggested ${money(quote.suggested)} for the unused paid visits` },
              { value: "none", label: "No refund", description: "Nothing is given back" },
            ]}
          />
        </Field>
      )}
      {refund === "refund" && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Refund amount" name="refundAmount" required hint={`At most ${money(quote.paid)}.`}>
            <TextInput name="refundAmount" inputMode="decimal" defaultValue={quote.suggested} />
          </Field>
          <Field label="Refunded by" name="refundMethod" required>
            <SelectInput name="refundMethod" options={methods.map((m) => ({ value: m, label: METHOD_OPTIONS[m] ?? m }))} />
          </Field>
        </div>
      )}
      {REASON("Moving to another city")}
      <div className="flex justify-end">
        <SubmitButton variant="danger">Cancel package</SubmitButton>
      </div>
    </ActionForm>
  );
}

function ChangePackageForm({
  pkgId,
  plans,
  credit,
  money,
  methods,
  referenceRequired,
  today,
  dueDays,
  close,
}: {
  pkgId: string;
  plans: { id: string; name: string; price: string }[];
  credit: string;
  money: (v: string | number) => string;
  methods: string[];
  referenceRequired: boolean;
  today: string;
  dueDays: number;
  close: () => void;
}) {
  const [planId, setPlanId] = useState(plans[0]?.id ?? "");
  const plan = plans.find((p) => p.id === planId);
  const credited = plan ? Math.min(Number(credit), Number(plan.price)) : 0;
  return (
    <ActionForm action={changePackageAction} successMessage="Package changed" onSuccess={close}>
      <input type="hidden" name="subscriptionId" value={pkgId} />
      <Field label="New package" name="planId" required hint={plan ? `${money(plan.price)} less ${money(credited)} credit, before tax. It starts today.` : undefined}>
        <SelectInput name="planId" value={planId} onChange={(e) => setPlanId(e.target.value)} options={plans.map((p) => ({ value: p.id, label: `${p.name} · ${money(p.price)}` }))} />
      </Field>
      {plan && Number(credit) > Number(plan.price) && <p className="text-sm text-amber-700 dark:text-amber-400">The credit is more than this package&apos;s price: {money(Number(credit) - Number(plan.price))} is not used. Refund it separately if needed.</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Paid now" name="payNow" hint="Leave empty to keep it as a due.">
          <TextInput name="payNow" inputMode="decimal" />
        </Field>
        <MethodFields methods={methods} referenceRequired={referenceRequired} />
      </div>
      <Field label="Balance due by" name="dueOn">
        <TextInput name="dueOn" type="date" min={today} defaultValue={dueDays > 0 ? addDaysToDateString(today, dueDays) : undefined} className="sm:w-56" />
      </Field>
      {REASON("Upgraded to the 10-day package")}
      <div className="flex justify-end">
        <SubmitButton>Change package</SubmitButton>
      </div>
    </ActionForm>
  );
}
