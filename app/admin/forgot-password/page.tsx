import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthLayout } from "@/components/app/auth-layout";
import { getAdminSession } from "@/lib/auth/admin-session";
import { ForgotPasswordForm } from "./ForgotPasswordForm";

export const metadata = { title: "Forgot password · Admin" };

export default async function AdminForgotPasswordPage() {
  const state = await getAdminSession();
  if (state.status === "ok") redirect("/admin");
  return (
    <AuthLayout
      accent="admin"
      badge="Head office"
      heading={<>Locked out?</>}
      subheading="We email a link to the address you sign in with. It works once, for 30 minutes."
      title="Forgot password"
      description="Enter the email you sign in with."
    >
      <ForgotPasswordForm />
      <Link href="/admin/login" className="block text-center text-sm font-medium text-(--accent-text) hover:underline">
        Back to sign-in
      </Link>
    </AuthLayout>
  );
}
