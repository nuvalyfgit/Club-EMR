import { redirect } from "next/navigation";
import { AuthLayout } from "@/components/app/auth-layout";
import { EmailVerify } from "@/components/auth/email-verify";
import { requireClinic } from "@/lib/auth/clinic-session";
import { clinicSignOutAction, confirmEmailCodeAction, sendEmailCodeAction } from "@/features/auth/auth.actions";

export const metadata = { title: "Confirm your email" };

export default async function VerifyEmailPage() {
  const ctx = await requireClinic({ allowPendingEmail: true });
  if (!ctx.mustVerifyEmail) redirect(ctx.home);

  return (
    <AuthLayout
      accent="clinic"
      badge={ctx.clinicName}
      heading={<>Confirm your email address.</>}
      subheading="Once only: a code sent to your email proves the address is yours, so sign-in messages and password help reach you."
      title="Confirm your email"
      description={`Signed in as ${ctx.email}`}
    >
      <EmailVerify send={sendEmailCodeAction} confirm={confirmEmailCodeAction} landing={ctx.home} signOut={clinicSignOutAction} />
    </AuthLayout>
  );
}
