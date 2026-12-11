import { redirect } from "next/navigation";
import { AuthLayout, Notice } from "@/components/app/auth-layout";
import { getAdminSession } from "@/lib/auth/admin-session";
import AdminLoginForm from "./AdminLoginForm";
import { suspendedMessage } from "@/features/platform/support-contact";

export const metadata = { title: "Admin sign-in" };

const REASONS: Record<string, string> = {
  disabled: "This admin account has been disabled. Ask your organisation's owner.",
  expired: "Your session ended. Sessions last eight hours, and end when your access changes.",
  suspended: suspendedMessage(),
};

export default async function AdminLoginPage({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const state = await getAdminSession();
  if (state.status === "ok") redirect("/admin");
  const { reason } = await searchParams;
  return (
    <AuthLayout
      accent="admin"
      badge="Head office"
      heading={
        <>
          Every club,
          <br />
          one view.
        </>
      }
      subheading="Set packages, prices and rules once for all your clubs, or club by club. Follow attendance, renewals and revenue across the organisation."
      footnote="Admin sessions last eight hours."
      title="Admin sign-in"
      description="For your head office. Club staff sign in on their club's own page."
    >
      {reason && REASONS[reason] && <Notice>{REASONS[reason]}</Notice>}
      <AdminLoginForm />
    </AuthLayout>
  );
}
