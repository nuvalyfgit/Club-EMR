"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ActionForm, Field, PasswordInput, SubmitButton, TextInput } from "@/components/app/form";
import { TwoStepCodeField } from "@/components/auth/two-step-code-field";
import { adminSignInAction } from "@/features/admin/admin.actions";

export default function AdminLoginForm() {
  const router = useRouter();
  const [needCode, setNeedCode] = useState(false);
  return (
    <ActionForm action={adminSignInAction} refresh={false} onSuccess={() => router.replace("/admin")} onError={(_, fields) => fields.code && setNeedCode(true)}>
      <Field label="Email" name="email">
        <TextInput name="email" type="email" autoComplete="username" required />
      </Field>
      <Field label="Password" name="password">
        <PasswordInput name="password" autoComplete="current-password" required />
      </Field>
      {needCode && <TwoStepCodeField />}
      <SubmitButton size="lg" className="w-full" pendingLabel="Signing in...">
        Sign in
      </SubmitButton>
      <Link href="/admin/forgot-password" className="block text-center text-sm font-medium text-(--accent-text) hover:underline">
        Forgot password?
      </Link>
    </ActionForm>
  );
}
