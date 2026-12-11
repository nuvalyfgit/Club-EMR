import { redirect } from "next/navigation";
import { Download, Search, UserCog } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { inputClass } from "@/components/app/styles";
import { requireAdmin } from "@/lib/auth/admin-session";
import { hasAdminPermission } from "@/lib/access/admin-permissions";
import { isFull, seatText } from "@/lib/access/seats";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { listStaff } from "@/features/staff/staff.service";
import { getSeatUsage } from "@/features/staff/seats.service";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub } from "@/features/admin/page-data";
import { clubRoles } from "@/features/admin/org-admin.service";
import { AddStaffDialog, EditStaffDialog, StaffRowMenu, type RoleOption } from "./StaffForms";

export const metadata = { title: "Staff" };

/** RP-5: the Nutrition Coach role is only offered when the plan has the nutrition module. */
const MODULE_ROLES: Record<string, "nutrition"> = { coach: "nutrition" };

export default async function AdminStaffPage({ searchParams }: { searchParams: Promise<{ clubs?: string; q?: string; role?: string; show?: string }> }) {
  const ctx = await requireAdmin();
  if (ctx.mustChangePassword) redirect("/admin/account");
  const sp = await searchParams;
  const clubs = await selectedClubs(ctx, sp.clubs);
  const canManage = hasAdminPermission(ctx, "staff");
  const q = (sp.q ?? "").trim().toLowerCase().slice(0, 100);
  const roleFilter = sp.role && /^[a-z_]{1,50}$/.test(sp.role) ? sp.role : "";
  const showDisabled = sp.show === "all";

  const rows = await forEachClub(ctx, clubs, async (tx) => ({ staff: await listStaff(tx), roles: await clubRoles(tx), seats: await getSeatUsage(tx) }));
  const offered = (key: string) => !MODULE_ROLES[key] || ctx.modules.has(MODULE_ROLES[key]);
  const roleOptions = (roles: { key: string; name: string; description: string | null }[], seats: { key: string; used: number; limit: number | null }[]): RoleOption[] =>
    roles.filter((r) => offered(r.key)).map((r) => {
      const seat = seats.find((s) => s.key === r.key);
      return { ...r, seats: seat && seat.limit !== null ? seatText(seat) : undefined, full: seat ? isFull(seat) : false };
    });
  // Adding to several clubs at once: a role full in any of them is shown as full.
  const addRoles: RoleOption[] = (rows[0]?.data.roles ?? []).filter((r) => offered(r.key)).map((r) => {
    const fullIn = rows.filter((row) => row.data.seats.some((s) => s.key === r.key && isFull(s))).map((row) => row.scope.club.displayName);
    return { ...r, full: fullIn.length > 0 && fullIn.length === rows.length, seats: fullIn.length > 0 ? `Full at ${fullIn.join(", ")}` : undefined };
  });
  const allRoles = [...new Map(rows.flatMap((r) => r.data.roles).map((r) => [r.key, r.name])).entries()];
  const params = new URLSearchParams(Object.entries({ clubs: sp.clubs, q: sp.q, role: roleFilter, show: sp.show }).filter((e): e is [string, string] => Boolean(e[1]))).toString();

  return (
    <PageShell>
      <PageHeader
        icon={UserCog}
        eyebrow={ctx.orgName}
        title="Staff"
        description="Each club has its own staff accounts. Staff sign in at their club's login link."
        actions={
          <span className="flex gap-2">
            {clubs.length > 0 && (
              <a href={`/api/admin/export/staff${params ? `?${params}` : ""}`} className={buttonClass("secondary", "md")} download>
                <Download className="h-4 w-4" aria-hidden /> Export CSV
              </a>
            )}
            {clubs.length > 0 && canManage && <AddStaffDialog clubs={clubs} roles={addRoles} />}
          </span>
        }
      />
      <form role="search" aria-label="Find staff" className="flex flex-wrap items-center gap-2">
        {sp.clubs && <input type="hidden" name="clubs" value={sp.clubs} />}
        <label className="relative min-w-56 flex-1">
          <span className="sr-only">Name or email</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" aria-hidden />
          <input name="q" defaultValue={sp.q ?? ""} placeholder="Name or email" className={cn(inputClass, "h-10 pl-9")} />
        </label>
        <select name="role" defaultValue={roleFilter} aria-label="Role" className={cn(inputClass, "h-10 w-auto pr-8")}>
          <option value="">Every role</option>
          {allRoles.map(([key, name]) => (
            <option key={key} value={key}>{name}</option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
          <input type="checkbox" name="show" value="all" defaultChecked={showDisabled} className="h-4 w-4 accent-(--accent-solid)" />
          Show disabled
        </label>
        <button type="submit" className={buttonClass("secondary", "md")}>Apply</button>
      </form>
      {!canManage && <p className="text-sm text-zinc-500">You can see staff but not change them. Ask your organisation&apos;s owner for the Staff permission.</p>}
      {rows.length === 0 && <EmptyState icon={UserCog} title="No clubs selected" description="Choose clubs with the picker at the top." />}
      {rows.map(({ club, scope, data }) => {
        const staff = data.staff.filter(
          (s) =>
            (showDisabled || s.status === "active") &&
            (!roleFilter || s.roles.some((r) => r.key === roleFilter)) &&
            (!q || `${s.firstName} ${s.lastName} ${s.email}`.toLowerCase().includes(q)),
        );
        const hidden = data.staff.length - staff.length;
        const roles = roleOptions(data.roles, data.seats);
        // AD-7: places used per role, e.g. "Reception 2 of 2".
        const seatLine = data.seats.filter((s) => s.limit !== null && offered(s.key)).map((s) => `${s.name} ${seatText(s)}`).join(" · ");
        return (
          <Panel
            key={club.id}
            flush
            title={scope.club.displayName}
            description={[`${data.staff.filter((s) => s.status === "active").length} active`, seatLine, hidden > 0 ? `${hidden} hidden by the filters` : ""].filter(Boolean).join(" · ")}
          >
            <DataTable
              rows={staff}
              rowKey={(s) => s.id}
              empty={<EmptyState icon={UserCog} title={data.staff.length ? "Nobody matches" : "No staff yet"} description={data.staff.length ? "Change the search or tick Show disabled." : "Add a Club Manager first."} />}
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
                  cell: (s) =>
                    canManage ? (
                      <span className="flex items-center justify-end gap-1.5">
                        <EditStaffDialog
                          clubId={club.id}
                          // A held role stays listed even when the plan no longer offers it, so saving does not drop it.
                          roles={[...roles, ...data.roles.filter((r) => !offered(r.key) && s.roles.some((h) => h.key === r.key))]}
                          values={{ id: s.id, firstName: s.firstName, lastName: s.lastName, email: s.email, phone: s.phone ?? "", title: s.title ?? "", roles: s.roles.map((r) => r.key) }}
                        />
                        <StaffRowMenu clubId={club.id} userId={s.id} name={`${s.firstName} ${s.lastName}`} email={s.email} active={s.status === "active"} mfaEnabled={s.mfaEnabled} />
                      </span>
                    ) : null,
                },
              ]}
            />
          </Panel>
        );
      })}
    </PageShell>
  );
}
