"use client";

import { useRouter } from "next/navigation";
import { ActionForm, Field, PasswordInput, SubmitButton } from "@/components/app/form";
import { completeAdminPasswordResetAction } from "@/features/admin/admin.actions";

export function ResetPasswordForm({ token, minLength }: { token: string; minLength: number }) {
  const router = useRouter();
  return (
    <ActionForm action={completeAdminPasswordResetAction} refresh={false} successMessage="Password changed. Sign in with it now." onSuccess={() => router.replace("/admin/login")}>
      <input type="hidden" name="token" value={token} />
      <Field label="New password" name="newPassword" hint={`At least ${minLength} characters.`}>
        <PasswordInput name="newPassword" autoComplete="new-password" minLength={minLength} required />
      </Field>
      <Field label="Confirm new password" name="confirmPassword">
        <PasswordInput name="confirmPassword" autoComplete="new-password" required />
      </Field>
      <SubmitButton size="lg" className="w-full" pendingLabel="Saving...">
        Save password
      </SubmitButton>
    </ActionForm>
  );
}
