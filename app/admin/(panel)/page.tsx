import Link from "next/link";
import { redirect } from "next/navigation";
import { AlarmClock, Building2, DoorOpen, Gauge, Inbox, Receipt, Users } from "lucide-react";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { requireAdmin } from "@/lib/auth/admin-session";
import { formatMoney, fromMinor, toMinor } from "@/lib/money";
import { autoCloseStale, countToBill, listOpenVisits } from "@/features/attendance/attendance.service";
import { collections } from "@/features/billing/billing.service";
import { countPending } from "@/features/members/registration.service";
import { renewalAlerts, visitsBetween } from "@/features/club/dashboard.service";
import { dayRange } from "@/features/club/day-range";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub } from "@/features/admin/page-data";
import { clubCounts } from "@/features/admin/org-admin.service";

export const metadata = { title: "Dashboard" };

export default async function AdminDashboardPage() {
  const ctx = await requireAdmin({ allowPendingPasswordChange: true });
  if (ctx.mustChangePassword) redirect("/admin/account");
  const clubs = await selectedClubs(ctx);

  const rows = await forEachClub(ctx, clubs, async (tx, { club, rules, today }) => {
    const range = dayRange(today, today, club.timezone);
    await autoCloseStale(tx, { rules, today, timeZone: club.timezone });
    const [open, visitsToday, pending, toBill, collected, alerts, counts] = [
      await listOpenVisits(tx),
      await visitsBetween(tx, range),
      await countPending(tx),
      await countToBill(tx),
      await collections(tx, range),
      await renewalAlerts(tx, today, rules, 500),
      await clubCounts(tx),
    ];
    return { inside: open.length, visitsToday, pending, toBill, collected: collected.total, renewals: alerts.length, members: counts.members, staff: counts.staff };
  });

  const currency = rows[0]?.scope.club.currency ?? "INR";
  const sum = (pick: (d: (typeof rows)[number]["data"]) => number) => rows.reduce((n, r) => n + pick(r.data), 0);
  const collectedTotal = fromMinor(rows.reduce((n, r) => n + toMinor(r.data.collected), 0));

  return (
    <PageShell>
      <PageHeader
        icon={Gauge}
        eyebrow={ctx.orgName}
        title="Today across your clubs"
        description={clubs.length === ctx.clubs.length ? `All ${clubs.length} club${clubs.length === 1 ? "" : "s"}.` : `${clubs.length} of ${ctx.clubs.length} clubs selected.`}
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Inside now" value={sum((d) => d.inside)} icon={DoorOpen} />
        <StatCard label="Visits today" value={sum((d) => d.visitsToday)} icon={Users} />
        <StatCard label="Collected today" value={formatMoney(collectedTotal, currency)} icon={Receipt} hint={sum((d) => d.toBill) ? `${sum((d) => d.toBill)} visits to bill` : undefined} />
        <StatCard label="Waiting for approval" value={sum((d) => d.pending)} icon={Inbox} hint={sum((d) => d.renewals) ? `${sum((d) => d.renewals)} renewals due` : undefined} />
      </div>

      <Panel flush title="By club" description="Figures for today in each club's own time zone.">
        <DataTable
          rows={rows}
          rowKey={(r) => r.club.id}
          empty={<EmptyState icon={Building2} title="No clubs selected" description="Choose clubs with the picker at the top." />}
          columns={[
            {
              key: "club",
              header: "Club",
              cell: (r) => (
                <Link href={`/admin/clubs/${r.club.id}`} className="hover:underline">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">{r.scope.club.displayName}</span>
                  <span className="block font-mono text-xs text-zinc-500">{r.club.code}</span>
                </Link>
              ),
            },
            { key: "inside", header: "Inside", align: "right", cell: (r) => r.data.inside },
            { key: "visits", header: "Visits today", align: "right", cell: (r) => r.data.visitsToday },
            { key: "collected", header: "Collected", align: "right", cell: (r) => formatMoney(r.data.collected, r.scope.club.currency) },
            { key: "members", header: "Active members", align: "right", hideOnMobile: true, cell: (r) => r.data.members },
            {
              key: "attention",
              header: "Needs attention",
              hideOnMobile: true,
              cell: (r) => (
                <span className="flex flex-wrap gap-1">
                  {r.data.pending > 0 && <StatusBadge tone="warning">{r.data.pending} to approve</StatusBadge>}
                  {r.data.toBill > 0 && <StatusBadge tone="warning">{r.data.toBill} to bill</StatusBadge>}
                  {r.data.renewals > 0 && (
                    <StatusBadge tone="info">
                      <AlarmClock className="mr-1 inline h-3 w-3" aria-hidden />
                      {r.data.renewals} renewals
                    </StatusBadge>
                  )}
                  {r.club.status !== "active" && <StatusBadge tone="danger">Suspended</StatusBadge>}
                  {r.data.pending + r.data.toBill + r.data.renewals === 0 && r.club.status === "active" && <span className="text-xs text-zinc-400">All clear</span>}
                </span>
              ),
            },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
