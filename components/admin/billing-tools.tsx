"use client";

import { ActionForm, Field, SelectInput, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import { FormDialog } from "@/components/app/dialogs";
import { ReasonDialog } from "@/components/app/reason-dialog";
import { adjustVisitsAction, adminRefundAction, adminVoidInvoiceAction } from "@/features/admin/org-admin.actions";

const METHODS = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "other", label: "Other" },
];

export function AdjustVisitsDialog({ clubId, subscriptionId }: { clubId: string; subscriptionId: string }) {
  return (
    <FormDialog trigger="Adjust visits" title="Adjust visits" description="Add visits (e.g. a goodwill visit) or remove ones given by mistake. Recorded with your name and reason." variant="secondary" size="sm">
      {(close) => (
        <ActionForm action={adjustVisitsAction} successMessage="Visits adjusted" onSuccess={close}>
          <input type="hidden" name="clubId" value={clubId} />
          <input type="hidden" name="subscriptionId" value={subscriptionId} />
          <Field label="Change" name="delta" required hint="Use a minus sign to remove, e.g. -1.">
            <TextInput name="delta" type="number" step={1} min={-100} max={100} required />
          </Field>
          <Field label="Reason" name="reason" required>
            <TextArea name="reason" rows={2} maxLength={300} required />
          </Field>
          <SubmitButton pendingLabel="Saving...">Save</SubmitButton>
        </ActionForm>
      )}
    </FormDialog>
  );
}

export function VoidInvoiceButton({ clubId, invoiceId, number }: { clubId: string; invoiceId: string; number: string }) {
  return (
    <ReasonDialog
      action={adminVoidInvoiceAction}
      hidden={{ clubId, invoiceId }}
      trigger="Void"
      title={`Void invoice ${number}?`}
      description="Only for an invoice with nothing paid. A package on it is cancelled if no visits were used. This cannot be undone."
      submitLabel="Void invoice"
      successMessage="Invoice voided"
      destructive
    />
  );
}

export function RefundDialog({ clubId, invoiceId, number, maxAmount }: { clubId: string; invoiceId: string; number: string; maxAmount: string }) {
  return (
    <FormDialog trigger="Refund" title={`Refund on ${number}`} description={`Up to ${maxAmount} was paid. The refund is recorded; nothing is deleted.`} variant="secondary" size="sm">
      {(close) => (
        <ActionForm action={adminRefundAction} successMessage="Refund recorded" onSuccess={close}>
          <input type="hidden" name="clubId" value={clubId} />
          <input type="hidden" name="invoiceId" value={invoiceId} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount" name="amount" required>
              <TextInput name="amount" inputMode="decimal" defaultValue={maxAmount} required />
            </Field>
            <Field label="Paid back by" name="method" required>
              <SelectInput name="method" options={METHODS} defaultValue="cash" />
            </Field>
          </div>
          <Field label="Reason" name="reason" required>
            <TextArea name="reason" rows={2} maxLength={300} required />
          </Field>
          <SubmitButton pendingLabel="Saving...">Record refund</SubmitButton>
        </ActionForm>
      )}
    </FormDialog>
  );
}
