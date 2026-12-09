"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ActionForm, Field, PasswordInput, SubmitButton, TextInput } from "@/components/app/form";
import { TwoStepCodeField } from "@/components/auth/two-step-code-field";
import { operatorSignInAction } from "@/features/platform/platform.actions";

export default function OperatorLoginForm() {
  const router = useRouter();
  const [needCode, setNeedCode] = useState(false);
  return (
    <ActionForm action={operatorSignInAction} refresh={false} onSuccess={() => router.replace("/platform")} onError={(_, fields) => fields.code && setNeedCode(true)}>
      <Field label="Email" name="email">
        <TextInput name="email" type="email" autoComplete="username" required />
      </Field>
      <Field label="Password" name="password">
        <PasswordInput name="password" autoComplete="current-password" required />
      </Field>
      {needCode && <TwoStepCodeField />}
      <SubmitButton size="lg" className="w-full" pendingLabel="Signing in...">
        Sign in to console
      </SubmitButton>
    </ActionForm>
  );
}
