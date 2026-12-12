import { KeyRound } from "lucide-react";
import { DetailList, PageHeader, PageShell, Panel } from "@/components/app/page";
import { Notice } from "@/components/app/auth-layout";
import { StatusBadge } from "@/components/app/status-badge";
import { requireAdmin } from "@/lib/auth/admin-session";
import { STAFF_PASSWORD_MIN } from "@/lib/auth/passwords";
import { ADMIN_PERMISSIONS, ADMIN_PERMISSION_INFO } from "@/lib/access/admin-permissions";
import { MODULE_KEYS, MODULES } from "@/lib/access/modules";
import { adminMfaStatus } from "@/features/admin/admin-mfa.service";
import { activeAdminCount } from "@/features/admin/admins.service";
import { inOrg } from "@/features/admin/page-data";
import AdminPasswordForm from "./AdminPasswordForm";
import { AdminProfileForm, AdminTwoStep } from "./AccountForms";

export const metadata = { title: "My account" };

export default async function AdminAccountPage() {
  const ctx = await requireAdmin({ allowPendingPasswordChange: true });
  const { mfa, admins } = await inOrg(ctx, async (tx) => ({ mfa: await adminMfaStatus(tx, ctx.id), admins: await activeAdminCount(tx) }));
  const limit = (used: number, max: number | null) => (max === null ? `${used} (no limit)` : `${used} of ${max}`);
  return (
    <PageShell width="narrow">
      <PageHeader icon={KeyRound} title="My account" />
      {ctx.mustChangePassword && <Notice>Choose your own password to continue. The one you were given works only once.</Notice>}
      {!ctx.mustChangePassword && ctx.isOwner && !mfa.enabled && (
        <Notice tone="info">You are an owner: your account can see every member and every rupee. Turn on two-step sign-in below.</Notice>
      )}
      <Panel title="Profile" description="Changing your email changes how you sign in, and signs you out on other devices.">
        <div className="space-y-6">
          <DetailList
            items={[
              { label: "Name", value: ctx.name },
              { label: "Email (sign-in)", value: ctx.email },
              { label: "Access", value: <StatusBadge tone="accent">{ctx.isOwner ? "Owner" : ctx.allClubs ? "All clubs" : `${ctx.clubs.length} club${ctx.clubs.length === 1 ? "" : "s"}`}</StatusBadge> },
              { label: "Nutrition details", value: ctx.canViewNutrition ? "Can view" : "Hidden" },
              {
                label: "You can change",
                value: ctx.isOwner ? "Everything" : ctx.permissions.size === 0 ? "Nothing (view only)" : ADMIN_PERMISSIONS.filter((p) => ctx.permissions.has(p)).map((p) => ADMIN_PERMISSION_INFO[p].label).join(", "),
              },
            ]}
          />
          {!ctx.mustChangePassword && <AdminProfileForm name={ctx.name} email={ctx.email} />}
        </div>
      </Panel>
      <Panel title="Password" description="Changing it signs you out everywhere else.">
        <AdminPasswordForm minLength={STAFF_PASSWORD_MIN} />
      </Panel>
      {!ctx.mustChangePassword && (
        <Panel title="Two-step sign-in" description="A code from an authenticator app on your phone, as well as your password. This computer asks for it once a day.">
          {mfa.enabled && <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">On. {mfa.recoveryLeft} of 10 recovery codes left.</p>}
          <AdminTwoStep enabled={mfa.enabled} />
        </Panel>
      )}
      <Panel title="Your plan" description="Set by NuvaLyf. Ask NuvaLyf to change it.">
        <DetailList
          items={[
            { label: "Plan", value: ctx.planName ?? "No plan" },
            { label: "Clubs", value: limit(ctx.clubs.length, ctx.maxClubs) },
            { label: "Admin users", value: limit(admins, ctx.maxAdmins) },
            { label: "Included", value: ctx.modules.size ? MODULE_KEYS.filter((k) => ctx.modules.has(k)).map((k) => MODULES[k].name).join(", ") : "Core only" },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
