"use client";

import { FormDialog } from "@/components/app/dialogs";
import { ActionForm, Field, SelectInput, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import { billVisitAction, recordPaymentAction, refundPaymentAction } from "@/features/club/billing.actions";
import { METHOD_OPTIONS, PaymentFields } from "../members/MemberForms";

export function BillVisitDialog({ visitId, memberName, price, methods, referenceRequired }: { visitId: string; memberName: string; price: string; methods: string[]; referenceRequired: boolean }) {
  return (
    <FormDialog trigger="Bill visit" title={`Bill ${memberName}'s visit`} description={`A single visit at the club's price (${price}). Tax is added by the club's rule.`} size="sm">
      {(close) => (
        <ActionForm action={billVisitAction} successMessage="Visit billed" onSuccess={close}>
          <input type="hidden" name="visitId" value={visitId} />
          <PaymentFields methods={methods} referenceRequired={referenceRequired} defaultAmount={price} />
          <div className="flex justify-end">
            <SubmitButton>Create invoice</SubmitButton>
          </div>
        </ActionForm>
      )}
    </FormDialog>
  );
}

export function RecordPaymentDialog({ invoiceId, due, methods, referenceRequired }: { invoiceId: string; due: string; methods: string[]; referenceRequired: boolean }) {
  return (
    <FormDialog trigger="Record payment" title="Record a payment" description={`${due} is due on this invoice.`} size="md">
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

export function RefundDialog({ invoiceId, paid, methods }: { invoiceId: string; paid: string; methods: string[] }) {
  return (
    <FormDialog trigger="Refund" title="Record a refund" description={`Up to ${paid} was paid on this invoice. The refund is recorded; hand the money back separately.`} variant="danger-outline" size="sm">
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
          <Field label="Reason" name="reason" required>
            <TextArea name="reason" maxLength={300} />
          </Field>
          <div className="flex justify-end">
            <SubmitButton variant="danger">Record refund</SubmitButton>
          </div>
        </ActionForm>
      )}
    </FormDialog>
  );
}
