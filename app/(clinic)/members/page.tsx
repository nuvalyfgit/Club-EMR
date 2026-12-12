import Link from "next/link";
import { Download, SlidersHorizontal, Users } from "lucide-react";
import { Avatar } from "@/components/app/avatar";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { InfoHint } from "@/components/app/info-hint";
import { LiveSearch } from "@/components/app/live-search";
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
import { endingSoonDescription } from "@/features/club/dashboard.service";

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

/** The quick filters reception uses most, as one-tap chips with their counts. */
type Quick = "inside" | "ending" | "ended" | "owes";
const QUICK: { key: Quick; label: string; filter: MemberListFilter }[] = [
  { key: "inside", label: "Inside now", filter: { inside: true } },
  { key: "ending", label: "Ending soon", filter: { package: "ending" } },
  { key: "ended", label: "Ended, not renewed", filter: { package: "ended" } },
  { key: "owes", label: "Owes money", filter: { owes: true } },
];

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
  const data = await withClub(ctx, async (tx, { club, rules, today }) => {
    const range = dayRange(today, today, club.timezone);
    // Chip counts come from the same query as the list, so a chip's number is
    // always the number of rows it shows.
    const counts: Record<Quick, number> = { inside: 0, ending: 0, ended: 0, owes: 0 };
    for (const c of QUICK) {
      counts[c.key] = (await listMembers(tx, { limit: 1, offset: 0, today: range, todayDate: today, filter: c.filter, sort: "newest", alerts: rules })).total;
    }
    return {
      club,
      rules,
      today,
      counts,
      notice: canAdd ? (await currentNotice(tx, club.id, rules)).text : "",
      ...(await listMembers(tx, { q, status, limit: PAGE_SIZE, offset, today: range, todayDate: today, filter, sort, alerts: rules })),
    };
  });
  const keep: Record<string, string | undefined> = { q: q || undefined, status, package: filter.package, owes: filter.owes ? "1" : undefined, inside: filter.inside ? "1" : undefined, idle: filter.idleDays ? String(filter.idleDays) : undefined, sort: sort === "newest" ? undefined : sort };
  const filtered = Boolean(q || status || filter.package || filter.owes || filter.inside || filter.idleDays);
  const exportQuery = new URLSearchParams(Object.entries(keep).filter((e): e is [string, string] => !!e[1])).toString();
  // A search that looks like a full mobile number and found nobody offers to add that person (UI-6).
  const typedMobile = q && data.total === 0 ? normalizeMobile(q, DEFAULT_COUNTRY_CODE) : null;
  const quickOn = (key: Quick) => (key === "inside" ? !!filter.inside : key === "owes" ? !!filter.owes : filter.package === key);
  const moreOn = Boolean(status || filter.idleDays || sort !== "newest" || filter.package === "active" || filter.package === "pending" || filter.package === "none");
  /** A chip's link: turns that quick filter on (replacing another chip) or off; keeps the search and the other filters. */
  function chipHref(key: Quick): string {
    const next: Record<string, string | undefined> = { ...keep, inside: undefined, owes: undefined, package: filter.package === "ending" || filter.package === "ended" ? undefined : filter.package };
    if (!quickOn(key)) {
      if (key === "inside") next.inside = "1";
      else if (key === "owes") next.owes = "1";
      else next.package = key;
    }
    const qs = new URLSearchParams(Object.entries(next).filter((e): e is [string, string] => !!e[1])).toString();
    return qs ? `/members?${qs}` : "/members";
  }
  const addProps = { ageRequired: data.rules["registration.ageRequired"], weightRequired: data.rules["registration.weightRequired"], noticeText: data.notice, askHeardFrom: data.rules["registration.askReferredBy"] };

  return (
    <PageShell>
      <PageHeader
        icon={Users}
        title="Members"
        description={filtered ? `${data.total} of your members` : `${data.total} member${data.total === 1 ? "" : "s"}`}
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

      <div className="space-y-3">
        <LiveSearch defaultValue={q} label="Search members" placeholder="Name, member ID or mobile" keep={{ ...keep, q: undefined }} autoFocus={!q && !filtered} />
        <div className="flex flex-wrap items-center gap-2">
          {QUICK.map((c) => {
            const on = quickOn(c.key);
            return (
              <span key={c.key} className="inline-flex items-center">
                <Link
                  href={chipHref(c.key)}
                  aria-pressed={on}
                  className={cn(
                    "inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors",
                    on
                      ? "border-(--accent-soft-border) bg-(--accent-soft) text-(--accent-text)"
                      : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300",
                  )}
                >
                  {c.label}
                  <span className={cn("tabular-nums", on ? "text-(--accent-text)" : "text-zinc-400")}>{data.counts[c.key]}</span>
                </Link>
                {c.key === "ending" && <InfoHint>{endingSoonDescription(data.rules)}</InfoHint>}
              </span>
            );
          })}
          <details className="group relative" open={moreOn}>
            <summary className={cn(buttonClass("ghost", "sm"), "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>
              <SlidersHorizontal className="h-4 w-4" aria-hidden /> More filters
            </summary>
            <form className="mt-2 grid gap-3 rounded-2xl border border-zinc-200 bg-white p-4 sm:grid-cols-2 lg:w-[44rem] lg:grid-cols-4 dark:border-zinc-800 dark:bg-zinc-900">
              {q && <input type="hidden" name="q" value={q} />}
              {filter.inside && <input type="hidden" name="inside" value="1" />}
              {filter.owes && <input type="hidden" name="owes" value="1" />}
              <select name="package" defaultValue={filter.package ?? ""} className={cn(inputClass, "h-10")} aria-label="Package">
                <option value="">Any package state</option>
                {PACKAGE_FILTERS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
              <select name="status" defaultValue={status ?? ""} className={cn(inputClass, "h-10")} aria-label="Account status">
                <option value="">Any account status</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="blocked">Blocked</option>
              </select>
              <select name="idle" defaultValue={filter.idleDays ? String(filter.idleDays) : ""} className={cn(inputClass, "h-10")} aria-label="Not seen">
                <option value="">Seen any time</option>
                {IDLE.map((d) => (
                  <option key={d} value={d}>
                    Not seen in {d} days
                  </option>
                ))}
              </select>
              <select name="sort" defaultValue={sort} className={cn(inputClass, "h-10")} aria-label="Sort">
                {SORTS.map((s) => (
                  <option key={s.value} value={s.value}>
                    Sort: {s.label}
                  </option>
                ))}
              </select>
              <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
                <button type="submit" className={buttonClass("secondary", "sm")}>
                  Apply
                </button>
              </div>
            </form>
          </details>
          {filtered && (
            <Link href="/members" className="text-sm text-zinc-500 underline-offset-4 hover:text-zinc-900 hover:underline dark:hover:text-white">
              Clear all
            </Link>
          )}
        </div>
      </div>

      <Panel flush>
        <DataTable
          rows={data.rows}
          rowKey={(r) => r.id}
          empty={
            <EmptyState
              icon={Users}
              title={filtered ? (q ? `No one called “${q}”` : "Nobody fits these filters") : "No members yet"}
              description={filtered ? "Try part of the name, or the last digits of their mobile." : "Your first member arrives when someone scans the club QR code, or when you add them here."}
              action={typedMobile && canAdd ? <AddMemberDialog {...addProps} defaultMobile={q} /> : undefined}
            />
          }
          columns={[
            {
              key: "name",
              header: "Member",
              cell: (r) => (
                <Link href={`/members/${r.id}`} className="group flex items-center gap-3">
                  <Avatar name={r.fullName} />
                  <span className="min-w-0">
                    <span className="block font-medium text-zinc-900 group-hover:underline dark:text-zinc-100">{r.fullName}</span>
                    <span className="block font-mono text-xs text-zinc-500">{r.memberCode}</span>
                  </span>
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
                      {(r.remaining ?? 0) > 0 ? `${r.remaining} visit${r.remaining === 1 ? "" : "s"} left` : "All visits used"}
                      {r.endsOn ? ` · until ${formatDate(r.endsOn, "UTC")}` : ""}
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
                  {!r.inside && data.rules["checkin.oncePerDay"] && r.doneToday && <StatusBadge tone="success">Visit done today</StatusBadge>}
                  {r.status !== "active" && <StatusBadge tone={memberStatusTone(r.status)}>{MEMBER_STATUS_LABELS[r.status] ?? r.status}</StatusBadge>}
                </span>
              ),
            },
          ]}
        />
        <Pager total={data.total} offset={offset} shown={data.rows.length} basePath="/members" params={keep} noun="members" />
      </Panel>
    </PageShell>
  );
}
