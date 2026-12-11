import Link from "next/link";
import { AuthLayout, Notice } from "@/components/app/auth-layout";
import { STAFF_PASSWORD_MIN } from "@/lib/auth/passwords";
import { resetLinkUsable } from "@/features/admin/admin-password-reset.service";
import { ResetPasswordForm } from "./ResetPasswordForm";

export const metadata = { title: "Choose a new password · Admin" };

export default async function AdminResetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const usable = await resetLinkUsable(token);
  return (
    <AuthLayout accent="admin" badge="Head office" heading={<>A new password.</>} subheading="Every device signed in to your account is signed out." title="Choose a new password">
      {usable ? (
        <ResetPasswordForm token={token} minLength={STAFF_PASSWORD_MIN} />
      ) : (
        <>
          <Notice>This link has expired or was already used.</Notice>
          <Link href="/admin/forgot-password" className="block text-center text-sm font-medium text-(--accent-text) hover:underline">
            Ask for a new link
          </Link>
        </>
      )}
    </AuthLayout>
  );
}
