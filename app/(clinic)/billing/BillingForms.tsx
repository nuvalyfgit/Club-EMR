"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FormDialog } from "@/components/app/dialogs";
import { ActionForm, ChoiceCards, Field, SelectInput, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import type { ButtonSize, ButtonVariant } from "@/components/app/buttons";
import { billVisitAction, collectDuesAction, recordPaymentAction, refundPaymentAction } from "@/features/club/billing.actions";
import { invoiceTotals } from "@/features/billing/billing-rules";
import { addDaysToDateString } from "@/lib/time";
import { DiscountField, METHOD_OPTIONS, MethodFields, PaymentFields } from "../members/MemberForms";

export type TaxRule = { enabled: boolean; rate: number; inclusive: boolean };

/**
 * Bills a single visit: the club's price with GST as the invoice will have it
 * (BL-5), an optional discount within the staff member's limit (BL-16), and
 * the due date for anything not paid now (BL-7).
 */
export function BillVisitDialog({
  visitId,
  memberName,
  price,
  currencySymbol,
  tax,
  methods,
  referenceRequired,
  discountLimit,
  canDiscountAbove,
  today,
  dueDays,
  trigger = "Bill visit",
  variant = "primary",
  size = "sm",
  defaultOpen = false,
}: {
  visitId: string;
  memberName: string;
  /** The club's single-visit price (before tax when GST is added on top). */
  price: string;
  currencySymbol: string;
  tax: TaxRule;
  methods: string[];
  referenceRequired: boolean;
  discountLimit: number;
  canDiscountAbove: boolean;
  today: string;
  dueDays: number;
  trigger?: React.ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  defaultOpen?: boolean;
}) {
  const router = useRouter();
  const [discount, setDiscount] = useState("");
  const [mode, setMode] = useState<"full" | "part" | "later">("full");
  const totals = invoiceTotals({ price, discount: discount || "0", taxEnabled: tax.enabled, taxRate: tax.rate, taxInclusive: tax.inclusive });
  const money = (v: string | number) => `${currencySymbol}${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  return (
    <FormDialog
      trigger={trigger}
      title={`Bill ${memberName}'s visit`}
      description="A single visit at the club's price. Anything not paid now stays as a due."
      variant={variant}
      size={size}
      wide
      defaultOpen={defaultOpen}
      onClosed={() => {
        setDiscount("");
        setMode("full");
      }}
    >
      {() => (
        // The visit leaves the to-bill lists once billed, so go to its invoice (with Print now).
        <ActionForm action={billVisitAction} successMessage="Visit billed" refresh={false} onSuccess={(r) => router.push(`/billing/${r.invoiceId}`)}>
          <input type="hidden" name="visitId" value={visitId} />
          <DiscountField price={price} limitPercent={discountLimit} canAbove={canDiscountAbove} currencySymbol={currencySymbol} onAmount={setDiscount} />
          <Field label="Payment" name="payMode">
            <ChoiceCards
              name="payMode"
              label="Payment"
              value={mode}
              onChange={setMode}
              options={[
                { value: "full", label: "Pay in full", description: money(totals.total) },
                { value: "part", label: "Part payment", description: "The rest stays as a due" },
                { value: "later", label: "Pay later", description: "All of it stays as a due" },
              ]}
            />
          </Field>
          {mode === "full" && <input type="hidden" name="payNow" value={totals.total} />}
          {mode !== "later" && (
            <div className="grid gap-4 sm:grid-cols-3">
              {mode === "part" && (
                <Field label="Paid now" name="payNow" required>
                  <TextInput name="payNow" inputMode="decimal" required />
                </Field>
              )}
              <MethodFields methods={methods} referenceRequired={referenceRequired} />
            </div>
          )}
          {mode !== "full" && (
            <Field label="Balance due by" name="dueOn" hint="Shown on the dues list; overdue dues are flagged.">
              <TextInput name="dueOn" type="date" min={today} max={addDaysToDateString(today, 365)} defaultValue={dueDays > 0 ? addDaysToDateString(today, dueDays) : undefined} className="sm:w-56" />
            </Field>
          )}
          <div className="flex justify-between gap-4 rounded-2xl bg-zinc-50 px-4 py-3 text-sm dark:bg-zinc-800/60">
            <span className="text-zinc-600 dark:text-zinc-400">
              Total{Number(totals.taxAmount) > 0 ? ` (GST ${money(totals.taxAmount)}${tax.inclusive ? " included" : " added"})` : ""}
            </span>
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">{money(totals.total)}</span>
          </div>
          <div className="flex justify-end">
            <SubmitButton>Create invoice</SubmitButton>
          </div>
        </ActionForm>
      )}
    </FormDialog>
  );
}

export function RecordPaymentDialog({ invoiceId, due, methods, referenceRequired, trigger = "Record payment", size = "md" }: { invoiceId: string; due: string; methods: string[]; referenceRequired: boolean; trigger?: string; size?: "sm" | "md" }) {
  return (
    <FormDialog trigger={trigger} title="Record a payment" description={`${due} is due on this invoice. A part payment leaves the rest as a due.`} size={size}>
      {(close) => (
        <ActionForm action={recordPaymentAction} successMessage="Payment recorded" onSuccess={close}>
          <input type="hidden" name="invoiceId" value={invoiceId} />
          <PaymentFields methods={methods} referenceRequired={referenceRequired} defaultAmount={due.replace(/[^\d.]/g, "")} amountName="amount" required />
          <Field label="Note" name="note">
            <TextInput name="note" maxLength={200} />
          </Field>
          <div className="flex justify-end">
            <SubmitButton>Record payment</SubmitButton>
          </div>
        </ActionForm>
      )}
    </FormDialog>
  );
}

/** One payment against all of a member's dues, oldest first (BL-10, BP-2). */
export function CollectDuesDialog({
  memberId,
  memberName,
  total,
  totalText,
  methods,
  referenceRequired,
  trigger,
  variant = "primary",
  size = "sm",
}: {
  memberId: string;
  memberName: string;
  /** Decimal string. */
  total: string;
  totalText: string;
  methods: string[];
  referenceRequired: boolean;
  trigger?: React.ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <FormDialog trigger={trigger ?? `Collect ${totalText}`} title={`Collect dues: ${memberName}`} description={`${totalText} is owed in all. The oldest invoice is paid first; a smaller amount leaves the rest owed.`} variant={variant} size={size}>
      {(close) => (
        <ActionForm action={collectDuesAction} successMessage="Payment recorded" onSuccess={close}>
          <input type="hidden" name="memberId" value={memberId} />
          <PaymentFields methods={methods} referenceRequired={referenceRequired} defaultAmount={total} amountName="amount" required />
          <Field label="Note" name="note">
            <TextInput name="note" maxLength={200} />
          </Field>
          <div className="flex justify-end">
            <SubmitButton>Record payment</SubmitButton>
          </div>
        </ActionForm>
      )}
    </FormDialog>
  );
}

export function RefundDialog({ invoiceId, paid, methods }: { invoiceId: string; paid: string; methods: string[] }) {
  const [afterwards, setAfterwards] = useState<"close" | "owed">("close");
  return (
    <FormDialog trigger="Refund" title="Record a refund" description={`Up to ${paid} was paid on this invoice. The refund is recorded; hand the money back separately.`} variant="danger-outline" size="sm" onClosed={() => setAfterwards("close")}>
      {(close) => (
        <ActionForm action={refundPaymentAction} successMessage="Refund recorded" onSuccess={close}>
          <input type="hidden" name="invoiceId" value={invoiceId} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount" name="amount" required>
              <TextInput name="amount" inputMode="decimal" />
            </Field>
            <Field label="Refunded by" name="method" required>
              <SelectInput name="method" options={methods.map((m) => ({ value: m, label: METHOD_OPTIONS[m] ?? m }))} />
            </Field>
          </div>
          <Field label="After the refund" name="afterwards">
            <ChoiceCards
              name="afterwards"
              label="After the refund"
              value={afterwards}
              onChange={setAfterwards}
              options={[
                { value: "close", label: "Nothing more is owed", description: "Money given back for good. Not a due." },
                { value: "owed", label: "The member owes it again", description: "A payment recorded by mistake." },
              ]}
            />
          </Field>
          <Field label="Reason" name="reason" required>
            <TextArea name="reason" maxLength={300} />
          </Field>
          <p className="text-xs text-zinc-500">To end the package as well and remove its visits, cancel the package from the member&apos;s profile instead.</p>
          <div className="flex justify-end">
            <SubmitButton variant="danger">Record refund</SubmitButton>
          </div>
        </ActionForm>
      )}
    </FormDialog>
  );
}
