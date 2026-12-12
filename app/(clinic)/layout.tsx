import { AppShell } from "@/components/app/app-shell";
import { OrgNoticeBanner } from "@/components/app/org-notice-banner";
import { NewRequestAlert } from "@/components/app/new-request-alert";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { countPending } from "@/features/members/registration.service";
import { clinicNav } from "@/lib/navigation";
import { clinicSignOutAction } from "@/features/auth/auth.actions";

export default async function ClubLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireClinic();
  // Waiting registration requests: a badge on Requests, and a chime when one arrives (UI-13).
  const reviews = can(ctx, "registrations:review");
  const pending = reviews ? await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, (tx) => countPending(tx)) : 0;
  const nav = clinicNav(ctx).map((item) => (item.href === "/requests" ? { ...item, count: pending } : item));

  return (
    <AppShell
      accent="clinic"
      title={ctx.clinicName}
      panelLabel={ctx.roleNames.join(" · ") || "Club panel"}
      nav={nav}
      user={{ name: ctx.displayName, subtitle: ctx.roleNames.join(" · ") || undefined, email: ctx.email, accountHref: "/account" }}
      signOut={clinicSignOutAction}
      headerActions={reviews ? <NewRequestAlert pending={pending} /> : undefined}
    >
      <OrgNoticeBanner organizationId={ctx.organizationId} audience="club" />
      {children}
    </AppShell>
  );
}
