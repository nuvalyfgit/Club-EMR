import Link from "next/link";
import { Clock, Download, DoorOpen, Users, X } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { LiveRefresh } from "@/components/app/live-refresh";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { Pager, pageOffset, PAGE_SIZE } from "@/components/app/pager";
import { StatusBadge } from "@/components/app/status-badge";
import { inputClass } from "@/components/app/styles";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { formatDate, formatTime } from "@/lib/format";
import { addDaysToDateString, isValidDateString, weekdayLabel } from "@/lib/time";
import { cn } from "@/lib/utils";
import { autoCloseStale, countVisits, listVisits, visitTotals, type VisitFilter } from "@/features/attendance/attendance.service";
import { visitsByDay } from "@/features/reports/reports.service";
import { formatDuration } from "@/features/attendance/visit-rules";
import { VISIT_CLOSED_LABELS, visitBillingLabel, visitBillingTone } from "@/features/attendance/visit-labels";
import { getMember } from "@/features/members/members.service";
import { dayRange } from "@/features/club/day-range";
import { withClub } from "@/features/club/page-data";
import { VisitActions } from "./VisitActions";

export const metadata = { title: "Attendance" };

/** Days in the Daily visits panel when a single day is shown. */
const DAILY_DAYS = 14;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BILLING = ["covered", "to_bill", "billed", "free_trial", "waived"] as const;

function readFilter(params: Record<string, string | undefined>): VisitFilter {
  return {
    memberId: params.member && UUID.test(params.member) ? params.member : undefined,
    billing: BILLING.find((b) => b === params.billing),
    source: params.source === "member" || params.source === "reception" ? params.source : undefined,
    state: params.state === "open" || params.state === "closed" ? params.state : undefined,
  };
}

export default async function AttendancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireClinic({ permission: "attendance:read" });
  const params = await searchParams;
  const filter = readFilter(params);
  const offset = pageOffset(params.page);

  const data = await withClub(ctx, async (tx, { club, rules, today }) => {
    const to = params.to && isValidDateString(params.to) && params.to <= today ? params.to : today;
    let from = params.from && isValidDateString(params.from) ? params.from : to;
    if (from > to) from = to;
    if (from < addDaysToDateString(to, -366)) from = addDaysToDateString(to, -366);
    await autoCloseStale(tx, { rules, today, timeZone: club.timezone });
    const range = dayRange(from, to, club.timezone);
    // Daily visits: every day of the range (up to 92), or the last two weeks up to the day shown.
    const dailyFrom = from === to ? addDaysToDateString(to, -(DAILY_DAYS - 1)) : from < addDaysToDateString(to, -91) ? addDaysToDateString(to, -91) : from;
    const perDay = await visitsByDay(tx, dayRange(dailyFrom, to, club.timezone), club.timezone);
    const byDay = new Map(perDay.map((d) => [d.day, d]));
    const daily: { day: string; visits: number; members: number; avgMinutes: number | null }[] = [];
    for (let d = to; d >= dailyFrom; d = addDaysToDateString(d, -1)) daily.push(byDay.get(d) ?? { day: d, visits: 0, members: 0, avgMinutes: null });
    const member = filter.memberId ? await getMember(tx, filter.memberId) : null;
    return {
      club,
      today,
      from,
      to,
      daily,
      member,
      totals: await visitTotals(tx, range, filter),
      total: await countVisits(tx, range, filter),
      visits: await listVisits(tx, range, filter, PAGE_SIZE, offset),
    };
  });
  const tz = data.club.timezone;
  const single = data.from === data.to;
  const canManage = can(ctx, "attendance:manage");
  const canOverride = can(ctx, "attendance:override");
  const keep = { from: data.from, to: data.to, member: filter.memberId, billing: filter.billing, source: filter.source, state: filter.state };
  const query = (over: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...keep, ...over })) if (v) q.set(k, v);
    return q.toString();
  };
  const shift = (days: number) => `/attendance?${query({ from: addDaysToDateString(data.from, days), to: addDaysToDateString(data.from, days) })}`;
  const filtered = Boolean(filter.billing || filter.source || filter.state || filter.memberId);

  return (
    <PageShell>
      <LiveRefresh src="/api/live/club" />
      <PageHeader
        icon={DoorOpen}
        eyebrow={data.club.displayName}
        title="Attendance"
        description={single ? formatDate(data.from, "UTC") : `${formatDate(data.from, "UTC")} to ${formatDate(data.to, "UTC")}`}
        actions={
          can(ctx, "reports:read") ? (
            <a href={`/api/club/export/visits?${query({})}`} className={buttonClass("secondary", "md")}>
              <Download className="h-4 w-4" aria-hidden /> Export CSV
            </a>
          ) : undefined
        }
      />

      <Panel>
        <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
          {filter.memberId && <input type="hidden" name="member" value={filter.memberId} />}
          <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">
            From
            <input type="date" name="from" defaultValue={data.from} max={data.today} className={cn(inputClass, "mt-1.5 h-11 normal-case tracking-normal")} />
          </label>
          <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">
            To
            <input type="date" name="to" defaultValue={data.to} max={data.today} className={cn(inputClass, "mt-1.5 h-11 normal-case tracking-normal")} />
          </label>
          <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Billing
            <select name="billing" defaultValue={filter.billing ?? ""} className={cn(inputClass, "mt-1.5 h-11 normal-case tracking-normal")}>
              <option value="">All</option>
              {BILLING.map((b) => (
                <option key={b} value={b}>
                  {visitBillingLabel(b)}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Checked in by
            <select name="source" defaultValue={filter.source ?? ""} className={cn(inputClass, "mt-1.5 h-11 normal-case tracking-normal")}>
              <option value="">Anyone</option>
              <option value="member">Member (QR)</option>
              <option value="reception">Reception</option>
            </select>
          </label>
          <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">
            State
            <select name="state" defaultValue={filter.state ?? ""} className={cn(inputClass, "mt-1.5 h-11 normal-case tracking-normal")}>
              <option value="">All</option>
              <option value="open">Inside now</option>
              <option value="closed">Checked out</option>
            </select>
          </label>
          <button type="submit" className={buttonClass("primary", "md")}>
            Show
          </button>
        </form>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {single && (
            <>
              <Link href={shift(-1)} className={buttonClass("secondary", "sm")}>
                Previous day
              </Link>
              {data.from < data.today && (
                <Link href={shift(1)} className={buttonClass("secondary", "sm")}>
                  Next day
                </Link>
              )}
            </>
          )}
          {data.member && (
            <StatusBadge tone="accent">
              {data.member.fullName}
              <Link href={`/attendance?${query({ member: undefined })}`} aria-label="Show every member" className="ml-1">
                <X className="h-3 w-3" aria-hidden />
              </Link>
            </StatusBadge>
          )}
          {filtered && (
            <Link href={`/attendance?from=${data.from}&to=${data.to}`} className={buttonClass("ghost", "sm")}>
              Clear filters
            </Link>
          )}
        </div>
      </Panel>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Visits" value={data.totals.visits} icon={DoorOpen} hint={data.totals.open ? `${data.totals.open} inside now` : undefined} />
        <StatCard label="Members" value={data.totals.members} icon={Users} />
        <StatCard label="Average time inside" value={data.totals.avgMinutes !== null ? formatDuration(data.totals.avgMinutes) : "—"} icon={Clock} hint="Visits closed without a time are left out." />
      </div>

      <div className="grid gap-8 lg:grid-cols-3">
        <Panel flush title="Visits" description="Each check-in, with the times in and out. Undone and reversed visits are not counted above." className="lg:col-span-2">
          <DataTable
            rows={data.visits}
            rowKey={(v) => v.id}
            empty={<EmptyState icon={DoorOpen} title="No visits" description={filtered ? "No visits match these filters." : "Pick another day or a wider range."} />}
            columns={[
              {
                key: "member",
                header: "Member",
                sortValue: (v) => v.fullName,
                cell: (v) => (
                  <Link href={`/members/${v.memberId}`} className="hover:underline">
                    <span className="font-medium text-zinc-900 dark:text-zinc-100">{v.fullName}</span>
                    <span className="block font-mono text-xs text-zinc-500">{v.memberCode}</span>
                  </Link>
                ),
              },
              { key: "in", header: "In", sortValue: (v) => v.checkInAt, cell: (v) => (single ? formatTime(v.checkInAt, tz) : `${formatDate(v.checkInAt, tz)} ${formatTime(v.checkInAt, tz)}`) },
              { key: "out", header: "Out", cell: (v) => (v.status === "open" ? <StatusBadge tone="success">Inside</StatusBadge> : v.checkOutAt ? formatTime(v.checkOutAt, tz) : "—") },
              { key: "time", header: "Time", hideOnMobile: true, sortValue: (v) => (v.closedReason === "cancelled" ? null : v.durationMinutes), cell: (v) => (v.durationMinutes !== null && v.closedReason !== "cancelled" ? formatDuration(v.durationMinutes) : "—") },
              {
                key: "bill",
                header: "Billing",
                cell: (v) =>
                  v.closedReason === "cancelled" ? (
                    <StatusBadge>Undone</StatusBadge>
                  ) : v.reversedAt ? (
                    <span title={v.reverseReason ?? undefined}>
                      <StatusBadge tone="danger">Reversed</StatusBadge>
                    </span>
                  ) : (
                    <StatusBadge tone={visitBillingTone(v.billingStatus)}>{visitBillingLabel(v.billingStatus)}</StatusBadge>
                  ),
              },
              {
                key: "how",
                header: "In / out by",
                hideOnMobile: true,
                cell: (v) => (
                  <span className="text-xs text-zinc-500">
                    {v.checkInSource === "member" ? "Member" : "Reception"}
                    {v.closedReason && v.closedReason !== "cancelled" ? ` / ${VISIT_CLOSED_LABELS[v.closedReason] ?? v.closedReason}` : ""}
                  </span>
                ),
              },
              { key: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: (v) => <VisitActions visit={v} canManage={canManage} canOverride={canOverride} /> },
            ]}
          />
          <Pager total={data.total} offset={offset} shown={data.visits.length} basePath="/attendance" params={keep} noun="visits" />
        </Panel>

        <Panel flush title="Daily visits" description={single ? `The ${DAILY_DAYS} days up to ${formatDate(data.to, "UTC")}.` : "Each day in this range (up to 92 days)."}>
          <DataTable
            rows={data.daily}
            rowKey={(d) => d.day}
            empty={<p className="text-sm text-zinc-500">No visits in this range.</p>}
            columns={[
              {
                key: "day",
                header: "Date",
                cell: (d) => {
                  const shown = single && d.day === data.from;
                  return (
                    <Link href={`/attendance?${query({ from: d.day, to: d.day })}`} className="group" aria-current={shown ? "date" : undefined}>
                      <span className={cn("group-hover:underline", shown ? "font-semibold text-zinc-900 dark:text-zinc-100" : "text-zinc-700 dark:text-zinc-300")}>{formatDate(d.day, "UTC")}</span>
                      <span className="block text-xs text-zinc-500">
                        {d.day === data.today ? "Today" : weekdayLabel(d.day)}
                        {d.avgMinutes !== null ? ` · avg ${formatDuration(d.avgMinutes)}` : ""}
                      </span>
                    </Link>
                  );
                },
              },
              { key: "visits", header: "Visits", align: "right", cell: (d) => <span className={cn("font-semibold tabular-nums", d.visits === 0 ? "text-zinc-400" : "text-zinc-900 dark:text-zinc-100")}>{d.visits}</span> },
              { key: "members", header: "Members", align: "right", cell: (d) => <span className="tabular-nums">{d.members}</span> },
            ]}
          />
        </Panel>
      </div>
    </PageShell>
  );
}
