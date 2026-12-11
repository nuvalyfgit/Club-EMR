import Link from "next/link";
import { Download, Search, Users } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { Pager, pageOffset, PAGE_SIZE } from "@/components/app/pager";
import { StatusBadge } from "@/components/app/status-badge";
import { inputClass } from "@/components/app/styles";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { DEFAULT_COUNTRY_CODE } from "@/lib/config";
import { formatDate, formatRelative } from "@/lib/format";
import { formatMobile, normalizeMobile } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { listMembers, type MemberListFilter, type MemberListSort } from "@/features/members/members.service";
import { currentNotice } from "@/features/members/registration.service";
import { MEMBER_STATUS_LABELS, memberStatusTone } from "@/features/attendance/visit-labels";
import { withClub } from "@/features/club/page-data";
import { dayRange } from "@/features/club/day-range";
import { AddMemberDialog } from "./MemberForms";
import { ActionButton } from "@/components/app/action-button";
import { checkOutAction } from "@/features/club/attendance.actions";
import { visitBillingSetup } from "@/features/club/billing-setup";
import { CheckInButton } from "./[id]/ProfileActions";

export const metadata = { title: "Members" };

const PACKAGE_FILTERS: { value: NonNullable<MemberListFilter["package"]>; label: string }[] = [
  { value: "active", label: "Package running" },
  { value: "ending", label: "Package ending soon" },
  { value: "ended", label: "Package ended, not renewed" },
  { value: "pending", label: "Waiting for payment" },
  { value: "none", label: "Never bought a package" },
];
const SORTS: { value: MemberListSort; label: string }[] = [
  { value: "newest", label: "Newest first" },
  { value: "name", label: "Name" },
  { value: "last_visit", label: "Last visit" },
  { value: "ends", label: "Package ends soonest" },
];
const IDLE = [7, 14, 30, 60] as const;

export default async function MembersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireClinic({ permission: "members:read" });
  const params = await searchParams;
  const q = params.q?.slice(0, 80) ?? "";
  const status = ["active", "inactive", "blocked"].includes(params.status ?? "") ? params.status : undefined;
  const filter: MemberListFilter = {
    package: PACKAGE_FILTERS.find((p) => p.value === params.package)?.value,
    owes: params.owes === "1" || undefined,
    inside: params.inside === "1" || undefined,
    idleDays: IDLE.find((d) => String(d) === params.idle),
  };
  const sort = SORTS.find((s) => s.value === params.sort)?.value ?? "newest";
  const offset = pageOffset(params.page);
  const canAdd = can(ctx, "members:write");
  // Reception checks members in and out from the list when a member can't use the QR code.
  const canDesk = can(ctx, "attendance:manage");
  const data = await withClub(ctx, async (tx, { club, rules, today }) => ({
    club,
    rules,
    today,
    notice: canAdd ? (await currentNotice(tx, club.id, rules)).text : "",
    ...(await listMembers(tx, { q, status, limit: PAGE_SIZE, offset, today: dayRange(today, today, club.timezone), todayDate: today, filter, sort, endingDays: rules["alerts.expiryDays"] })),
  }));
  const keep: Record<string, string | undefined> = { q: q || undefined, status, package: filter.package, owes: filter.owes ? "1" : undefined, inside: filter.inside ? "1" : undefined, idle: filter.idleDays ? String(filter.idleDays) : undefined, sort: sort === "newest" ? undefined : sort };
  const filtered = Boolean(q || status || filter.package || filter.owes || filter.inside || filter.idleDays);
  const exportQuery = new URLSearchParams(Object.entries(keep).filter((e): e is [string, string] => !!e[1])).toString();
  // A search that looks like a full mobile number and found nobody offers to add that person (UI-6).
  const typedMobile = q && data.total === 0 ? normalizeMobile(q, DEFAULT_COUNTRY_CODE) : null;
  const billing = canDesk ? visitBillingSetup(ctx, data.rules, data.club.currency, data.today) : null;
  const addProps = { ageRequired: data.rules["registration.ageRequired"], weightRequired: data.rules["registration.weightRequired"], noticeText: data.notice };

  return (
    <PageShell>
      <PageHeader
        icon={Users}
        eyebrow={data.club.displayName}
        title="Members"
        description={`${data.total} member${data.total === 1 ? "" : "s"}${filtered ? " match" : ""}${q ? ` "${q}"` : ""}.`}
        actions={
          <>
            {can(ctx, "reports:read") && (
              <a href={`/api/club/export/members${exportQuery ? `?${exportQuery}` : ""}`} className={buttonClass("secondary", "md")}>
                <Download className="h-4 w-4" aria-hidden /> Export CSV
              </a>
            )}
            {canAdd ? <AddMemberDialog {...addProps} /> : null}
          </>
        }
      />

      <Panel>
        <form role="search" className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
          <label className="sr-only" htmlFor="member-q">
            Search
          </label>
          <input id="member-q" name="q" defaultValue={q} placeholder="Name, member ID or last 4+ digits of mobile" className={cn(inputClass, "h-11 md:col-span-2")} autoFocus={!q && !filtered} />
          <select name="package" defaultValue={filter.package ?? ""} className={cn(inputClass, "h-11")} aria-label="Package">
            <option value="">Any package state</option>
            {PACKAGE_FILTERS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
          <select name="status" defaultValue={status ?? ""} className={cn(inputClass, "h-11")} aria-label="Account status">
            <option value="">Any account status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="blocked">Blocked</option>
          </select>
          <select name="idle" defaultValue={filter.idleDays ? String(filter.idleDays) : ""} className={cn(inputClass, "h-11")} aria-label="Not seen">
            <option value="">Seen any time</option>
            {IDLE.map((d) => (
              <option key={d} value={d}>
                Not seen in {d} days
              </option>
            ))}
          </select>
          <select name="sort" defaultValue={sort} className={cn(inputClass, "h-11")} aria-label="Sort">
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                Sort: {s.label}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap items-center gap-4 text-sm text-zinc-700 dark:text-zinc-300">
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" name="owes" value="1" defaultChecked={!!filter.owes} className="h-4 w-4 accent-(--accent-solid)" /> Owes money
            </label>
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" name="inside" value="1" defaultChecked={!!filter.inside} className="h-4 w-4 accent-(--accent-solid)" /> Inside now
            </label>
          </div>
          <div className="flex gap-2">
            <button type="submit" className={buttonClass("primary", "md", "flex-1")}>
              <Search className="h-4 w-4" aria-hidden /> Search
            </button>
            {filtered && (
              <Link href="/members" className={buttonClass("ghost", "md")}>
                Clear
              </Link>
            )}
          </div>
        </form>
      </Panel>

      <Panel flush>
        <DataTable
          rows={data.rows}
          rowKey={(r) => r.id}
          empty={
            <EmptyState
              icon={Users}
              title={filtered ? "No members match" : "No members yet"}
              description={filtered ? "Try part of the name, or the last digits of the mobile." : "Approved registrations and members added at the desk appear here."}
              action={typedMobile && canAdd ? <AddMemberDialog {...addProps} defaultMobile={q} /> : undefined}
            />
          }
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
                      {r.remaining} left{r.endsOn ? ` · until ${formatDate(r.endsOn, "UTC")}` : ""}
                    </span>
                  </span>
                ) : (
                  <span className="text-sm text-zinc-400">None running</span>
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
              header: <span className="sr-only">Status</span>,
              align: "right",
              cell: (r) => (
                <span className="flex justify-end gap-1">
                  {r.inside && <StatusBadge tone="success">Inside</StatusBadge>}
                  {r.status !== "active" && <StatusBadge tone={memberStatusTone(r.status)}>{MEMBER_STATUS_LABELS[r.status] ?? r.status}</StatusBadge>}
                </span>
              ),
            },
            ...(canDesk
              ? [
                  {
                    key: "desk",
                    header: <span className="sr-only">Check in or out</span>,
                    align: "right" as const,
                    cell: (r: (typeof data.rows)[number]) =>
                      r.status !== "active" ? null : r.inside ? (
                        <ActionButton action={checkOutAction} input={{ memberId: r.id }} successMessage={`${r.fullName} checked out`} aria-label={`Check out ${r.fullName}`}>
                          Check out
                        </ActionButton>
                      ) : (
                        <CheckInButton memberId={r.id} memberName={r.fullName} hasPackage={Boolean(r.packageName) && (r.remaining ?? 0) > 0} billing={billing} size="sm" />
                      ),
                  },
                ]
              : []),
          ]}
        />
        <Pager total={data.total} offset={offset} shown={data.rows.length} basePath="/members" params={keep} noun="members" />
      </Panel>
    </PageShell>
  );
}
