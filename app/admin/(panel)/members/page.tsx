import Link from "next/link";
import { redirect } from "next/navigation";
import { Download, Search, Users } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { Pager, pageOffset, PAGE_SIZE } from "@/components/app/pager";
import { StatusBadge } from "@/components/app/status-badge";
import { inputClass } from "@/components/app/styles";
import { requireAdmin } from "@/lib/auth/admin-session";
import { formatDate } from "@/lib/format";
import { formatMobile } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { listMembers, type MemberListFilter } from "@/features/members/members.service";
import { MEMBER_STATUS_LABELS, memberStatusTone } from "@/features/attendance/visit-labels";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub } from "@/features/admin/page-data";
import { dayRange } from "@/features/club/day-range";

export const metadata = { title: "Members" };

/** Across several clubs a page is cut after merging: deeper pages need a search or filter. */
const MAX_MERGED_OFFSET = 2000;
const PACKAGE_FILTERS: Record<string, string> = { active: "Package running", ending: "Package ending soon", ended: "Package ended", none: "Never bought one", pending: "Waiting for payment" };

export default async function AdminMembersPage({ searchParams }: { searchParams: Promise<{ q?: string; clubs?: string; status?: string; package?: string; owes?: string; page?: string }> }) {
  const ctx = await requireAdmin();
  if (ctx.mustChangePassword) redirect("/admin/account");
  const sp = await searchParams;
  const q = sp.q?.trim().slice(0, 100) ?? "";
  const status = sp.status && sp.status in MEMBER_STATUS_LABELS ? sp.status : "";
  const pkg = sp.package && sp.package in PACKAGE_FILTERS ? (sp.package as NonNullable<MemberListFilter["package"]>) : undefined;
  const owes = sp.owes === "1";
  const filter: MemberListFilter = { package: pkg, owes: owes || undefined };
  const clubs = await selectedClubs(ctx, sp.clubs);
  let offset = pageOffset(sp.page);
  const merged = clubs.length > 1;
  const tooDeep = merged && offset > MAX_MERGED_OFFSET;
  if (tooDeep) offset = MAX_MERGED_OFFSET;
  const pages = await forEachClub(ctx, clubs, (tx, scope) =>
    listMembers(tx, {
      q: q || undefined,
      status: status || undefined,
      // One club pages in the database; several are merged newest first, then cut.
      limit: merged ? offset + PAGE_SIZE : PAGE_SIZE,
      offset: merged ? 0 : offset,
      today: dayRange(scope.today, scope.today, scope.club.timezone),
      todayDate: scope.today,
      filter,
      sort: "newest",
      endingDays: scope.rules["alerts.expiryDays"],
    }),
  );
  const all = pages
    .flatMap((p) => p.data.rows.map((m) => ({ ...m, clubId: p.club.id, clubName: p.scope.club.displayName, tz: p.scope.club.timezone })))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const rows = merged ? all.slice(offset, offset + PAGE_SIZE) : all;
  const total = pages.reduce((n, p) => n + p.data.total, 0);
  const keep = { q: q || undefined, clubs: sp.clubs, status: status || undefined, package: pkg, owes: owes ? "1" : undefined };
  const exportQs = new URLSearchParams(Object.entries(keep).filter((e): e is [string, string] => Boolean(e[1]))).toString();
  const filtered = Boolean(q || status || pkg || owes);

  return (
    <PageShell>
      <PageHeader
        icon={Users}
        eyebrow={ctx.orgName}
        title="Members"
        description={filtered ? `${total.toLocaleString()} match${total === 1 ? "" : "es"}${q ? ` for “${q}”` : ""}.` : `${total.toLocaleString()} members in the selected clubs, newest first.`}
        actions={
          <a href={`/api/admin/export/members${exportQs ? `?${exportQs}` : ""}`} className={buttonClass("secondary", "md")} download>
            <Download className="h-4 w-4" aria-hidden /> Export CSV
          </a>
        }
      />
      <form role="search" aria-label="Find members" className="flex flex-wrap items-center gap-2">
        {sp.clubs && <input type="hidden" name="clubs" value={sp.clubs} />}
        <label className="relative min-w-56 flex-1">
          <span className="sr-only">Find a member</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" aria-hidden />
          <input name="q" defaultValue={q} placeholder="Name, mobile or member ID" className={cn(inputClass, "h-10 pl-9")} />
        </label>
        <select name="status" defaultValue={status} aria-label="Member status" className={cn(inputClass, "h-10 w-auto pr-8")}>
          <option value="">Any status</option>
          {Object.entries(MEMBER_STATUS_LABELS).map(([k, label]) => (
            <option key={k} value={k}>{label}</option>
          ))}
        </select>
        <select name="package" defaultValue={pkg ?? ""} aria-label="Package" className={cn(inputClass, "h-10 w-auto pr-8")}>
          <option value="">Any package</option>
          {Object.entries(PACKAGE_FILTERS).map(([k, label]) => (
            <option key={k} value={k}>{label}</option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
          <input type="checkbox" name="owes" value="1" defaultChecked={owes} className="h-4 w-4 accent-(--accent-solid)" />
          Owes money
        </label>
        <button type="submit" className={buttonClass("secondary", "md")}>Apply</button>
        {filtered && <Link href={sp.clubs ? `/admin/members?clubs=${encodeURIComponent(sp.clubs)}` : "/admin/members"} className={buttonClass("ghost", "md")}>Clear</Link>}
      </form>
      <Panel flush description={tooDeep ? "That page is too far back across several clubs. Search or filter to narrow the list." : undefined}>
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
                  {m.status !== "active" && <StatusBadge tone={memberStatusTone(m.status)}>{MEMBER_STATUS_LABELS[m.status] ?? m.status}</StatusBadge>}
                </span>
              ),
            },
          ]}
        />
        <Pager total={total} offset={offset} shown={rows.length} basePath="/admin/members" params={keep} noun="members" />
      </Panel>
    </PageShell>
  );
}
