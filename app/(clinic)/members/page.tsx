import Link from "next/link";
import { Search, Users } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { inputClass } from "@/components/app/styles";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { formatDate, formatRelative } from "@/lib/format";
import { formatMobile } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { listMembers } from "@/features/members/members.service";
import { withClub } from "@/features/club/page-data";
import { dayRange } from "@/features/club/day-range";
import { AddMemberDialog } from "./MemberForms";

export const metadata = { title: "Members" };

const PAGE = 50;

export default async function MembersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireClinic({ permission: "members:read" });
  const params = await searchParams;
  const q = params.q?.slice(0, 80) ?? "";
  const status = ["active", "inactive", "blocked"].includes(params.status ?? "") ? params.status : undefined;
  const page = Math.max(0, Number.parseInt(params.page ?? "0", 10) || 0);
  const data = await withClub(ctx, async (tx, { club, rules, today }) => ({
    club,
    rules,
    ...(await listMembers(tx, { q, status, limit: PAGE, offset: page * PAGE, today: dayRange(today, today, club.timezone) })),
  }));
  const tz = data.club.timezone;
  const link = (p: number) => `/members?${new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}), page: String(p) })}`;

  return (
    <PageShell>
      <PageHeader
        icon={Users}
        eyebrow={data.club.displayName}
        title="Members"
        description={`${data.total} member${data.total === 1 ? "" : "s"}${q ? ` matching "${q}"` : ""}.`}
        actions={can(ctx, "members:write") ? <AddMemberDialog ageRequired={data.rules["registration.ageRequired"]} weightRequired={data.rules["registration.weightRequired"]} /> : undefined}
      />

      <Panel>
        <form role="search" className="flex flex-col gap-3 sm:flex-row">
          <label className="sr-only" htmlFor="member-q">
            Search
          </label>
          <input id="member-q" name="q" defaultValue={q} placeholder="Name, member ID or last 4+ digits of mobile" className={cn(inputClass, "h-11 flex-1")} autoFocus={!q} />
          <select name="status" defaultValue={status ?? ""} className={cn(inputClass, "h-11 sm:w-44")} aria-label="Status">
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="blocked">Blocked</option>
          </select>
          <button type="submit" className={buttonClass("primary", "md")}>
            <Search className="h-4 w-4" /> Search
          </button>
        </form>
      </Panel>

      <Panel flush>
        <DataTable
          rows={data.rows}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={Users} title={q ? "No members match" : "No members yet"} description={q ? "Try part of the name, or the last digits of the mobile." : "Approved registrations and members added at the desk appear here."} />}
          columns={[
            {
              key: "name",
              header: "Member",
              cell: (r) => (
                <Link href={`/members/${r.id}`} className="group">
                  <span className="font-medium text-zinc-900 group-hover:underline dark:text-zinc-100">{r.fullName}</span>
                  <span className="block font-mono text-xs text-zinc-500">{r.memberCode}</span>
                </Link>
              ),
            },
            { key: "mobile", header: "Mobile", hideOnMobile: true, cell: (r) => formatMobile(r.mobile) },
            {
              key: "package",
              header: "Package",
              cell: (r) =>
                r.packageName ? (
                  <span className="text-sm">
                    {r.packageName}
                    <span className="block text-xs text-zinc-500">
                      {r.remaining} left{r.endsOn ? ` · until ${formatDate(r.endsOn, tz)}` : ""}
                    </span>
                  </span>
                ) : (
                  <span className="text-sm text-zinc-400">None</span>
                ),
            },
            {
              key: "visits",
              header: "Visits",
              align: "right",
              hideOnMobile: true,
              cell: (r) => (
                <span className="text-sm tabular-nums">
                  <span className={r.visitsTotal ? "font-semibold text-zinc-900 dark:text-zinc-100" : "text-zinc-400"}>{r.visitsTotal}</span>
                  {r.visitsToday > 0 && <span className="block text-xs text-emerald-600 dark:text-emerald-400">{r.visitsToday} today</span>}
                </span>
              ),
            },
            { key: "last", header: "Last visit", hideOnMobile: true, cell: (r) => (r.lastVisitAt ? formatRelative(r.lastVisitAt) : <span className="text-zinc-400">Never</span>) },
            {
              key: "status",
              header: "",
              align: "right",
              cell: (r) => (
                <span className="flex justify-end gap-1">
                  {r.inside && <StatusBadge tone="success">Inside</StatusBadge>}
                  {r.status !== "active" && <StatusBadge tone={r.status === "blocked" ? "danger" : "neutral"}>{r.status}</StatusBadge>}
                </span>
              ),
            },
          ]}
        />
        {(page > 0 || (page + 1) * PAGE < data.total) && (
          <div className="flex justify-between border-t border-zinc-100 px-6 py-4 lg:px-8 dark:border-zinc-800">
            {page > 0 ? (
              <Link href={link(page - 1)} className={buttonClass("secondary", "sm")}>
                Previous
              </Link>
            ) : (
              <span />
            )}
            {(page + 1) * PAGE < data.total && (
              <Link href={link(page + 1)} className={buttonClass("secondary", "sm")}>
                Next
              </Link>
            )}
          </div>
        )}
      </Panel>
    </PageShell>
  );
}
