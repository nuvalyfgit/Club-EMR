import { redirect } from "next/navigation";
import { AuthLayout, Notice } from "@/components/app/auth-layout";
import { getClinicSession } from "@/lib/auth/clinic-session";
import ClinicLoginForm from "./ClinicLoginForm";

export const metadata = { title: "Sign in" };

const REASONS: Record<string, string> = {
  suspended: "This club's account has been suspended. Contact your head office.",
  disabled: "Your account has been disabled. Contact your head office.",
  expired: "Your session ended because your password or access changed. Please sign in again.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ reason?: string; club?: string }> }) {
  const state = await getClinicSession();
  if (state.status === "ok") redirect(state.ctx.home);

  const { reason, club } = await searchParams;

  return (
    <AuthLayout
      accent="clinic"
      badge="Club staff sign-in"
      heading={
        <>
          Your club floor,
          <br />
          live.
        </>
      }
      subheading="Registrations, check-ins, packages, payments and nutrition reports, each role with exactly the access it needs."
      footnote="Forgot your password? Your head office can issue a new one."
      title="Sign in"
      description="Use your club's sign-in link, or the club code your head office gave you."
    >
      {reason && REASONS[reason] && <Notice>{REASONS[reason]}</Notice>}
      <ClinicLoginForm defaultClub={club && /^[a-z0-9-]{3,40}$/.test(club) ? club : undefined} />
    </AuthLayout>
  );
}
