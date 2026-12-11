import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { DataTable } from "@/components/app/data-table";
import { PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { requireAdmin } from "@/lib/auth/admin-session";
import { formatDateTime } from "@/lib/format";
import { listAdmins } from "@/features/admin/admins.service";
import { inOrg } from "@/features/admin/page-data";
import { ADMIN_PERMISSION_INFO } from "@/lib/access/admin-permissions";
import { AddAdminDialog, AdminStatusButton, EditAdminDialog, ResetAdminMfaButton, ResetAdminPasswordDialog } from "./AdminForms";

export const metadata = { title: "Admin users" };

export default async function AdminUsersPage() {
  const ctx = await requireAdmin({ ownerOnly: true });
  if (ctx.mustChangePassword) redirect("/admin/account");
  const list = await inOrg(ctx, (tx) => listAdmins(tx));
  const clubs = ctx.clubs.map((c) => ({ id: c.id, name: c.name }));
  const clubName = new Map(clubs.map((c) => [c.id, c.name]));
  const active = list.filter((a) => a.status === "active").length;

  return (
    <PageShell>
      <PageHeader
        icon={ShieldCheck}
        eyebrow={ctx.orgName}
        title="Admin users"
        description={`People at head office who work across clubs. ${ctx.maxAdmins === null ? `${active} active.` : `${active} of ${ctx.maxAdmins} active admins on your plan.`}`}
        actions={ctx.maxAdmins !== null && active >= ctx.maxAdmins ? <span className="text-sm text-zinc-500">Plan limit reached</span> : <AddAdminDialog clubs={clubs} />}
      />
      <Panel flush>
        <DataTable
          rows={list}
          rowKey={(a) => a.id}
          empty={<p className="text-sm text-zinc-500">No admin users yet. Add one to share the work across clubs.</p>}
          columns={[
            {
              key: "name",
              header: "Admin",
              cell: (a) => (
                <span>
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">{a.name}{a.id === ctx.id && <span className="ml-1 text-xs text-zinc-400">(you)</span>}</span>
                  <span className="block text-xs text-zinc-500">{a.email}</span>
                </span>
              ),
            },
            {
              key: "access",
              header: "Access",
              cell: (a) => (
                <span className="flex flex-wrap gap-1">
                  {a.isOwner ? <StatusBadge tone="accent">Owner</StatusBadge> : a.allClubs ? <StatusBadge>All clubs</StatusBadge> : a.clubIds.map((id) => <StatusBadge key={id}>{clubName.get(id) ?? "Club"}</StatusBadge>)}
                  {!a.isOwner && a.canViewNutrition && <StatusBadge tone="info">Nutrition</StatusBadge>}
                  {!a.isOwner && (a.permissions.length === 0 ? <StatusBadge>View only</StatusBadge> : a.permissions.map((p) => <StatusBadge key={p} tone="accent">{ADMIN_PERMISSION_INFO[p].label}</StatusBadge>))}
                  {a.mfa ? <StatusBadge tone="success">Two-step on</StatusBadge> : a.isOwner ? <StatusBadge tone="warning">No two-step</StatusBadge> : null}
                </span>
              ),
            },
            { key: "status", header: "Status", cell: (a) => (a.status === "active" ? <StatusBadge tone="success">Active</StatusBadge> : <StatusBadge tone="danger">Disabled</StatusBadge>) },
            { key: "last", header: "Last sign-in", hideOnMobile: true, cell: (a) => (a.lastLoginAt ? formatDateTime(a.lastLoginAt, ctx.orgTimezone) : "Never") },
            {
              key: "actions",
              header: "",
              align: "right",
              cell: (a) =>
                a.id === ctx.id ? null : (
                  <span className="flex items-center justify-end gap-1.5">
                    <EditAdminDialog clubs={clubs} values={{ id: a.id, name: a.name, email: a.email, isOwner: a.isOwner, allClubs: a.allClubs, canViewNutrition: a.canViewNutrition, clubIds: a.clubIds, permissions: a.permissions }} />
                    <ResetAdminPasswordDialog adminId={a.id} email={a.email} />
                    {a.mfa && <ResetAdminMfaButton adminId={a.id} name={a.name} />}
                    <AdminStatusButton adminId={a.id} name={a.name} active={a.status === "active"} />
                  </span>
                ),
            },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
