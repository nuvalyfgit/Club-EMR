import { redirect } from "next/navigation";
import { UserCog } from "lucide-react";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { requireAdmin } from "@/lib/auth/admin-session";
import { formatDateTime } from "@/lib/format";
import { listStaff } from "@/features/staff/staff.service";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub } from "@/features/admin/page-data";
import { clubRoles } from "@/features/admin/org-admin.service";
import { AddStaffDialog, EditStaffDialog, ReissuePasswordDialog, ResetTwoStepButton, StaffStatusButton } from "./StaffForms";

export const metadata = { title: "Staff" };

export default async function AdminStaffPage({ searchParams }: { searchParams: Promise<{ clubs?: string }> }) {
  const ctx = await requireAdmin();
  if (ctx.mustChangePassword) redirect("/admin/account");
  const clubs = await selectedClubs(ctx, (await searchParams).clubs);
  const rows = await forEachClub(ctx, clubs, async (tx) => ({ staff: await listStaff(tx), roles: await clubRoles(tx) }));
  const roles = rows[0]?.data.roles ?? [];

  return (
    <PageShell>
      <PageHeader
        icon={UserCog}
        eyebrow={ctx.orgName}
        title="Staff"
        description="Each club has its own staff accounts. Staff sign in at their club's login link."
        actions={clubs.length > 0 ? <AddStaffDialog clubs={clubs} roles={roles} /> : undefined}
      />
      {rows.length === 0 && <EmptyState icon={UserCog} title="No clubs selected" description="Choose clubs with the picker at the top." />}
      {rows.map(({ club, scope, data }) => (
        <Panel key={club.id} flush title={scope.club.displayName} description={`${data.staff.filter((s) => s.status === "active").length} active`}>
          <DataTable
            rows={data.staff}
            rowKey={(s) => s.id}
            empty={<EmptyState icon={UserCog} title="No staff yet" description="Add a Club Manager first." />}
            columns={[
              {
                key: "name",
                header: "Name",
                cell: (s) => (
                  <span>
                    <span className="font-medium text-zinc-900 dark:text-zinc-100">{s.firstName} {s.lastName}</span>
                    <span className="block text-xs text-zinc-500">{s.email}</span>
                  </span>
                ),
              },
              { key: "roles", header: "Roles", cell: (s) => <span className="flex flex-wrap gap-1">{s.roles.map((r) => <StatusBadge key={r.key} tone="accent">{r.name}</StatusBadge>)}</span> },
              {
                key: "status",
                header: "Status",
                hideOnMobile: true,
                cell: (s) => (
                  <span className="flex flex-wrap gap-1">
                    {s.status === "active" ? <StatusBadge tone="success">Active</StatusBadge> : <StatusBadge tone="danger">Disabled</StatusBadge>}
                    {s.mustChangePassword && <StatusBadge tone="warning">First sign-in pending</StatusBadge>}
                    {s.mfaEnabled && <StatusBadge>Two-step on</StatusBadge>}
                  </span>
                ),
              },
              { key: "last", header: "Last sign-in", hideOnMobile: true, cell: (s) => (s.lastLoginAt ? formatDateTime(s.lastLoginAt, scope.club.timezone) : "Never") },
              {
                key: "actions",
                header: "",
                align: "right",
                cell: (s) => (
                  <span className="flex items-center justify-end gap-1.5">
                    <EditStaffDialog clubId={club.id} roles={data.roles} values={{ id: s.id, firstName: s.firstName, lastName: s.lastName, email: s.email, phone: s.phone ?? "", title: s.title ?? "", roles: s.roles.map((r) => r.key) }} />
                    <ReissuePasswordDialog clubId={club.id} userId={s.id} email={s.email} />
                    {s.mfaEnabled && <ResetTwoStepButton clubId={club.id} userId={s.id} name={s.firstName} />}
                    <StaffStatusButton clubId={club.id} userId={s.id} name={`${s.firstName} ${s.lastName}`} active={s.status === "active"} />
                  </span>
                ),
              },
            ]}
          />
        </Panel>
      ))}
    </PageShell>
  );
}
