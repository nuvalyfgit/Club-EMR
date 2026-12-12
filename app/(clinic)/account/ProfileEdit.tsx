"use client";

// My account → Edit profile: the password first, then name, mobile and email.
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Field, TextInput } from "@/components/app/form";
import { PasswordFirstDialog } from "@/components/auth/password-first-dialog";
import { confirmOwnPasswordAction, updateOwnProfileAction } from "@/features/auth/auth.actions";

export function ProfileEdit({ profile, emailCheck }: { profile: { firstName: string; lastName: string; phone: string | null; email: string }; emailCheck: boolean }) {
  const router = useRouter();
  return (
    <PasswordFirstDialog
      title="Edit your profile"
      description={emailCheck ? "A new email is your new sign-in. We send it a code to confirm it, and your other devices sign in again." : "A new email is your new sign-in, and your other devices sign in again."}
      confirm={confirmOwnPasswordAction}
      save={updateOwnProfileAction}
      successMessage="Profile saved"
      onSaved={(data) => {
        if (data.emailChanged && emailCheck) toast.info("Check your new email for a code to confirm it.");
        // A new address is confirmed first: the app asks for the code.
        router.refresh();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="First name" name="firstName" required>
          <TextInput name="firstName" defaultValue={profile.firstName} required maxLength={100} autoComplete="given-name" />
        </Field>
        <Field label="Last name" name="lastName" required>
          <TextInput name="lastName" defaultValue={profile.lastName} required maxLength={100} autoComplete="family-name" />
        </Field>
        <Field label="Mobile" name="phone">
          <TextInput name="phone" type="tel" inputMode="tel" defaultValue={profile.phone ?? ""} maxLength={20} autoComplete="tel" />
        </Field>
        <Field label="Email (sign-in)" name="email" required>
          <TextInput name="email" type="email" defaultValue={profile.email} required maxLength={255} autoComplete="email" />
        </Field>
      </div>
    </PasswordFirstDialog>
  );
}
