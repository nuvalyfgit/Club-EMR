"use client";

// A dialog asking for one piece of text (a reason, a note) before running a
// server action. Used for reject, void, refund notes, cancel, waive.
import type { ActionResult } from "@/lib/action-result";
import { FormDialog } from "./dialogs";
import { ActionForm, Field, SubmitButton, TextArea } from "./form";
import type { ButtonSize, ButtonVariant } from "./buttons";

export function ReasonDialog<R>({
  action,
  hidden,
  trigger,
  title,
  description,
  field = "reason",
  label = "Reason",
  placeholder,
  submitLabel = "Confirm",
  successMessage,
  variant = "secondary",
  size = "sm",
  destructive = false,
}: {
  action: (input: FormData) => Promise<ActionResult<R>>;
  hidden: Record<string, string>;
  trigger: React.ReactNode;
  title: string;
  description?: React.ReactNode;
  field?: string;
  label?: string;
  placeholder?: string;
  submitLabel?: string;
  successMessage?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  destructive?: boolean;
}) {
  return (
    <FormDialog trigger={trigger} title={title} description={description} variant={variant} size={size}>
      {(close) => (
        <ActionForm action={action} successMessage={successMessage} onSuccess={close}>
          {Object.entries(hidden).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
          <Field label={label} name={field} required>
            <TextArea name={field} placeholder={placeholder} maxLength={300} required autoFocus />
          </Field>
          <div className="flex justify-end">
            <SubmitButton variant={destructive ? "danger" : "primary"}>{submitLabel}</SubmitButton>
          </div>
        </ActionForm>
      )}
    </FormDialog>
  );
}
