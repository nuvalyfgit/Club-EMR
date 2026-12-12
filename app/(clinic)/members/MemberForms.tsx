"use client";

// Member forms for reception: add a walk-in, edit details, sell a package,
// and payment fields shared with the billing screens.
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { CheckCircle2, Printer, UserPlus } from "lucide-react";
import { FormDialog } from "@/components/app/dialogs";
import { ActionForm, CheckboxCard, ChoiceCards, Field, SelectInput, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import { addMemberAction, updateBodyAction, updateMemberAction } from "@/features/club/members.actions";
import { ADULT_AGE } from "@/features/members/member-rules";
import { HEARD_FROM, HEARD_FROM_LABELS } from "@/features/members/heard-from";
import { sellPackageAction } from "@/features/club/billing.actions";
import { invoiceTotals, MAX_START_DAYS_AHEAD, packageEndsOn } from "@/features/billing/billing-rules";
import { buttonClass } from "@/components/app/buttons";
import { formatDate } from "@/lib/format";
import { addDaysToDateString } from "@/lib/time";

export const METHOD_OPTIONS: Record<string, string> = { cash: "Cash", upi: "UPI", card: "Card", bank_transfer: "Bank transfer", other: "Other" };
const SEX_OPTIONS = [
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
  { value: "other", label: "Other" },
];

export function AddMemberDialog({
  ageRequired,
  weightRequired,
  noticeText,
  defaultMobile,
  variant = "primary",
  askHeardFrom = true,
}: {
  ageRequired: boolean;
  weightRequired: boolean;
  /** The club asks "How did you hear about us?" (Settings → Registration). */
  askHeardFrom?: boolean;
  /** The club's privacy notice, read to (or by) the member before they agree. */
  noticeText: string;
  /** Pre-filled from a search that found nobody. */
  defaultMobile?: string;
  variant?: "primary" | "secondary";
}) {
  const router = useRouter();
  const [age, setAge] = useState("");
  const [heardFrom, setHeardFrom] = useState("");
  const minor = /^\d{1,3}$/.test(age.trim()) && Number(age) < ADULT_AGE;
  return (
    <FormDialog
      trigger={
        <>
          <UserPlus className="h-4 w-4" /> {defaultMobile ? "Add as a new member" : "Add member"}
        </>
      }
      title="Add a member"
      description="For someone registering at the desk. Members can also register themselves by scanning the club QR code."
      variant={variant}
      wide
      onClosed={() => {
        setAge("");
        setHeardFrom("");
      }}
    >
      {(close) => (
        <ActionForm
          action={addMemberAction}
          refresh={false}
          successMessage="Member added"
          onSuccess={(data) => {
            close();
            router.push(`/members/${data.id}?renew=1`);
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" name="fullName" required>
              <TextInput name="fullName" autoComplete="off" maxLength={100} autoFocus />
            </Field>
            <Field label="Mobile number" name="mobile" required hint="Collected for contact. It is not verified.">
              <TextInput name="mobile" inputMode="tel" autoComplete="off" defaultValue={defaultMobile} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Age" name="age" required={ageRequired}>
              <TextInput name="age" inputMode="numeric" value={age} onChange={(e) => setAge(e.target.value)} />
            </Field>
            <Field label="Weight (kg)" name="weightKg" required={weightRequired}>
              <TextInput name="weightKg" inputMode="decimal" />
            </Field>
            <Field label="Height (cm)" name="heightCm">
              <TextInput name="heightCm" inputMode="decimal" />
            </Field>
          </div>
          {minor && (
            <div className="grid gap-4 rounded-2xl border border-amber-200 bg-amber-50/60 p-4 sm:grid-cols-2 dark:border-amber-900 dark:bg-amber-950/20">
              <p className="text-sm text-amber-800 sm:col-span-2 dark:text-amber-300">Under 18: a parent or guardian must agree to the notice below and give their details.</p>
              <Field label="Parent or guardian's name" name="guardianName" required>
                <TextInput name="guardianName" maxLength={100} />
              </Field>
              <Field label="Parent or guardian's mobile" name="guardianMobile" required>
                <TextInput name="guardianMobile" inputMode="tel" />
              </Field>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Sex" name="sex">
              <SelectInput name="sex" options={SEX_OPTIONS} placeholder="Not given" />
            </Field>
            <Field label="Email" name="email">
              <TextInput name="email" type="email" autoComplete="off" />
            </Field>
          </div>
          {askHeardFrom && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="How did they hear about us?" name="heardFrom" required>
                <SelectInput name="heardFrom" value={heardFrom} onChange={(e) => setHeardFrom(e.target.value)} options={HEARD_FROM.map((k) => ({ value: k, label: HEARD_FROM_LABELS[k].en }))} placeholder="Choose one" required />
              </Field>
              {heardFrom === "friend" && (
                <Field label="Who referred them?" name="referredBy" hint="The member's name or ID.">
                  <TextInput name="referredBy" maxLength={200} />
                </Field>
              )}
            </div>
          )}
          <div className="space-y-2">
            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">Privacy notice</p>
            <div className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400">{noticeText}</div>
            <CheckboxCard name="consent" value="on" label={minor ? "The parent or guardian has read this notice and agrees" : "The member has read this notice and agrees"} description="Their agreement is recorded with today's date and your name." />
          </div>
          <div className="flex justify-end">
            <SubmitButton>Add member</SubmitButton>
          </div>
        </ActionForm>
      )}
    </FormDialog>
  );
}

export type EditableMember = {
  id: string;
  fullName: string;
  mobile: string;
  email: string | null;
  sex: string | null;
  dateOfBirth: string | null;
  age: number | null;
  heightCm: string | null;
  notes: string | null;
};

export function EditMemberDialog({ member, canMobile, canBody }: { member: EditableMember; canMobile: boolean; canBody: boolean }) {
  return (
    <FormDialog trigger="Edit details" title="Edit member" variant="secondary" size="sm" wide>
      {(close) => (
        <ActionForm action={updateMemberAction} successMessage="Saved" onSuccess={close}>
          <input type="hidden" name="memberId" value={member.id} />
          {!canMobile && <input type="hidden" name="mobile" value={member.mobile} />}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" name="fullName" required>
              <TextInput name="fullName" defaultValue={member.fullName} maxLength={100} />
            </Field>
            <Field label="Mobile number" name="mobile" required hint={canMobile ? "Changing it signs out any phone that remembers this member." : "A Club Manager can change the number."}>
              <TextInput name={canMobile ? "mobile" : "mobileShown"} defaultValue={member.mobile} inputMode="tel" disabled={!canMobile} />
            </Field>
            <Field label="Email" name="email">
              <TextInput name="email" type="email" defaultValue={member.email ?? ""} />
            </Field>
            <Field label="Sex" name="sex">
              <SelectInput name="sex" options={SEX_OPTIONS} placeholder="Not given" defaultValue={member.sex ?? ""} />
            </Field>
            {canBody && (
              <>
                <Field label="Date of birth" name="dateOfBirth" hint="If known, used instead of the age.">
                  <TextInput name="dateOfBirth" type="date" defaultValue={member.dateOfBirth ?? ""} />
                </Field>
                <Field label="Age today" name="age">
                  <TextInput name="age" inputMode="numeric" defaultValue={member.age ?? ""} />
                </Field>
                <Field label="Height (cm)" name="heightCm">
                  <TextInput name="heightCm" inputMode="decimal" defaultValue={member.heightCm ? Number(member.heightCm) : ""} />
                </Field>
              </>
            )}
          </div>
          <Field label="Notes" name="notes" hint="Visible to club staff only.">
            <TextArea name="notes" defaultValue={member.notes ?? ""} maxLength={2000} />
          </Field>
          <div className="flex justify-end">
            <SubmitButton>Save</SubmitButton>
          </div>
        </ActionForm>
      )}
    </FormDialog>
  );
}

/** Age, height and weight on their own (UI-12): a coach can keep them current. */
export function BodyDialog({ member }: { member: { id: string; age: number | null; heightCm: string | null; weightKg: string | null } }) {
  return (
    <FormDialog trigger="Update weight" title="Age, height and weight" variant="ghost" size="sm">
      {(close) => (
        <ActionForm action={updateBodyAction} successMessage="Saved" onSuccess={close}>
          <input type="hidden" name="memberId" value={member.id} />
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Age today" name="age">
              <TextInput name="age" inputMode="numeric" defaultValue={member.age ?? ""} />
            </Field>
            <Field label="Height (cm)" name="heightCm">
              <TextInput name="heightCm" inputMode="decimal" defaultValue={member.heightCm ? Number(member.heightCm) : ""} />
            </Field>
            <Field label="Weight (kg)" name="weightKg">
              <TextInput name="weightKg" inputMode="decimal" defaultValue={member.weightKg ? Number(member.weightKg) : ""} autoFocus />
            </Field>
          </div>
          <div className="flex justify-end">
            <SubmitButton>Save</SubmitButton>
          </div>
        </ActionForm>
      )}
    </FormDialog>
  );
}

/** Amount, method and reference for a payment taken now (all optional together). */
export function PaymentFields({ methods, referenceRequired, defaultAmount, amountName = "payNow", required = false }: { methods: string[]; referenceRequired: boolean; defaultAmount?: string; amountName?: string; required?: boolean }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Field label={required ? "Amount" : "Paid now"} name={amountName} required={required} hint={required ? undefined : "Leave empty to keep it as a due."}>
        <TextInput name={amountName} inputMode="decimal" defaultValue={defaultAmount} />
      </Field>
      <MethodFields methods={methods} referenceRequired={referenceRequired} />
    </div>
  );
}

export type PlanOption = { id: string; name: string; price: string; paidVisits: number; freeVisits: number; validityDays: number };

/** A date-only string for display: "12 Dec 2026". */
const day = (d: string) => formatDate(d, "UTC");

type PayMode = "full" | "part" | "later";

/** What happened to "check in now" after a sale (see sellPackageAction). */
const CHECK_IN_NOTE: Record<string, string> = {
  yes: "Checked in: today's visit uses this package.",
  starts_later: "Not checked in: the package starts on a later day.",
  done_today: "Not checked in: today's visit is already complete.",
  inside: "",
};

export function SellPackageDialog({
  memberId,
  plans,
  methods,
  referenceRequired,
  currencySymbol,
  today,
  defaultStart,
  runningEndsOn,
  tax,
  label = "Sell package",
  discountLimit,
  canDiscountAbove,
  dueDays,
  defaultOpen = false,
  canCheckInNow = false,
  checkInDefault = false,
  coversToday = false,
  backHref,
}: {
  memberId: string;
  plans: PlanOption[];
  methods: string[];
  referenceRequired: boolean;
  currencySymbol: string;
  /** The club's today (YYYY-MM-DD). */
  today: string;
  /** Today, or the day after the running package ends when the club's renewal rule says so. */
  defaultStart: string;
  /** Last day of the package the member is using today, if any. */
  runningEndsOn: string | null;
  /** The club's GST rules, so the total shown is the invoice's. */
  tax: { enabled: boolean; rate: number; inclusive: boolean };
  label?: string;
  /** Discount this staff member may give, in percent of the price. */
  discountLimit: number;
  canDiscountAbove: boolean;
  /** The club's "balance due within N days" (pre-fills the due date). */
  dueDays: number;
  /** Open straight away (from a Renew link). */
  defaultOpen?: boolean;
  /** Offer "Check in now": the member is not inside and has not visited today. */
  canCheckInNow?: boolean;
  /** Tick "Check in now" from the start (a new member buying at the desk). */
  checkInDefault?: boolean;
  /** Today's visit is waiting to be billed: the package will cover it. */
  coversToday?: boolean;
  /** Where reception came from (the Attendance page): offered after the sale. */
  backHref?: string;
}) {
  const [planId, setPlanId] = useState(plans[0]?.id ?? "");
  const [discount, setDiscount] = useState("");
  const [startsOn, setStartsOn] = useState(defaultStart);
  const [mode, setMode] = useState<PayMode>("full");
  const [partAmount, setPartAmount] = useState("");
  const [sold, setSold] = useState<{ invoiceId: string; number: string; balance: string; coveredVisits: number; checkedIn: string | null } | null>(null);
  const plan = plans.find((p) => p.id === planId);

  const discountOk = /^\d{0,8}(\.\d{0,2})?$/.test(discount.trim()) && (Number(discount) || 0) <= Number(plan?.price ?? 0);
  const totals = plan ? invoiceTotals({ price: plan.price, discount: discountOk ? discount.trim() || "0" : "0", taxEnabled: tax.enabled, taxRate: tax.rate, taxInclusive: tax.inclusive }) : null;
  const total = totals?.total ?? "0.00";
  const payingNow = mode === "full" ? total : mode === "part" ? (/^\d{1,8}(\.\d{1,2})?$/.test(partAmount.trim()) ? partAmount.trim() : "0") : "0";
  const balance = Math.max(0, Number(total) - Number(payingNow));
  const money = (v: string | number) => `${currencySymbol}${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

  const validStart = /^\d{4}-\d{2}-\d{2}$/.test(startsOn);
  const endsOn = plan && validStart ? packageEndsOn(startsOn, plan.validityDays) : null;
  let startNote: string | undefined;
  if (validStart && endsOn) {
    startNote = `Valid ${day(startsOn)} to ${day(endsOn)}.`;
    if (endsOn < today) startNote = `Starting then, it would have ended on ${day(endsOn)}. Choose a later date.`;
    else if (runningEndsOn && startsOn <= runningEndsOn) {
      startNote +=
        startsOn <= today
          ? " The current package ends today; its unused visits move by the club's carry-over rule."
          : ` The current package ends on ${day(addDaysToDateString(startsOn, -1))}; its unused visits move by the club's carry-over rule.`;
    }
  }

  return (
    <FormDialog trigger={label} title={sold ? "Package sold" : "Sell a package"} description={sold ? undefined : "Choose the package, when it starts and how much is paid now. Anything not paid stays as a due."} wide defaultOpen={defaultOpen} onClosed={() => setSold(null)}>
      {(close) =>
        sold ? (
          <SaleDone
            invoiceId={sold.invoiceId}
            number={sold.number}
            note={[
              "The package is active now.",
              Number(sold.balance) > 0 ? `${money(sold.balance)} stays as a due on the member.` : "Paid in full.",
              sold.coveredVisits > 0 ? "Today's visit now uses this package (no single-visit bill)." : "",
              sold.checkedIn ? CHECK_IN_NOTE[sold.checkedIn] ?? "" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onDone={close}
            back={backHref ? { href: backHref, label: "Back to Attendance" } : undefined}
          />
        ) : (
          <ActionForm action={sellPackageAction} successMessage="Package sold" onSuccess={(r) => setSold(r)}>
            <input type="hidden" name="memberId" value={memberId} />
            <Field label="Package" name="planId" required>
              <SelectInput
                name="planId"
                value={planId}
                onChange={(e) => {
                  setPlanId(e.target.value);
                  setDiscount("");
                }}
                options={plans.map((p) => ({
                  value: p.id,
                  label: `${p.name} · ${currencySymbol}${Number(p.price)} · ${p.paidVisits}${p.freeVisits ? `+${p.freeVisits} free` : ""} visits · ${p.validityDays} days`,
                }))}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Starts on" name="startsOn" required hint={startNote} className="sm:col-span-3">
                <TextInput name="startsOn" type="date" required value={startsOn} max={addDaysToDateString(today, MAX_START_DAYS_AHEAD)} onChange={(e) => setStartsOn(e.target.value)} />
              </Field>
            </div>
            {plan && <DiscountField key={plan.id} price={plan.price} limitPercent={discountLimit} canAbove={canDiscountAbove} currencySymbol={currencySymbol} onAmount={setDiscount} />}

            <Field label="Payment" name="payMode">
              <ChoiceCards
                name="payMode"
                label="Payment"
                value={mode}
                onChange={setMode}
                options={[
                  { value: "full", label: "Pay in full", description: money(total) },
                  { value: "part", label: "Part payment", description: "The rest stays as a due" },
                  { value: "later", label: "Pay later", description: "All of it stays as a due" },
                ]}
              />
            </Field>

            {mode === "full" && <input type="hidden" name="payNow" value={total} />}
            {mode !== "later" && (
              <div className="grid gap-4 sm:grid-cols-3">
                {mode === "part" && (
                  <Field label="Paid now" name="payNow" required>
                    <TextInput name="payNow" inputMode="decimal" required value={partAmount} onChange={(e) => setPartAmount(e.target.value)} placeholder="0" />
                  </Field>
                )}
                <MethodFields methods={methods} referenceRequired={referenceRequired} />
              </div>
            )}
            {mode !== "full" && (
              <Field label="Balance due by" name="dueOn" hint="Optional. Shown on the dues list; overdue dues are flagged.">
                <TextInput name="dueOn" type="date" min={today} max={addDaysToDateString(today, 365)} defaultValue={dueDays > 0 ? addDaysToDateString(today, dueDays) : undefined} className="sm:w-56" />
              </Field>
            )}

            <div className="space-y-1.5 rounded-2xl bg-zinc-50 px-4 py-3 text-sm dark:bg-zinc-800/60">
              <div className="flex justify-between gap-4">
                <span className="text-zinc-600 dark:text-zinc-400">Total{Number(totals?.taxAmount ?? 0) > 0 ? ` (GST ${money(totals!.taxAmount)}${tax.inclusive ? " included" : ""})` : ""}</span>
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">{money(total)}</span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-zinc-600 dark:text-zinc-400">Paying now</span>
                <span className="text-zinc-900 dark:text-zinc-100">{money(payingNow)}</span>
              </div>
              <div className="flex justify-between gap-4 border-t border-zinc-200 pt-1.5 dark:border-zinc-700">
                <span className="font-medium text-zinc-700 dark:text-zinc-300">Balance due</span>
                <span className={balance > 0 ? "text-lg font-semibold text-amber-700 dark:text-amber-400" : "text-lg font-semibold text-zinc-900 dark:text-zinc-100"}>{money(balance)}</span>
              </div>
              <p className="pt-1 text-xs text-zinc-500">The package is active as soon as it is sold, whatever is paid now.</p>
            </div>
            {coversToday && <p className="rounded-xl bg-(--accent-soft) px-4 py-2 text-sm text-(--accent-text)">Today&apos;s visit, waiting to be billed, will use this package instead.</p>}
            {canCheckInNow && (
              <CheckboxCard
                name="checkInNow"
                value="on"
                defaultChecked={checkInDefault}
                label="Check in now"
                description={startsOn > today ? "Only works when the package starts today." : "Today's visit uses 1 visit of this package."}
              />
            )}
            <div className="flex justify-end">
              <SubmitButton>Sell package</SubmitButton>
            </div>
          </ActionForm>
        )
      }
    </FormDialog>
  );
}

/**
 * Discount as an amount or a percent of the price (BL-6): shows the result
 * live, asks for a reason once a discount is typed, and is hidden when the
 * member's staff cannot give any. Posts `discount` (an amount) and `discountReason`.
 */
export function DiscountField({
  price,
  limitPercent,
  canAbove,
  currencySymbol,
  onAmount,
}: {
  /** The price the discount comes off (before tax). */
  price: string;
  /** The most this staff member may give without approval, in percent. */
  limitPercent: number;
  /** May go above the limit (billing:discount). */
  canAbove: boolean;
  currencySymbol: string;
  onAmount: (amount: string) => void;
}) {
  const [mode, setMode] = useState<"amount" | "percent">("amount");
  const [raw, setRaw] = useState("");
  if (limitPercent <= 0 && !canAbove) return null;
  const base = Number(price) || 0;
  const valid = /^\d{0,8}(\.\d{0,2})?$/.test(raw.trim());
  const n = valid ? Number(raw.trim() || 0) : NaN;
  const amount = Number.isFinite(n) ? (mode === "percent" ? Math.round(base * Math.min(n, 100)) / 100 : Math.min(n, base)) : 0;
  const percent = base > 0 ? (amount / base) * 100 : 0;
  const over = !canAbove && percent > limitPercent + 1e-9;
  const amountText = amount > 0 ? amount.toFixed(2) : "";
  const change = (value: string, nextMode = mode) => {
    setRaw(value);
    const v = Number(value.trim() || 0);
    const a = Number.isFinite(v) ? (nextMode === "percent" ? Math.round(base * Math.min(v, 100)) / 100 : Math.min(v, base)) : 0;
    onAmount(a > 0 ? a.toFixed(2) : "");
  };
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field
        label="Discount"
        name="discount"
        hint={
          amount > 0
            ? `${currencySymbol}${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })} off (${percent.toFixed(1)}%).${over ? ` Above your ${limitPercent}% limit.` : ""}`
            : canAbove
              ? "Any discount needs a reason."
              : `Up to ${limitPercent}% with a reason.`
        }
      >
        <div className="flex gap-2">
          <div role="radiogroup" aria-label="Discount as" className="flex shrink-0 overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-700">
            {(["amount", "percent"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => {
                  setMode(m);
                  change(raw, m);
                }}
                className={mode === m ? "bg-(--accent-soft) px-3 text-sm font-semibold text-(--accent-text)" : "px-3 text-sm text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-800"}
              >
                {m === "amount" ? currencySymbol : "%"}
              </button>
            ))}
          </div>
          <TextInput name="discountInput" inputMode="decimal" value={raw} onChange={(e) => change(e.target.value)} aria-label={mode === "amount" ? "Discount amount" : "Discount percent"} />
          <input type="hidden" name="discount" value={amountText} />
        </div>
      </Field>
      <Field label="Discount reason" name="discountReason" required={amount > 0}>
        <TextInput name="discountReason" maxLength={200} required={amount > 0} />
      </Field>
    </div>
  );
}

/** Method and reference for a payment (the amount is asked for separately). */
export function MethodFields({ methods, referenceRequired }: { methods: string[]; referenceRequired: boolean }) {
  const [method, setMethod] = useState(methods[0] ?? "cash");
  return (
    <>
      <Field label="Method" name="method">
        <SelectInput name="method" value={method} onChange={(e) => setMethod(e.target.value)} options={methods.map((m) => ({ value: m, label: METHOD_OPTIONS[m] ?? m }))} />
      </Field>
      <Field label="Reference" name="reference" required={referenceRequired && method !== "cash"} hint={method === "cash" ? undefined : "UPI or card reference."}>
        <TextInput name="reference" maxLength={80} />
      </Field>
    </>
  );
}

/** After a sale or a billed visit: print the invoice now, or open it. */
export function SaleDone({ invoiceId, number, note, onDone, back }: { invoiceId: string; number: string; note?: string; onDone: () => void; back?: { href: string; label: string } }) {
  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
        <p>
          Invoice <span className="font-mono font-semibold">{number}</span> issued. {note}
        </p>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Link href={`/billing/${invoiceId}`} className={buttonClass("secondary", "md")} onClick={onDone}>
          Open invoice
        </Link>
        <a href={`/print/invoice/${invoiceId}?auto=1`} target="_blank" rel="noopener" className={buttonClass("primary", "md")}>
          <Printer className="h-4 w-4" /> Print invoice
        </a>
        {back ? (
          <Link href={back.href} className={buttonClass("ghost", "md")} onClick={onDone}>
            {back.label}
          </Link>
        ) : (
          <button type="button" onClick={onDone} className={buttonClass("ghost", "md")}>
            Done
          </button>
        )}
      </div>
    </div>
  );
}
