"use client";

import { useState } from "react";
import { Notice } from "@/components/app/auth-layout";
import { ActionForm, Field, SubmitButton, TextInput } from "@/components/app/form";
import { requestAdminPasswordResetAction } from "@/features/admin/admin.actions";

export function ForgotPasswordForm() {
  const [sent, setSent] = useState(false);
  if (sent) {
    return <Notice tone="info">If that email belongs to an active admin account, a link to choose a new password is on its way. Check your inbox and spam folder.</Notice>;
  }
  return (
    <ActionForm action={requestAdminPasswordResetAction} refresh={false} onSuccess={() => setSent(true)}>
      <Field label="Email" name="email">
        <TextInput name="email" type="email" autoComplete="username" required />
      </Field>
      <SubmitButton size="lg" className="w-full" pendingLabel="Sending...">
        Email me a link
      </SubmitButton>
    </ActionForm>
  );
}
