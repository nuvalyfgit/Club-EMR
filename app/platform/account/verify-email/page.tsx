import { redirect } from "next/navigation";
import { AuthLayout } from "@/components/app/auth-layout";
import { EmailVerify } from "@/components/auth/email-verify";
import { requireOperator } from "@/lib/auth/platform-session";
import { confirmOperatorEmailCodeAction, operatorSignOutAction, sendOperatorEmailCodeAction } from "@/features/platform/platform.actions";

export const metadata = { title: "Confirm your email · Super Admin" };

export default async function OperatorVerifyEmailPage() {
  const operator = await requireOperator({ allowPendingEmail: true });
  if (!operator.mustVerifyEmail) redirect("/platform");

  return (
    <AuthLayout
      accent="platform"
      badge="Super Admin"
      heading={<>Confirm your email address.</>}
      subheading="Once only: a code sent to your email proves the address is yours."
      title="Confirm your email"
      description={`Signed in as ${operator.email}`}
    >
      <EmailVerify send={sendOperatorEmailCodeAction} confirm={confirmOperatorEmailCodeAction} landing="/platform" signOut={operatorSignOutAction} />
    </AuthLayout>
  );
}
