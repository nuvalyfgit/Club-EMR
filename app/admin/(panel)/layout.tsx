import { AppShell } from "@/components/app/app-shell";
import { OrgNoticeBanner } from "@/components/app/org-notice-banner";
import { ClubPicker } from "@/components/admin/club-picker";
import { IdleSignOut } from "@/components/admin/idle-sign-out";
import { requireAdmin } from "@/lib/auth/admin-session";
import { adminNav } from "@/lib/navigation";
import { adminSignOutAction } from "@/features/admin/admin.actions";
import { selectedClubs } from "@/features/admin/club-selection";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireAdmin({ allowPendingPasswordChange: true });
  const selected = await selectedClubs(ctx);
  return (
    <AppShell
      accent="admin"
      title={ctx.orgName}
      panelLabel={ctx.isOwner ? "Admin · Owner" : "Admin"}
      nav={ctx.mustChangePassword ? [] : adminNav(ctx)}
      user={{ name: ctx.name, subtitle: ctx.isOwner ? "Owner" : "Admin", email: ctx.email, accountHref: "/admin/account" }}
      signOut={adminSignOutAction}
      headerSlot={ctx.mustChangePassword ? undefined : <ClubPicker clubs={ctx.clubs} selected={selected.map((c) => c.id)} />}
    >
      <OrgNoticeBanner organizationId={ctx.organizationId} audience="admin" />
      {children}
      <IdleSignOut signOut={adminSignOutAction} />
    </AppShell>
  );
}
