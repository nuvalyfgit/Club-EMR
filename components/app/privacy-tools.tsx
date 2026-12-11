"use client";

// SC-1: a member's privacy requests (India DPDP Act): a copy of their data,
// withdrawing a consent, and erasing them. Shared by the Admin and Club panels;
// each passes its own actions and the extra fields they need (e.g. clubId).
import { Download, ShieldOff, UserX } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { ConfirmAction, FormDialog } from "@/components/app/dialogs";
import { ActionForm, Field, SubmitButton, TextInput } from "@/components/app/form";
import { StatusBadge } from "@/components/app/status-badge";
import type { ActionResult } from "@/lib/action-result";

export type ConsentState = { purpose: string; label: string; granted: boolean | null; at: string | null };

type Action = (input: FormData | Record<string, unknown>) => Promise<ActionResult<unknown>>;

export function MemberPrivacyTools({
  memberId,
  memberName,
  consents,
  erased,
  hidden = {},
  withdrawAction,
  eraseAction,
  exportHref,
}: {
  memberId: string;
  memberName: string;
  consents: ConsentState[];
  erased: boolean;
  /** Extra fields every action needs (the Admin panel's clubId). */
  hidden?: Record<string, string>;
  /** Left out when the user may not withdraw consents. */
  withdrawAction?: Action;
  /** Left out when the user may not erase members. */
  eraseAction?: Action;
  /** Left out when the user may not download the member's data. */
  exportHref?: string;
}) {
  if (erased) return <p className="text-sm text-zinc-500">This member was erased: their name, mobile and health details are gone. Invoices and visits stay, without them.</p>;
  return (
    <div className="space-y-4">
      <ul className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 text-sm dark:divide-zinc-800 dark:border-zinc-800">
        {consents.map((c) => (
          <li key={c.purpose} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
            <span>
              <span className="font-medium text-zinc-900 dark:text-zinc-100">{c.label}</span>
              {c.at && <span className="block text-xs text-zinc-500">{c.at}</span>}
            </span>
            <span className="flex items-center gap-2">
              {c.granted === null ? <StatusBadge>Not asked</StatusBadge> : c.granted ? <StatusBadge tone="success">Agreed</StatusBadge> : <StatusBadge tone="warning">Withdrawn</StatusBadge>}
              {withdrawAction && c.granted && (
                <ConfirmAction
                  action={withdrawAction}
                  input={{ ...hidden, memberId, purpose: c.purpose }}
                  trigger={
                    <>
                      <ShieldOff className="h-4 w-4" aria-hidden /> Withdraw
                    </>
                  }
                  title={`Withdraw "${c.label}"?`}
                  description="Record that the member withdrew this consent. Report links they shared stop working. Recorded in the audit trail."
                  confirmLabel="Withdraw"
                  successMessage="Consent withdrawn"
                  destructive
                />
              )}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        {exportHref && (
          <a href={exportHref} className={buttonClass("secondary", "sm")} download>
            <Download className="h-4 w-4" aria-hidden /> Copy of their data (JSON)
          </a>
        )}
        {eraseAction && (
          <FormDialog
            trigger={
              <>
                <UserX className="h-4 w-4" aria-hidden /> Erase member
              </>
            }
            title={`Erase ${memberName}?`}
            description="For a member who asks to be forgotten. Their name, mobile, contact and health details and every nutrition assessment are deleted for good. Invoices, payments and visit counts stay (the law requires the accounts), shown as an erased member. This cannot be undone."
            variant="danger-outline"
            size="sm"
          >
            {(close) => (
              <ActionForm action={eraseAction} successMessage="Member erased" onSuccess={close}>
                {Object.entries(hidden).map(([k, v]) => (
                  <input key={k} type="hidden" name={k} value={v} />
                ))}
                <input type="hidden" name="memberId" value={memberId} />
                <Field label="Type ERASE to confirm" name="confirm" required>
                  <TextInput name="confirm" autoComplete="off" required />
                </Field>
                <SubmitButton variant="danger" pendingLabel="Erasing...">Erase for good</SubmitButton>
              </ActionForm>
            )}
          </FormDialog>
        )}
      </div>
    </div>
  );
}
