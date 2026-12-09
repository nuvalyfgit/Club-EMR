import { AppShell } from "@/components/app/app-shell";
import { requireClinic } from "@/lib/auth/clinic-session";
import { clinicNav } from "@/lib/navigation";
import { clinicSignOutAction } from "@/features/auth/auth.actions";

export default async function ClubLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireClinic();

  return (
    <AppShell
      accent="clinic"
      title={ctx.clinicName}
      panelLabel={ctx.roleNames.join(" · ") || "Club panel"}
      nav={clinicNav(ctx)}
      user={{ name: ctx.displayName, subtitle: ctx.email }}
      signOut={clinicSignOutAction}
    >
      {children}
    </AppShell>
  );
}
