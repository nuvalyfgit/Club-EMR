"use client";

import { useRouter } from "next/navigation";
import { ActionForm, Field, SubmitButton, TextInput } from "@/components/app/form";
import { TwoStepSetup } from "@/components/auth/two-step-setup";
import { TwoStepManage } from "@/components/auth/two-step-manage";
import {
  beginAdminMfaSetupAction, finishAdminMfaSetupAction, newAdminRecoveryCodesAction, turnOffAdminMfaAction, updateOwnProfileAction,
} from "@/features/admin/admin.actions";

export function AdminProfileForm({ name, email }: { name: string; email: string }) {
  return (
    <ActionForm action={updateOwnProfileAction} successMessage="Profile saved">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" name="name" required>
          <TextInput name="name" defaultValue={name} required maxLength={200} autoComplete="name" />
        </Field>
        <Field label="Email (sign-in)" name="email" required>
          <TextInput name="email" type="email" defaultValue={email} required maxLength={255} autoComplete="email" />
        </Field>
      </div>
      <SubmitButton variant="secondary" pendingLabel="Saving...">Save profile</SubmitButton>
    </ActionForm>
  );
}

export function AdminTwoStep({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  if (!enabled) return <TwoStepSetup begin={beginAdminMfaSetupAction} finish={finishAdminMfaSetupAction} onDone={() => router.refresh()} />;
  return <TwoStepManage renew={newAdminRecoveryCodesAction} turnOff={turnOffAdminMfaAction} onChanged={() => router.refresh()} />;
}
