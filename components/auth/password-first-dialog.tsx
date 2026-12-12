"use client";

// Edit your own profile: the dialog asks for your password first, then shows
// the form. The password is sent again with the save and checked there too, so
// the first step only spares a form filled in for nothing.
import { useState } from "react";
import { PencilLine } from "lucide-react";
import { FormDialog } from "@/components/app/dialogs";
import { ActionForm, Field, SubmitButton, TextInput } from "@/components/app/form";
import type { ActionResult } from "@/lib/action-result";

export function PasswordFirstDialog<R>({
  title,
  description,
  confirm,
  save,
  successMessage,
  onSaved,
  children,
}: {
  title: string;
  description?: string;
  confirm: (input: FormData) => Promise<ActionResult<unknown>>;
  save: (input: FormData) => Promise<ActionResult<R>>;
  successMessage: string;
  onSaved?: (data: R) => void;
  /** The profile fields (step two). */
  children: React.ReactNode;
}) {
  const [typed, setTyped] = useState("");
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const reset = () => {
    setTyped("");
    setConfirmed(null);
  };

  return (
    <FormDialog
      trigger={
        <>
          <PencilLine className="h-4 w-4" aria-hidden /> Edit profile
        </>
      }
      variant="secondary"
      size="sm"
      title={title}
      description={confirmed === null ? "Enter your password to edit your profile." : description}
      onClosed={reset}
    >
      {(close) =>
        confirmed === null ? (
          <ActionForm action={confirm} refresh={false} onSuccess={() => setConfirmed(typed)}>
            <Field label="Your password" name="currentPassword" required>
              <TextInput name="currentPassword" type="password" autoComplete="current-password" autoFocus required value={typed} onChange={(e) => setTyped(e.target.value)} />
            </Field>
            <div className="flex justify-end">
              <SubmitButton pendingLabel="Checking...">Continue</SubmitButton>
            </div>
          </ActionForm>
        ) : (
          <ActionForm
            action={save}
            successMessage={successMessage}
            onSuccess={(data) => {
              close();
              reset();
              onSaved?.(data);
            }}
            onError={(_, fieldErrors) => {
              // The password stopped working (changed on another device): ask again.
              if (fieldErrors.currentPassword) reset();
            }}
          >
            <input type="hidden" name="currentPassword" value={confirmed} />
            {children}
            <div className="flex justify-end">
              <SubmitButton pendingLabel="Saving...">Save profile</SubmitButton>
            </div>
          </ActionForm>
        )
      }
    </FormDialog>
  );
}
