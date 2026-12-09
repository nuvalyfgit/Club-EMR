"use client";

import { useRouter } from "next/navigation";
import { ActionForm, Field, PasswordInput, SubmitButton } from "@/components/app/form";
import { changeAdminPasswordAction } from "@/features/admin/admin.actions";

export default function AdminPasswordForm({ minLength }: { minLength: number }) {
  const router = useRouter();
  return (
    <ActionForm action={changeAdminPasswordAction} successMessage="Password updated" refresh={false} onSuccess={() => router.replace("/admin")}>
      <Field label="Current password" name="currentPassword">
        <PasswordInput name="currentPassword" autoComplete="current-password" required />
      </Field>
      <Field label="New password" name="newPassword" hint={`At least ${minLength} characters.`}>
        <PasswordInput name="newPassword" autoComplete="new-password" minLength={minLength} required />
      </Field>
      <Field label="Confirm new password" name="confirmPassword">
        <PasswordInput name="confirmPassword" autoComplete="new-password" required />
      </Field>
      <SubmitButton pendingLabel="Updating...">Save password</SubmitButton>
    </ActionForm>
  );
}
