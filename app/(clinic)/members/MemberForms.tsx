"use client";

// Member forms for reception: add a walk-in, edit details, sell a package,
// and payment fields shared with the billing screens.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { UserPlus } from "lucide-react";
import { FormDialog } from "@/components/app/dialogs";
import { ActionForm, Field, SelectInput, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import { addMemberAction, updateMemberAction } from "@/features/club/members.actions";
import { sellPackageAction } from "@/features/club/billing.actions";
import { MAX_START_DAYS_AHEAD, packageEndsOn } from "@/features/billing/billing-rules";
import { formatDate } from "@/lib/format";
import { addDaysToDateString } from "@/lib/time";

export const METHOD_OPTIONS: Record<string, string> = { cash: "Cash", upi: "UPI", card: "Card", bank_transfer: "Bank transfer", other: "Other" };
const SEX_OPTIONS = [
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
  { value: "other", label: "Other" },
];

export function AddMemberDialog({ ageRequired, weightRequired }: { ageRequired: boolean; weightRequired: boolean }) {
  const router = useRouter();
  return (
    <FormDialog
      trigger={
        <>
          <UserPlus className="h-4 w-4" /> Add member
        </>
      }
      title="Add a member"
      description="For someone registering at the desk. Members can also register themselves by scanning the club QR code."
    >
      {(close) => (
        <ActionForm
          action={addMemberAction}
          refresh={false}
          successMessage="Member added"
          onSuccess={(data) => {
            close();
            router.push(`/members/${data.id}`);
          }}
        >
          <Field label="Full name" name="fullName" required>
            <TextInput name="fullName" autoComplete="off" maxLength={100} autoFocus />
          </Field>
          <Field label="Mobile number" name="mobile" required hint="Collected for contact. It is not verified.">
            <TextInput name="mobile" inputMode="tel" autoComplete="off" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Age" name="age" required={ageRequired}>
              <TextInput name="age" inputMode="numeric" />
            </Field>
            <Field label="Weight (kg)" name="weightKg" required={weightRequired}>
              <TextInput name="weightKg" inputMode="decimal" />
            </Field>
            <Field label="Height (cm)" name="heightCm">
              <TextInput name="heightCm" inputMode="decimal" />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Sex" name="sex">
              <SelectInput name="sex" options={SEX_OPTIONS} placeholder="Not given" />
            </Field>
            <Field label="Email" name="email">
              <TextInput name="email" type="email" autoComplete="off" />
            </Field>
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
  status: string;
};

export function EditMemberDialog({ member }: { member: EditableMember }) {
  return (
    <FormDialog trigger="Edit details" title="Edit member" variant="secondary" size="sm" wide>
      {(close) => (
        <ActionForm action={updateMemberAction} successMessage="Saved" onSuccess={close}>
          <input type="hidden" name="memberId" value={member.id} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" name="fullName" required>
              <TextInput name="fullName" defaultValue={member.fullName} maxLength={100} />
            </Field>
            <Field label="Mobile number" name="mobile" required hint="Changing it signs out any phone that remembers this member.">
              <TextInput name="mobile" defaultValue={member.mobile} inputMode="tel" />
            </Field>
            <Field label="Email" name="email">
              <TextInput name="email" type="email" defaultValue={member.email ?? ""} />
            </Field>
            <Field label="Sex" name="sex">
              <SelectInput name="sex" options={SEX_OPTIONS} placeholder="Not given" defaultValue={member.sex ?? ""} />
            </Field>
            <Field label="Date of birth" name="dateOfBirth" hint="If known, used instead of the age.">
              <TextInput name="dateOfBirth" type="date" defaultValue={member.dateOfBirth ?? ""} />
            </Field>
            <Field label="Age today" name="age">
              <TextInput name="age" inputMode="numeric" defaultValue={member.age ?? ""} />
            </Field>
            <Field label="Height (cm)" name="heightCm">
              <TextInput name="heightCm" inputMode="decimal" defaultValue={member.heightCm ? Number(member.heightCm) : ""} />
            </Field>
            <Field label="Status" name="status" required hint="Inactive or blocked members cannot check in.">
              <SelectInput
                name="status"
                defaultValue={member.status}
                options={[
                  { value: "active", label: "Active" },
                  { value: "inactive", label: "Inactive" },
                  { value: "blocked", label: "Blocked" },
                ]}
              />
            </Field>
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

/** Amount, method and reference for a payment taken now (all optional together). */
export function PaymentFields({ methods, referenceRequired, defaultAmount, amountName = "payNow", required = false }: { methods: string[]; referenceRequired: boolean; defaultAmount?: string; amountName?: string; required?: boolean }) {
  const [method, setMethod] = useState(methods[0] ?? "cash");
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Field label={required ? "Amount" : "Paid now"} name={amountName} required={required} hint={required ? undefined : "Leave empty to pay later."}>
        <TextInput name={amountName} inputMode="decimal" defaultValue={defaultAmount} />
      </Field>
      <Field label="Method" name="method">
        <SelectInput name="method" value={method} onChange={(e) => setMethod(e.target.value)} options={methods.map((m) => ({ value: m, label: METHOD_OPTIONS[m] ?? m }))} />
      </Field>
      <Field label="Reference" name="reference" required={referenceRequired && method !== "cash"} hint={method === "cash" ? undefined : "UPI or card reference."}>
        <TextInput name="reference" maxLength={80} />
      </Field>
    </div>
  );
}

export type PlanOption = { id: string; name: string; price: string; paidVisits: number; freeVisits: number; validityDays: number };

/** A date-only string for display: "12 Dec 2026". */
const day = (d: string) => formatDate(d, "UTC");

export function SellPackageDialog({
  memberId,
  plans,
  methods,
  referenceRequired,
  currencySymbol,
  discountNote,
  today,
  defaultStart,
  runningEndsOn,
  label = "Sell package",
}: {
  memberId: string;
  plans: PlanOption[];
  methods: string[];
  referenceRequired: boolean;
  currencySymbol: string;
  discountNote: string;
  /** The club's today (YYYY-MM-DD). */
  today: string;
  /** Today, or the day after the running package ends when the club's renewal rule says so. */
  defaultStart: string;
  /** Last day of the package the member is using today, if any. */
  runningEndsOn: string | null;
  label?: string;
}) {
  const [planId, setPlanId] = useState(plans[0]?.id ?? "");
  const [discount, setDiscount] = useState("");
  const [startsOn, setStartsOn] = useState(defaultStart);
  const plan = plans.find((p) => p.id === planId);
  const total = plan ? Math.max(0, Number(plan.price) - (Number(discount) || 0)) : 0;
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
    <FormDialog trigger={label} title="Sell a package" description="Valid from the start date you choose. It can be used once it is paid, by the club's rule." wide>
      {(close) => (
        <ActionForm action={sellPackageAction} successMessage="Package sold" onSuccess={close}>
          <input type="hidden" name="memberId" value={memberId} />
          <Field label="Package" name="planId" required>
            <SelectInput
              name="planId"
              value={planId}
              onChange={(e) => setPlanId(e.target.value)}
              options={plans.map((p) => ({
                value: p.id,
                label: `${p.name} · ${currencySymbol}${Number(p.price)} · ${p.paidVisits}${p.freeVisits ? `+${p.freeVisits} free` : ""} visits · ${p.validityDays} days`,
              }))}
            />
          </Field>
          <Field label="Starts on" name="startsOn" required hint={startNote}>
            <TextInput name="startsOn" type="date" required value={startsOn} max={addDaysToDateString(today, MAX_START_DAYS_AHEAD)} onChange={(e) => setStartsOn(e.target.value)} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Discount" name="discount" hint={discountNote}>
              <TextInput name="discount" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} />
            </Field>
            <Field label="Discount reason" name="discountReason">
              <TextInput name="discountReason" maxLength={200} />
            </Field>
          </div>
          <PaymentFields methods={methods} referenceRequired={referenceRequired} defaultAmount={plan ? String(total) : undefined} key={`${planId}-${total}`} />
          <div className="flex items-center justify-between gap-4 rounded-2xl bg-zinc-50 px-4 py-3 text-sm dark:bg-zinc-800/60">
            <span className="text-zinc-600 dark:text-zinc-400">Total (before tax, if any)</span>
            <span className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
              {currencySymbol}
              {total.toLocaleString()}
            </span>
          </div>
          <div className="flex justify-end">
            <SubmitButton>Sell package</SubmitButton>
          </div>
        </ActionForm>
      )}
    </FormDialog>
  );
}
