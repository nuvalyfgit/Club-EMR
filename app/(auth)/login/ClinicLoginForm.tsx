"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ActionForm, Field, PasswordInput, SubmitButton, TextInput } from "@/components/app/form";
import { TwoStepCodeField } from "@/components/auth/two-step-code-field";
import { clinicSignInAction } from "@/features/auth/auth.actions";

export default function ClinicLoginForm({ defaultClub }: { defaultClub?: string }) {
  const router = useRouter();
  // Shown once the password is accepted and the account uses two-step sign-in
  // (and this computer has not already passed it today).
  const [needCode, setNeedCode] = useState(false);
  return (
    <ActionForm action={clinicSignInAction} refresh={false} onSuccess={() => router.replace("/")} onError={(_, fields) => fields.code && setNeedCode(true)}>
      <Field label="Club code" name="clinicCode">
        <TextInput name="clinicCode" autoComplete="organization" placeholder="e.g. nuva-anna-nagar" autoCapitalize="none" defaultValue={defaultClub} readOnly={Boolean(defaultClub)} required />
      </Field>
      <Field label="Email" name="email">
        <TextInput name="email" type="email" autoComplete="email" placeholder="you@club.com" required />
      </Field>
      <Field label="Password" name="password">
        <PasswordInput name="password" autoComplete="current-password" required />
      </Field>
      {needCode && <TwoStepCodeField />}
      <SubmitButton size="lg" className="w-full" pendingLabel="Signing in...">
        Sign in
      </SubmitButton>
    </ActionForm>
  );
}
