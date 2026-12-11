import Link from "next/link";
import { redirect } from "next/navigation";
import { Building2, Printer } from "lucide-react";
import { ButtonLink } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { requireAdmin } from "@/lib/auth/admin-session";
import { forEachClub } from "@/features/admin/page-data";
import { clubCounts } from "@/features/admin/org-admin.service";
import { collections, duesSummary } from "@/features/billing/billing.service";
import { dayRange } from "@/features/club/day-range";
import { addDaysToDateString } from "@/lib/time";
import { formatDate } from "@/lib/format";
import { formatMoney, toMinor } from "@/lib/money";
import { lastCheckInAt } from "@/features/admin/admin-finance.service";
import { supportSentence } from "@/features/platform/support-contact";
import { AddClubDialog } from "./ClubForms";

export const metadata = { title: "Clubs" };

export default async function AdminClubsPage() {
  const ctx = await requireAdmin();
  if (ctx.mustChangePassword) redirect("/admin/account");
  // AD-15: money in over the last 30 days, what is owed today and the last check-in, per club.
  const rows = await forEachClub(ctx, ctx.clubs, async (tx, { club, today }) => ({
    ...(await clubCounts(tx)),
    revenue: (await collections(tx, dayRange(addDaysToDateString(today, -29), today, club.timezone))).total,
    owed: (await duesSummary(tx, today)).total,
    lastVisit: await lastCheckInAt(tx),
  }));
  const atLimit = ctx.maxClubs !== null && ctx.clubs.length >= ctx.maxClubs;

  return (
    <PageShell>
      <PageHeader
        icon={Building2}
        eyebrow={ctx.orgName}
        title="Clubs"
        description={ctx.maxClubs !== null ? `${ctx.clubs.length} of ${ctx.maxClubs} clubs on your plan.` : `${ctx.clubs.length} club${ctx.clubs.length === 1 ? "" : "s"}.`}
        actions={
          <div className="flex flex-wrap gap-2">
            {ctx.clubs.length > 0 && (
              <ButtonLink href="/admin/qr-sheet" variant="secondary">
                <Printer className="h-4 w-4" /> Print QR posters
              </ButtonLink>
            )}
            {ctx.isOwner && !atLimit && <AddClubDialog />}
          </div>
        }
      />
      <Panel flush>
        <DataTable
          rows={rows}
          rowKey={(r) => r.club.id}
          empty={<EmptyState icon={Building2} title="No clubs yet" description={ctx.isOwner ? "Add your first club to get its login link and QR code." : "Ask your organisation's owner to give you access to a club."} />}
          columns={[
            {
              key: "club",
              header: "Club",
              cell: (r) => (
                <Link href={`/admin/clubs/${r.club.id}`} className="hover:underline">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">{r.scope.club.displayName}</span>
                  <span className="block text-xs text-zinc-500">{r.scope.club.city ?? "—"}</span>
                </Link>
              ),
            },
            { key: "code", header: "Code", cell: (r) => <span className="font-mono text-xs">{r.club.code}</span> },
            { key: "members", header: "Active members", align: "right", cell: (r) => r.data.members },
            { key: "staff", header: "Staff", align: "right", hideOnMobile: true, cell: (r) => r.data.staff },
            { key: "revenue", header: "Last 30 days", align: "right", hideOnMobile: true, cell: (r) => formatMoney(r.data.revenue, r.scope.club.currency) },
            { key: "owed", header: "Owed", align: "right", cell: (r) => (toMinor(r.data.owed) > 0 ? formatMoney(r.data.owed, r.scope.club.currency) : <span className="text-zinc-400">—</span>) },
            { key: "last", header: "Last check-in", hideOnMobile: true, cell: (r) => (r.data.lastVisit ? formatDate(r.data.lastVisit, r.scope.club.timezone) : <span className="text-zinc-400">Never</span>) },
            {
              key: "status",
              header: "Status",
              cell: (r) =>
                r.club.status === "active" ? (
                  <StatusBadge tone="success">Active</StatusBadge>
                ) : (
                  <span title={r.club.suspendedBy === "organization" ? "Suspended by your owner: restore it on the club's page." : `Suspended by NuvaLyf: staff can't sign in and the club can't be changed. ${supportSentence()}`}>
                    <StatusBadge tone="danger">Suspended</StatusBadge>
                  </span>
                ),
            },
          ]}
        />
      </Panel>
      {atLimit && ctx.isOwner && <p className="text-sm text-zinc-500">Your plan&apos;s club limit is reached. Contact NuvaLyf to add more clubs.</p>}
    </PageShell>
  );
}
