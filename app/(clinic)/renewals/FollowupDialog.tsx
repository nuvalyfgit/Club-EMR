"use client";

// Logs one follow-up (a call, a WhatsApp, a word at the desk) with an
// optional date to try again. Used on Renewals and the member profile.
import { useState } from "react";
import { FormDialog } from "@/components/app/dialogs";
import { ActionForm, Field, SelectInput, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import type { ButtonSize, ButtonVariant } from "@/components/app/buttons";
import { addFollowupAction } from "@/features/club/renewals.actions";

const TOPICS = [
  { value: "renewal", label: "Renewal" },
  { value: "dues", label: "Dues" },
  { value: "no_show", label: "Not visiting" },
  { value: "assessment", label: "Assessment" },
  { value: "general", label: "General" },
];
const CHANNELS = [
  { value: "call", label: "Phone call" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "in_person", label: "In person" },
  { value: "sms", label: "SMS" },
  { value: "email", label: "Email" },
];

export function FollowupDialog({
  memberId,
  memberName,
  topic = "renewal",
  today,
  variant = "ghost",
  size = "sm",
}: {
  memberId: string;
  memberName: string;
  topic?: string;
  today: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  const [key, setKey] = useState(0);
  return (
    <FormDialog trigger="Log follow-up" title={`Follow-up: ${memberName}`} description="What was said, and when to try again." variant={variant} size={size} onClosed={() => setKey((k) => k + 1)}>
      {(close) => (
        <ActionForm key={key} action={addFollowupAction} successMessage="Follow-up saved" onSuccess={close}>
          <input type="hidden" name="memberId" value={memberId} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="About" name="topic" required>
              <SelectInput name="topic" options={TOPICS} defaultValue={topic} />
            </Field>
            <Field label="How" name="channel" required>
              <SelectInput name="channel" options={CHANNELS} defaultValue="call" />
            </Field>
          </div>
          <Field label="Note" name="note" hint="For example: will come Monday to renew.">
            <TextArea name="note" maxLength={500} />
          </Field>
          <Field label="Try again on" name="nextOn" hint="Optional. The member then appears in Call today.">
            <TextInput name="nextOn" type="date" min={today} />
          </Field>
          <div className="flex justify-end">
            <SubmitButton>Save follow-up</SubmitButton>
          </div>
        </ActionForm>
      )}
    </FormDialog>
  );
}
