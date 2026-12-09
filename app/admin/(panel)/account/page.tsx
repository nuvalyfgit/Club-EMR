import { KeyRound } from "lucide-react";
import { DetailList, PageHeader, PageShell, Panel } from "@/components/app/page";
import { Notice } from "@/components/app/auth-layout";
import { StatusBadge } from "@/components/app/status-badge";
import { requireAdmin } from "@/lib/auth/admin-session";
import { STAFF_PASSWORD_MIN } from "@/lib/auth/passwords";
import AdminPasswordForm from "./AdminPasswordForm";

export const metadata = { title: "My account" };

export default async function AdminAccountPage() {
  const ctx = await requireAdmin({ allowPendingPasswordChange: true });
  return (
    <PageShell width="narrow">
      <PageHeader icon={KeyRound} eyebrow={ctx.orgName} title="My account" />
      {ctx.mustChangePassword && <Notice>Choose your own password to continue. The one you were given works only once.</Notice>}
      <Panel title="Profile">
        <DetailList
          items={[
            { label: "Name", value: ctx.name },
            { label: "Email", value: ctx.email },
            { label: "Access", value: <StatusBadge tone="accent">{ctx.isOwner ? "Owner" : ctx.allClubs ? "All clubs" : `${ctx.clubs.length} club${ctx.clubs.length === 1 ? "" : "s"}`}</StatusBadge> },
            { label: "Nutrition details", value: ctx.canViewNutrition ? "Can view" : "Hidden" },
          ]}
        />
      </Panel>
      <Panel title="Password" description="Changing it signs you out everywhere else.">
        <AdminPasswordForm minLength={STAFF_PASSWORD_MIN} />
      </Panel>
    </PageShell>
  );
}
