import Link from "next/link";
import { DoorOpen } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { LiveRefresh } from "@/components/app/live-refresh";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { inputClass } from "@/components/app/styles";
import { requireClinic } from "@/lib/auth/clinic-session";
import { formatDate, formatTime } from "@/lib/format";
import { addDaysToDateString, isValidDateString } from "@/lib/time";
import { cn } from "@/lib/utils";
import { autoCloseStale, listVisits } from "@/features/attendance/attendance.service";
import { formatDuration } from "@/features/attendance/visit-rules";
import { dayRange } from "@/features/club/day-range";
import { withClub } from "@/features/club/page-data";
import { Clock, Users } from "lucide-react";

export const metadata = { title: "Attendance" };

const BILLING_LABEL: Record<string, string> = { covered: "Package", to_bill: "To bill", billed: "Billed", free_trial: "Free trial", waived: "Waived" };
const CLOSED_LABEL: Record<string, string> = { member: "Member", reception: "Reception", auto: "Closing time", cancelled: "Cancelled" };

export default async function AttendancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireClinic({ permission: "attendance:read" });
  const params = await searchParams;

  const data = await withClub(ctx, async (tx, { club, rules, today }) => {
    const to = params.to && isValidDateString(params.to) && params.to <= today ? params.to : today;
    let from = params.from && isValidDateString(params.from) ? params.from : to;
    if (from > to) from = to;
    if (from < addDaysToDateString(to, -92)) from = addDaysToDateString(to, -92);
    await autoCloseStale(tx, { rules, today, timeZone: club.timezone });
    return { club, today, from, to, visits: await listVisits(tx, dayRange(from, to, club.timezone), undefined, 1000) };
  });
  const tz = data.club.timezone;
  const counted = data.visits.filter((v) => v.closedReason !== "cancelled");
  const closed = counted.filter((v) => v.status === "closed" && v.durationMinutes !== null);
  const avg = closed.length ? Math.round(closed.reduce((n, v) => n + (v.durationMinutes ?? 0), 0) / closed.length) : null;
  const unique = new Set(counted.map((v) => v.memberId)).size;
  const single = data.from === data.to;
  const shift = (days: number) => `/attendance?from=${addDaysToDateString(data.from, days)}&to=${addDaysToDateString(data.from, days)}`;

  return (
    <PageShell>
      <LiveRefresh src="/api/live/club" />
      <PageHeader icon={DoorOpen} eyebrow={data.club.displayName} title="Attendance" description={single ? formatDate(data.from, tz) : `${formatDate(data.from, tz)} to ${formatDate(data.to, tz)}`} />

      <Panel>
        <form className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="block flex-1 text-xs font-semibold uppercase tracking-wider text-zinc-500">
            From
            <input type="date" name="from" defaultValue={data.from} max={data.today} className={cn(inputClass, "mt-1.5 h-11 normal-case tracking-normal")} />
          </label>
          <label className="block flex-1 text-xs font-semibold uppercase tracking-wider text-zinc-500">
            To
            <input type="date" name="to" defaultValue={data.to} max={data.today} className={cn(inputClass, "mt-1.5 h-11 normal-case tracking-normal")} />
          </label>
          <button type="submit" className={buttonClass("primary", "md")}>
            Show
          </button>
          {single && (
            <span className="flex gap-2">
              <Link href={shift(-1)} className={buttonClass("secondary", "md")}>
                Previous day
              </Link>
              {data.from < data.today && (
                <Link href={shift(1)} className={buttonClass("secondary", "md")}>
                  Next day
                </Link>
              )}
            </span>
          )}
        </form>
      </Panel>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Visits" value={counted.length} icon={DoorOpen} />
        <StatCard label="Members" value={unique} icon={Users} />
        <StatCard label="Average time inside" value={avg !== null ? formatDuration(avg) : "—"} icon={Clock} />
      </div>

      <Panel flush>
        <DataTable
          rows={data.visits}
          rowKey={(v) => v.id}
          empty={<EmptyState icon={DoorOpen} title="No visits" description="Pick another day or a wider range." />}
          columns={[
            {
              key: "member",
              header: "Member",
              cell: (v) => (
                <Link href={`/members/${v.memberId}`} className="hover:underline">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">{v.fullName}</span>
                  <span className="block font-mono text-xs text-zinc-500">{v.memberCode}</span>
                </Link>
              ),
            },
            { key: "in", header: "In", cell: (v) => (single ? formatTime(v.checkInAt, tz) : `${formatDate(v.checkInAt, tz)} ${formatTime(v.checkInAt, tz)}`) },
            { key: "out", header: "Out", cell: (v) => (v.status === "open" ? <StatusBadge tone="success">Inside</StatusBadge> : v.checkOutAt ? formatTime(v.checkOutAt, tz) : "—") },
            { key: "time", header: "Time", hideOnMobile: true, cell: (v) => (v.durationMinutes !== null && v.closedReason !== "cancelled" ? formatDuration(v.durationMinutes) : "—") },
            { key: "bill", header: "Billing", hideOnMobile: true, cell: (v) => (v.closedReason === "cancelled" ? <StatusBadge>Cancelled</StatusBadge> : <StatusBadge tone={v.billingStatus === "to_bill" ? "warning" : "neutral"}>{BILLING_LABEL[v.billingStatus] ?? v.billingStatus}</StatusBadge>) },
            {
              key: "how",
              header: "Checked in / out by",
              hideOnMobile: true,
              cell: (v) => (
                <span className="text-xs text-zinc-500">
                  {v.checkInSource === "member" ? "Member" : "Reception"}
                  {v.closedReason && v.closedReason !== "cancelled" ? ` / ${CLOSED_LABEL[v.closedReason] ?? v.closedReason}` : ""}
                </span>
              ),
            },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
