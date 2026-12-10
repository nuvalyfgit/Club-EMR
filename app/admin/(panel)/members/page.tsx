import Link from "next/link";
import { redirect } from "next/navigation";
import { Search, Users } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { inputClass } from "@/components/app/styles";
import { requireAdmin } from "@/lib/auth/admin-session";
import { formatDate } from "@/lib/format";
import { formatMobile } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { listMembers } from "@/features/members/members.service";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub } from "@/features/admin/page-data";
import { dayRange } from "@/features/club/day-range";

export const metadata = { title: "Members" };

export default async function AdminMembersPage({ searchParams }: { searchParams: Promise<{ q?: string; clubs?: string }> }) {
  const ctx = await requireAdmin();
  if (ctx.mustChangePassword) redirect("/admin/account");
  const sp = await searchParams;
  const q = sp.q?.trim().slice(0, 100) ?? "";
  const clubs = await selectedClubs(ctx, sp.clubs);
  const pages = await forEachClub(ctx, clubs, (tx, scope) =>
    listMembers(tx, { q: q || undefined, limit: q ? 50 : 20, today: dayRange(scope.today, scope.today, scope.club.timezone) }),
  );
  const rows = pages
    .flatMap((p) => p.data.rows.map((m) => ({ ...m, clubId: p.club.id, clubName: p.scope.club.displayName, tz: p.scope.club.timezone })))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const total = pages.reduce((n, p) => n + p.data.total, 0);

  return (
    <PageShell>
      <PageHeader
        icon={Users}
        eyebrow={ctx.orgName}
        title="Members"
        description={q ? `${total} match${total === 1 ? "" : "es"} for “${q}”.` : `${total.toLocaleString()} members in the selected clubs. Newest shown; search to find anyone.`}
        actions={
          <form role="search" className="flex items-center gap-2">
            {sp.clubs && <input type="hidden" name="clubs" value={sp.clubs} />}
            <label className="sr-only" htmlFor="member-q">Find a member</label>
            <input id="member-q" name="q" defaultValue={q} placeholder="Name, mobile or member ID" className={cn(inputClass, "h-11 w-64")} />
            <button type="submit" className={buttonClass("secondary", "md")} aria-label="Search">
              <Search className="h-4 w-4" />
            </button>
          </form>
        }
      />
      <Panel flush>
        <DataTable
          rows={rows}
          rowKey={(m) => `${m.clubId}:${m.id}`}
          empty={<EmptyState icon={Users} title={q ? "No members match" : "No members yet"} description={q ? "Try part of the name, the last 4 digits of the mobile, or the member ID." : undefined} />}
          columns={[
            {
              key: "name",
              header: "Member",
              cell: (m) => (
                <Link href={`/admin/members/${m.clubId}/${m.id}`} className="hover:underline">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">{m.fullName}</span>
                  <span className="block font-mono text-xs text-zinc-500">{m.memberCode}</span>
                </Link>
              ),
            },
            { key: "club", header: "Club", hideOnMobile: true, cell: (m) => m.clubName },
            { key: "mobile", header: "Mobile", hideOnMobile: true, cell: (m) => formatMobile(m.mobile) },
            {
              key: "package",
              header: "Package",
              cell: (m) =>
                m.packageName ? (
                  <span className="text-sm">
                    {m.packageName}
                    <span className="block text-xs text-zinc-500">{m.remaining} left · until {formatDate(m.endsOn, m.tz)}</span>
                  </span>
                ) : (
                  <span className="text-zinc-400">None</span>
                ),
            },
            {
              key: "visits",
              header: "Visits",
              align: "right",
              hideOnMobile: true,
              cell: (m) => (
                <span className="text-sm tabular-nums">
                  <span className={m.visitsTotal ? "font-semibold text-zinc-900 dark:text-zinc-100" : "text-zinc-400"}>{m.visitsTotal}</span>
                  {m.visitsToday > 0 && <span className="block text-xs text-emerald-600 dark:text-emerald-400">{m.visitsToday} today</span>}
                </span>
              ),
            },
            {
              key: "status",
              header: "",
              align: "right",
              cell: (m) => (
                <span className="flex justify-end gap-1">
                  {m.inside && <StatusBadge tone="success">Inside</StatusBadge>}
                  {m.status !== "active" && <StatusBadge>{m.status}</StatusBadge>}
                </span>
              ),
            },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
