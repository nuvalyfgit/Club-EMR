import Link from "next/link";
import { forbidden } from "next/navigation";
import { AlarmClock, DoorOpen, Gauge, Inbox, MessageCircle, Receipt, Search, Users } from "lucide-react";
import { ActionButton } from "@/components/app/action-button";
import { ButtonLink, buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { LiveRefresh } from "@/components/app/live-refresh";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { inputClass } from "@/components/app/styles";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { formatTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { formatMobile, whatsappLink } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { autoCloseStale, countToBill, listOpenVisits } from "@/features/attendance/attendance.service";
import { durationMinutes, formatDuration, isOverdue } from "@/features/attendance/visit-rules";
import { collections } from "@/features/billing/billing.service";
import { countPending, listRequests } from "@/features/members/registration.service";
import { renewalAlerts, visitsBetween } from "@/features/club/dashboard.service";
import { dayRange } from "@/features/club/day-range";
import { withClub } from "@/features/club/page-data";
import { checkOutAction } from "@/features/club/attendance.actions";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const ctx = await requireClinic();
  if (!can(ctx, "attendance:read") && !can(ctx, "registrations:review")) forbidden();
  const canAttendance = can(ctx, "attendance:read");
  const canManage = can(ctx, "attendance:manage");
  const canReview = can(ctx, "registrations:review");
  const canBilling = can(ctx, "billing:read");

  const data = await withClub(ctx, async (tx, { club, rules, today }) => {
    const range = dayRange(today, today, club.timezone);
    if (canAttendance) await autoCloseStale(tx, { rules, today, timeZone: club.timezone });
    return {
      club,
      rules,
      open: canAttendance ? await listOpenVisits(tx) : [],
      visitsToday: canAttendance ? await visitsBetween(tx, range) : 0,
      pending: canReview ? await countPending(tx) : 0,
      requests: canReview ? (await listRequests(tx, ["pending"])).slice(0, 5) : [],
      toBill: canBilling ? await countToBill(tx) : 0,
      collected: canBilling ? (await collections(tx, range)).total : "0",
      alerts: canAttendance ? await renewalAlerts(tx, today, rules, 8) : [],
    };
  });
  const now = new Date();
  const tz = data.club.timezone;

  return (
    <PageShell>
      <LiveRefresh src="/api/live/club" />
      <PageHeader
        icon={Gauge}
        eyebrow={data.club.displayName}
        title="Reception"
        description="Who is inside, who is waiting, and what needs attention today."
        actions={
          <form action="/members" role="search" className="flex items-center gap-2">
            <label className="sr-only" htmlFor="quick-find">
              Find a member
            </label>
            <input id="quick-find" name="q" placeholder="Name, mobile or member ID" className={cn(inputClass, "h-11 w-64")} />
            <button type="submit" className={buttonClass("secondary", "md")} aria-label="Search members">
              <Search className="h-4 w-4" />
            </button>
          </form>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {canAttendance && <StatCard label="Inside now" value={data.open.length} icon={DoorOpen} />}
        {canAttendance && <StatCard label="Visits today" value={data.visitsToday} icon={Users} />}
        {canReview && <StatCard label="Waiting for approval" value={data.pending} icon={Inbox} hint={data.pending ? <Link href="/requests" className="text-(--accent-text) hover:underline">Review now</Link> : undefined} />}
        {canBilling && <StatCard label="Collected today" value={formatMoney(data.collected, data.club.currency)} icon={Receipt} hint={data.toBill ? `${data.toBill} visit${data.toBill === 1 ? "" : "s"} to bill` : undefined} />}
      </div>

      {canAttendance && (
        <Panel flush title="Inside now" description={`Visits are marked overdue after ${data.rules["checkin.overdueHours"]} hours.`}>
          <DataTable
            rows={data.open}
            rowKey={(r) => r.id}
            empty={<EmptyState icon={DoorOpen} title="Nobody is checked in" description="Members check in by scanning the club QR code, or from their profile here." />}
            columns={[
              {
                key: "member",
                header: "Member",
                cell: (r) => (
                  <Link href={`/members/${r.memberId}`} className="hover:underline">
                    <span className="font-medium text-zinc-900 dark:text-zinc-100">{r.fullName}</span>
                    <span className="block font-mono text-xs text-zinc-500">{r.memberCode}</span>
                  </Link>
                ),
              },
              { key: "in", header: "Checked in", cell: (r) => formatTime(r.checkInAt, tz) },
              { key: "for", header: "Inside for", hideOnMobile: true, cell: (r) => formatDuration(durationMinutes(r.checkInAt, now)) },
              {
                key: "flags",
                header: "",
                cell: (r) => (
                  <span className="flex flex-wrap gap-1">
                    {r.billingStatus === "to_bill" && <StatusBadge tone="warning">To bill</StatusBadge>}
                    {r.billingStatus === "free_trial" && <StatusBadge tone="info">Free trial</StatusBadge>}
                    {isOverdue(r.checkInAt, data.rules["checkin.overdueHours"], now) && <StatusBadge tone="danger">Overdue</StatusBadge>}
                    {r.checkInSource === "reception" && <StatusBadge>By reception</StatusBadge>}
                  </span>
                ),
              },
              {
                key: "actions",
                header: "",
                align: "right",
                cell: (r) =>
                  canManage ? (
                    <ActionButton action={checkOutAction} input={{ memberId: r.memberId }} successMessage={`${r.fullName} checked out`}>
                      Check out
                    </ActionButton>
                  ) : null,
              },
            ]}
          />
        </Panel>
      )}

      <div className="grid gap-8 lg:grid-cols-2">
        {canReview && (
          <Panel flush title="Waiting for approval" actions={<ButtonLink href="/requests" variant="secondary" size="sm">All requests</ButtonLink>}>
            {data.requests.length === 0 ? (
              <div className="p-6 lg:p-8">
                <EmptyState icon={Inbox} title="No new requests" description="New members register by scanning the club QR code." />
              </div>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {data.requests.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-4 px-6 py-4 lg:px-8">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">{r.fullName}</p>
                      <p className="text-xs text-zinc-500">
                        {formatMobile(r.mobile)} · {formatTime(r.submittedAt, tz)}
                      </p>
                    </div>
                    <ButtonLink href={`/requests#${r.id}`} variant="secondary" size="sm">
                      Review
                    </ButtonLink>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}

        {canAttendance && (
          <Panel flush title="Renewals due" description={`Packages ending within ${data.rules["alerts.expiryDays"]} days or with ${data.rules["alerts.lowVisits"]} or fewer visits left.`}>
            {data.alerts.length === 0 ? (
              <div className="p-6 lg:p-8">
                <EmptyState icon={AlarmClock} title="Nothing due" description="Members whose package is running out appear here." />
              </div>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {data.alerts.map((a) => (
                  <li key={a.memberId} className="flex items-center justify-between gap-4 px-6 py-4 lg:px-8">
                    <Link href={`/members/${a.memberId}`} className="min-w-0 hover:underline">
                      <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">{a.fullName}</p>
                      <p className="text-xs text-zinc-500">
                        {a.packageName} ·{" "}
                        {a.reason === "expiring" ? (a.daysLeft === 0 ? "ends today" : `ends in ${a.daysLeft} day${a.daysLeft === 1 ? "" : "s"}`) : `${a.remaining} visit${a.remaining === 1 ? "" : "s"} left`}
                      </p>
                    </Link>
                    <a
                      href={whatsappLink(a.mobile, `Hello ${a.fullName.split(" ")[0]}, your ${a.packageName} at ${data.club.displayName} is ending soon. Reply here or visit us to renew.`)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={buttonClass("ghost", "sm")}
                      aria-label={`Message ${a.fullName} on WhatsApp`}
                    >
                      <MessageCircle className="h-4 w-4" /> Remind
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}
      </div>
    </PageShell>
  );
}
