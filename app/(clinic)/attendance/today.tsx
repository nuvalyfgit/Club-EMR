// Attendance → Today: the reception desk. Find a member and check them in;
// they move to "Inside now", where reception checks them out; then they are
// listed under "Checked out today". Check-ins from members' phones (QR) show
// up here too, live.
import Link from "next/link";
import { Clock, DoorOpen, LogOut, Search, Smartphone, UserCheck } from "lucide-react";
import { ActionButton } from "@/components/app/action-button";
import { Avatar } from "@/components/app/avatar";
import { DataTable } from "@/components/app/data-table";
import { LiveSearch } from "@/components/app/live-search";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { Pager, pageOffset } from "@/components/app/pager";
import { StatusBadge } from "@/components/app/status-badge";
import { LiveRefresh } from "@/components/app/live-refresh";
import { can, type ClinicContext } from "@/lib/auth/clinic-session";
import { formatDate, formatTime } from "@/lib/format";
import { formatMobile } from "@/lib/phone";
import { autoCloseStale, listOpenVisits, listVisits, visitTotals } from "@/features/attendance/attendance.service";
import { durationMinutes, formatDuration, isOverdue } from "@/features/attendance/visit-rules";
import { VISIT_CLOSED_LABELS, visitBillingLabel, visitBillingTone } from "@/features/attendance/visit-labels";
import { listMembers } from "@/features/members/members.service";
import { listPlans } from "@/features/billing/billing.service";
import { visitBillingSetup } from "@/features/club/billing-setup";
import { closeOverdueAction } from "@/features/club/attendance.actions";
import { dayRange } from "@/features/club/day-range";
import { withClub } from "@/features/club/page-data";
import { BillVisitDialog } from "../billing/BillingForms";
import { CheckInButton } from "./CheckInButton";
import { VisitActions } from "./VisitActions";

/** Members listed per page in the Check in panel. */
const DESK_PAGE = 15;

/**
 * When an open visit began, as a person would say it: "In 9:40 am · 35 min"
 * today, and "Since Tue 1:17 am" for a visit left open from an earlier day
 * (not "84 h 13 min").
 */
function sinceText(checkInAt: Date, now: Date, tz: string): string {
  const minutes = durationMinutes(checkInAt, now);
  if (minutes < 12 * 60) return `In ${formatTime(checkInAt, tz)} · ${formatDuration(minutes)}`;
  const day = new Date(checkInAt).toLocaleDateString("en-IN", { weekday: "short", timeZone: tz });
  return `Since ${day} ${formatTime(checkInAt, tz)}`;
}

/** "10-day · 5 visits left", "6-day · all visits used". */
function packageLine(name: string | null, remaining: number | null, startsOn: string | null, today: string): string {
  if (name === null) return "No package running";
  if (startsOn !== null && startsOn > today) return `${name} · starts ${formatDate(startsOn, "UTC")}`;
  const left = remaining ?? 0;
  if (left <= 0) return `${name} · all visits used`;
  return `${name} · ${left} visit${left === 1 ? "" : "s"} left`;
}

export async function AttendanceToday({ ctx, params, tabs }: { ctx: ClinicContext; params: Record<string, string | undefined>; tabs: React.ReactNode }) {
  const q = params.q?.trim().slice(0, 80) ?? "";
  const offset = pageOffset(params.page, DESK_PAGE);
  const canManage = can(ctx, "attendance:manage");
  const canOverride = can(ctx, "attendance:override");
  const canSell = can(ctx, "billing:manage");

  const data = await withClub(ctx, async (tx, { club, rules, today }) => {
    await autoCloseStale(tx, { rules, today, timeZone: club.timezone });
    const range = dayRange(today, today, club.timezone);
    // No search: the members with a package running today. A search looks at every active member.
    const found = await listMembers(tx, { q: q || undefined, status: "active", limit: DESK_PAGE, offset, today: range, todayDate: today, filter: q ? {} : { package: "active" }, sort: "name" });
    const visits = await listVisits(tx, range, { state: "closed" }, 300, 0);
    return {
      club,
      rules,
      today,
      found,
      open: await listOpenVisits(tx),
      done: visits.filter((v) => v.closedReason !== "cancelled"),
      totals: await visitTotals(tx, range),
      canSellHere: canSell && (await listPlans(tx)).length > 0,
    };
  });
  const tz = data.club.timezone;
  const r = data.rules;
  const now = new Date();
  const billing = canManage ? visitBillingSetup(ctx, r, data.club.currency, data.today) : null;
  const freeTrial = can(ctx, "attendance:free_trial") && r["checkin.freeTrials"] > 0;
  const overdue = data.open.filter((v) => isOverdue(v.checkInAt, r["checkin.overdueHours"], now));
  const checkedOut = data.done.filter((v) => !v.reversedAt).length;

  return (
    <PageShell>
      <LiveRefresh src="/api/live/club" />
      <PageHeader icon={DoorOpen} title="Attendance" description={formatDate(data.today, "UTC")} />
      {tabs}

      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        <StatCard lead label="Inside now" value={data.open.length} icon={DoorOpen} hint={overdue.length ? <span className="text-red-700 dark:text-red-400">{overdue.length} forgot to check out</span> : undefined} />
        <StatCard label="Checked in today" value={data.totals.visits} icon={UserCheck} hint={data.totals.members !== data.totals.visits ? `${data.totals.members} members` : undefined} />
        <StatCard label="Checked out" value={checkedOut} icon={LogOut} hint={data.totals.avgMinutes !== null ? `About ${formatDuration(data.totals.avgMinutes)} each` : undefined} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel flush title="Check in" description={q ? undefined : `${data.found.total} member${data.found.total === 1 ? "" : "s"} with a package running`}>
          <div className="border-b border-zinc-100 px-5 py-3 lg:px-6 dark:border-zinc-800">
            <LiveSearch defaultValue={q} label="Find a member" placeholder="Name, member ID or mobile" autoFocus />
          </div>
          {data.found.rows.length === 0 ? (
            <div className="p-6 lg:p-8">
              <EmptyState
                icon={Search}
                title={q ? `No one called “${q}”` : "No packages running yet"}
                description={q ? "Try part of the name, or the last 4 digits of their mobile. Inactive members are not listed." : "Type a name above to find anyone who has come in."}
              />
            </div>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {data.found.rows.map((m) => {
                const startsLater = m.startsOn !== null && m.startsOn > data.today;
                const hasPackage = m.packageName !== null && (m.remaining ?? 0) > 0 && !startsLater;
                const done = r["checkin.oncePerDay"] && m.doneToday;
                return (
                  <li key={m.id} className="flex items-center justify-between gap-3 px-5 py-2.5 lg:px-6">
                    <Link href={`/members/${m.id}`} className="group flex min-w-0 items-center gap-3">
                      <Avatar name={m.fullName} />
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-zinc-900 group-hover:underline dark:text-zinc-100">{m.fullName}</span>
                        <span className="block truncate text-xs text-zinc-500">
                          {packageLine(m.packageName, m.remaining, m.startsOn, data.today)}
                          <span className="hidden sm:inline"> · {formatMobile(m.mobile)}</span>
                        </span>
                      </span>
                    </Link>
                    {m.inside ? (
                      <StatusBadge tone="success">Inside</StatusBadge>
                    ) : canManage ? (
                      <CheckInButton
                        memberId={m.id}
                        memberName={m.fullName}
                        hasPackage={hasPackage}
                        billing={billing}
                        size="sm"
                        doneToday={done}
                        renewHref={data.canSellHere ? `/members/${m.id}?renew=1&checkin=1&back=attendance` : null}
                        freeTrial={freeTrial}
                      />
                    ) : done ? (
                      <StatusBadge tone="success">Visit done today</StatusBadge>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
          <Pager total={data.found.total} offset={offset} shown={data.found.rows.length} basePath="/attendance" params={{ q: q || undefined }} noun="members" size={DESK_PAGE} />
        </Panel>

        <Panel
          flush
          title={`Inside now (${data.open.length})`}
          actions={
            canManage && overdue.length > 0 ? (
              <ActionButton action={closeOverdueAction} input={{}} variant="secondary" successMessage="Overdue visits closed">
                Close {overdue.length} overdue
              </ActionButton>
            ) : undefined
          }
        >
          {data.open.length === 0 ? (
            <div className="p-5 lg:p-6">
              <EmptyState icon={DoorOpen} title="The club is empty right now" description="When someone checks in, here or on their phone, they show up here." />
            </div>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {data.open.map((v) => {
                const late = isOverdue(v.checkInAt, r["checkin.overdueHours"], now);
                return (
                  <li key={v.id} className={late ? "bg-red-50/40 dark:bg-red-950/10" : undefined}>
                    <div className="flex items-center justify-between gap-3 px-5 py-2.5 lg:px-6">
                      <Link href={`/members/${v.memberId}`} className="group flex min-w-0 items-center gap-3">
                        <Avatar name={v.fullName} />
                        <span className="min-w-0">
                          <span className="flex items-center gap-2">
                            <span className="truncate font-medium text-zinc-900 group-hover:underline dark:text-zinc-100">{v.fullName}</span>
                            {v.checkInSource === "member" && <Smartphone className="h-3.5 w-3.5 flex-shrink-0 text-zinc-400" aria-label="Checked in on their phone" />}
                          </span>
                          <span className={late ? "block truncate text-xs text-red-700 dark:text-red-400" : "block truncate text-xs text-zinc-500"}>
                            {sinceText(v.checkInAt, now, tz)}
                            {late && " · forgot to check out?"}
                            {v.billingStatus === "free_trial" && " · free trial"}
                          </span>
                        </span>
                      </Link>
                      <span className="flex flex-shrink-0 items-center gap-1">
                        {billing && v.billingStatus === "to_bill" && !v.invoiceId && <BillVisitDialog visitId={v.id} memberName={v.fullName} {...billing} trigger="Bill" variant="ghost" size="sm" />}
                        <VisitActions visit={{ ...v, status: "open", closedReason: null, reversedAt: null }} canManage={canManage} canOverride={canOverride} />
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      <Panel flush title={`Checked out today (${checkedOut})`}>
        <DataTable
          rows={data.done}
          rowKey={(v) => v.id}
          empty={<EmptyState icon={Clock} title="No one has left yet" description="Each finished visit lands here, with its times and billing." />}
          columns={[
            {
              key: "member",
              header: "Member",
              cell: (v) => (
                <Link href={`/members/${v.memberId}`} className="group flex items-center gap-3">
                  <Avatar name={v.fullName} size="sm" />
                  <span className="font-medium text-zinc-900 group-hover:underline dark:text-zinc-100">{v.fullName}</span>
                </Link>
              ),
            },
            { key: "in", header: "In", cell: (v) => formatTime(v.checkInAt, tz) },
            { key: "out", header: "Out", cell: (v) => (v.checkOutAt ? formatTime(v.checkOutAt, tz) : "—") },
            { key: "time", header: "Time", hideOnMobile: true, cell: (v) => (v.durationMinutes !== null ? formatDuration(v.durationMinutes) : "—") },
            {
              key: "bill",
              header: "Billing",
              cell: (v) =>
                v.reversedAt ? (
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
                  {v.checkInSource === "member" ? "Phone" : "Reception"}
                  {v.closedReason ? ` / ${VISIT_CLOSED_LABELS[v.closedReason] ?? v.closedReason}` : ""}
                </span>
              ),
            },
            {
              key: "actions",
              header: <span className="sr-only">Actions</span>,
              align: "right",
              cell: (v) => (
                <span className="flex flex-wrap justify-end gap-1.5">
                  {billing && v.billingStatus === "to_bill" && !v.invoiceId && !v.reversedAt && <BillVisitDialog visitId={v.id} memberName={v.fullName} {...billing} trigger="Bill" variant="ghost" size="sm" />}
                  <VisitActions visit={v} canManage={canManage} canOverride={canOverride} />
                </span>
              ),
            },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
