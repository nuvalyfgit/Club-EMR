"use client";

import { useEffect, useState } from "react";
import { ActionForm, ChoiceCards, Field, SelectInput, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import { FormDialog } from "@/components/app/dialogs";
import { ReasonDialog } from "@/components/app/reason-dialog";
import { ActionMenu, type MenuEntry } from "@/components/app/action-menu";
import { formatMoney } from "@/lib/money";
import {
  adjustVisitsAction,
  adminCancelPackageAction,
  adminCancellationQuoteAction,
  adminChangeStartAction,
  adminEndFreezeAction,
  adminExtendPackageAction,
  adminFreezePackageAction,
  adminRefundAction,
  adminVoidInvoiceAction,
  adminWriteOffAction,
} from "@/features/admin/org-admin.actions";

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
  const [afterwards, setAfterwards] = useState<"close" | "owed">("close");
  return (
    <FormDialog trigger="Refund" title={`Refund on ${number}`} description={`Up to ${maxAmount} was paid. The refund is recorded; nothing is deleted.`} variant="secondary" size="sm" onClosed={() => setAfterwards("close")}>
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
            <TextArea name="reason" rows={2} maxLength={300} required />
          </Field>
          <SubmitButton pendingLabel="Saving...">Record refund</SubmitButton>
        </ActionForm>
      )}
    </FormDialog>
  );
}

export function WriteOffButton({ clubId, invoiceId, number, owed }: { clubId: string; invoiceId: string; number: string; owed: string }) {
  return (
    <ReasonDialog
      action={adminWriteOffAction}
      hidden={{ clubId, invoiceId }}
      trigger="Write off"
      title={`Write off ${owed} on ${number}?`}
      description="The member no longer owes it: it leaves the dues list. Payments already made stay. Recorded with your name and reason."
      submitLabel="Write off"
      successMessage="Written off"
      destructive
    />
  );
}

type PackageRef = { clubId: string; subscriptionId: string };
const hidden = (r: PackageRef) => (
  <>
    <input type="hidden" name="clubId" value={r.clubId} />
    <input type="hidden" name="subscriptionId" value={r.subscriptionId} />
  </>
);
const reasonField = (
  <Field label="Reason" name="reason" required>
    <TextArea name="reason" rows={2} maxLength={300} required />
  </Field>
);

function CancelStep({ r, close, canRefund, currency }: { r: PackageRef; close: () => void; canRefund: boolean; currency: string }) {
  const [quote, setQuote] = useState<{ paid: string; suggested: string; owed: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    adminCancellationQuoteAction({ clubId: r.clubId, subscriptionId: r.subscriptionId }).then((res) => {
      if (!live) return;
      if (res.ok) setQuote(res.data);
      else setError(res.error);
    });
    return () => {
      live = false;
    };
  }, [r.clubId, r.subscriptionId]);
  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!quote) return <p className="text-sm text-zinc-500">Working out the refund…</p>;
  return (
    <ActionForm action={adminCancelPackageAction} successMessage="Package cancelled" onSuccess={close}>
      {hidden(r)}
      <p className="rounded-xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
        Paid {formatMoney(quote.paid, currency)}. For the unused visits, a fair refund is {formatMoney(quote.suggested, currency)}.
        {quote.owed !== "0.00" && <> Still owed: {formatMoney(quote.owed, currency)}, written off when the package is cancelled.</>}
      </p>
      {canRefund ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Refund now" name="refundAmount" hint="Leave 0 for no refund.">
            <TextInput name="refundAmount" inputMode="decimal" defaultValue={quote.suggested} />
          </Field>
          <Field label="Paid back by" name="refundMethod">
            <SelectInput name="refundMethod" options={METHODS} defaultValue="cash" />
          </Field>
        </div>
      ) : (
        <p className="text-xs text-zinc-500">A refund needs the Finance permission; ask someone who has it to record one.</p>
      )}
      {reasonField}
      <p className="text-xs text-zinc-500">The remaining visits are removed. This cannot be undone.</p>
      <SubmitButton variant="danger" pendingLabel="Cancelling...">Cancel package</SubmitButton>
    </ActionForm>
  );
}

/** AD-11: a member's package from head office: hold, extend, move start, cancel. */
export function PackageMenu({
  clubId,
  subscriptionId,
  status,
  paused,
  started,
  today,
  canRefund,
  currency,
}: {
  clubId: string;
  subscriptionId: string;
  status: string;
  /** On hold now or later. */
  paused: boolean;
  started: boolean;
  today: string;
  canRefund: boolean;
  currency: string;
}) {
  const r = { clubId, subscriptionId };
  const live = status === "active" || status === "pending_payment";
  if (!live) return null;
  const entries: MenuEntry[] = [
    {
      key: "visits",
      label: "Adjust visits",
      description: "Add visits (e.g. a goodwill visit) or remove ones given by mistake.",
      unavailable: status === "active" ? undefined : "Only for a running package",
      render: (close) => (
        <ActionForm action={adjustVisitsAction} successMessage="Visits adjusted" onSuccess={close}>
          {hidden(r)}
          <Field label="Change" name="delta" required hint="Use a minus sign to remove, e.g. -1.">
            <TextInput name="delta" type="number" step={1} min={-100} max={100} required />
          </Field>
          {reasonField}
          <SubmitButton pendingLabel="Saving...">Save</SubmitButton>
        </ActionForm>
      ),
    },
    paused
      ? {
          key: "unfreeze",
          label: "End the hold",
          description: "Visits are allowed again from today; the end date moves back by the days not used.",
          render: (close) => (
            <ActionForm action={adminEndFreezeAction} successMessage="Hold ended" onSuccess={close}>
              {hidden(r)}
              <SubmitButton pendingLabel="Saving...">End the hold</SubmitButton>
            </ActionForm>
          ),
        }
      : {
          key: "freeze",
          label: "Put on hold",
          description: "No visits between these days (illness, travel). The end date moves later by the same number of days.",
          unavailable: status === "active" && started ? undefined : "Only for a running package",
          render: (close) => (
            <ActionForm action={adminFreezePackageAction} successMessage="Package on hold" onSuccess={close}>
              {hidden(r)}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="From" name="from" required>
                  <TextInput name="from" type="date" defaultValue={today} min={today} required />
                </Field>
                <Field label="Until" name="until" required>
                  <TextInput name="until" type="date" min={today} required />
                </Field>
              </div>
              {reasonField}
              <SubmitButton pendingLabel="Saving...">Put on hold</SubmitButton>
            </ActionForm>
          ),
        },
    {
      key: "extend",
      label: "Extend",
      description: "Adds days to the end date (a goodwill extension). Visits stay the same.",
      unavailable: status === "active" ? undefined : "Only for a running package",
      render: (close) => (
        <ActionForm action={adminExtendPackageAction} successMessage="Package extended" onSuccess={close}>
          {hidden(r)}
          <Field label="Days" name="days" required>
            <TextInput name="days" type="number" min={1} max={180} step={1} required />
          </Field>
          {reasonField}
          <SubmitButton pendingLabel="Saving...">Extend</SubmitButton>
        </ActionForm>
      ),
    },
    {
      key: "start",
      label: "Change start date",
      description: "Moves the whole package; the end date moves with it.",
      render: (close) => (
        <ActionForm action={adminChangeStartAction} successMessage="Start date changed" onSuccess={close}>
          {hidden(r)}
          <Field label="New start date" name="startsOn" required>
            <TextInput name="startsOn" type="date" required />
          </Field>
          {reasonField}
          <SubmitButton pendingLabel="Saving...">Change start</SubmitButton>
        </ActionForm>
      ),
    },
    {
      key: "cancel",
      label: "Cancel package",
      danger: true,
      separated: true,
      render: (close) => <CancelStep r={r} close={close} canRefund={canRefund} currency={currency} />,
    },
  ];
  return <ActionMenu entries={entries} label="Package" size="sm" />;
}
