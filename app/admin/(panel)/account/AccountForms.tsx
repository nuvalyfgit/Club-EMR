"use client";

import { useRouter } from "next/navigation";
import { Field, TextInput } from "@/components/app/form";
import { PasswordFirstDialog } from "@/components/auth/password-first-dialog";
import { TwoStepSetup } from "@/components/auth/two-step-setup";
import { TwoStepManage } from "@/components/auth/two-step-manage";
import {
  beginAdminMfaSetupAction, confirmAdminPasswordAction, finishAdminMfaSetupAction, newAdminRecoveryCodesAction, turnOffAdminMfaAction, updateOwnProfileAction,
} from "@/features/admin/admin.actions";

/** Edit profile: your password first, then name and email. */
export function AdminProfileForm({ name, email }: { name: string; email: string }) {
  return (
    <PasswordFirstDialog title="Edit your profile" description="Changing your email changes how you sign in, and signs you out on other devices." confirm={confirmAdminPasswordAction} save={updateOwnProfileAction} successMessage="Profile saved">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" name="name" required>
          <TextInput name="name" defaultValue={name} required maxLength={200} autoComplete="name" />
        </Field>
        <Field label="Email (sign-in)" name="email" required>
          <TextInput name="email" type="email" defaultValue={email} required maxLength={255} autoComplete="email" />
        </Field>
      </div>
    </PasswordFirstDialog>
  );
}

export function AdminTwoStep({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  if (!enabled) return <TwoStepSetup begin={beginAdminMfaSetupAction} finish={finishAdminMfaSetupAction} onDone={() => router.refresh()} />;
  return <TwoStepManage renew={newAdminRecoveryCodesAction} turnOff={turnOffAdminMfaAction} onChanged={() => router.refresh()} />;
}
