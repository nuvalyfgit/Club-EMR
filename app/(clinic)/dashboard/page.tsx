import Link from "next/link";
import { forbidden } from "next/navigation";
import { AlarmClock, DoorOpen, Gauge, Inbox, LogIn, MessageCircle, PhoneCall, ReceiptIndianRupee as Receipt, Users } from "lucide-react";
import { Avatar } from "@/components/app/avatar";
import { ButtonLink, buttonClass } from "@/components/app/buttons";
import { InfoHint } from "@/components/app/info-hint";
import { LiveRefresh } from "@/components/app/live-refresh";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { formatRelative, formatTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { formatMobile, whatsappLink } from "@/lib/phone";
import { autoCloseStale, countToBill, listOpenVisits } from "@/features/attendance/attendance.service";
import { isOverdue } from "@/features/attendance/visit-rules";
import { collections, duesSummary } from "@/features/billing/billing.service";
import { countPending, listRequests } from "@/features/members/registration.service";
import { alertText, countEndingSoon, endingSoonDescription, renewalAlerts, renewalRequests, visitsBetween } from "@/features/club/dashboard.service";
import { countLapsed, followupsDue } from "@/features/club/renewals.service";
import { dayRange } from "@/features/club/day-range";
import { withClub } from "@/features/club/page-data";

export const metadata = { title: "Dashboard" };

/** "Good morning" by the club's own clock, not the server's. */
function greeting(now: Date, timeZone: string): string {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone }).format(now));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

export default async function DashboardPage() {
  const ctx = await requireClinic();
  if (!can(ctx, "attendance:read") && !can(ctx, "registrations:review")) forbidden();
  const canAttendance = can(ctx, "attendance:read");
  const canReview = can(ctx, "registrations:review");
  const canBilling = can(ctx, "billing:read");
  const canSell = can(ctx, "billing:manage");
  const canMembers = can(ctx, "members:read");

  const data = await withClub(ctx, async (tx, { club, rules, today }) => {
    const range = dayRange(today, today, club.timezone);
    if (canAttendance) await autoCloseStale(tx, { rules, today, timeZone: club.timezone });
    return {
      club,
      rules,
      today,
      open: canAttendance ? await listOpenVisits(tx) : [],
      visitsToday: canAttendance ? await visitsBetween(tx, range) : 0,
      pending: canReview ? await countPending(tx) : 0,
      requests: canReview ? (await listRequests(tx, ["pending"])).slice(0, 5) : [],
      toBill: canBilling ? await countToBill(tx) : 0,
      collected: canBilling ? (await collections(tx, range)).total : "0",
      dues: canBilling ? await duesSummary(tx, today) : null,
      alerts: canAttendance ? await renewalAlerts(tx, today, rules, 8) : [],
      endingTotal: canAttendance ? await countEndingSoon(tx, today, rules) : 0,
      lapsedTotal: canAttendance ? await countLapsed(tx, today, 60) : 0,
      asked: canMembers ? await renewalRequests(tx) : [],
      calls: canMembers ? (await followupsDue(tx, today, 100)).length : 0,
    };
  });
  const now = new Date();
  const tz = data.club.timezone;
  const r = data.rules;
  const overdue = data.open.filter((v) => isOverdue(v.checkInAt, r["checkin.overdueHours"], now));
  const firstName = ctx.displayName.trim().split(/\s+/)[0] || ctx.displayName;
  // One line that says how the day is going, in words.
  const summary = [
    canAttendance ? (data.open.length ? `${data.open.length} in the club right now` : "Nobody in the club right now") : null,
    canReview && data.pending ? `${data.pending} waiting for approval` : null,
    canAttendance && data.endingTotal ? `${data.endingTotal} package${data.endingTotal === 1 ? "" : "s"} ending soon` : null,
  ].filter(Boolean).join(" · ");
  const collectedNothing = Number(data.collected) === 0;

  return (
    <PageShell>
      <LiveRefresh src="/api/live/club" />
      <PageHeader
        icon={Gauge}
        title={`${greeting(now, tz)}, ${firstName}`}
        description={summary || undefined}
        actions={
          canAttendance ? (
            <ButtonLink href="/attendance" variant="primary">
              <DoorOpen className="h-4 w-4" aria-hidden /> Check in / out
            </ButtonLink>
          ) : undefined
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {canAttendance && (
          <StatCard
            lead
            label="Inside now"
            value={data.open.length}
            icon={DoorOpen}
            hint={
              <Link href="/attendance" className={overdue.length ? "text-red-600 hover:underline dark:text-red-400" : "text-(--accent-text) hover:underline"}>
                {overdue.length ? `${overdue.length} forgot to check out` : "Open Attendance"}
              </Link>
            }
          />
        )}
        {canAttendance && <StatCard label="Visits today" value={data.visitsToday} icon={Users} />}
        {canReview && <StatCard label="Waiting for approval" value={data.pending} icon={Inbox} hint={data.pending ? <Link href="/requests" className="text-(--accent-text) hover:underline">Review now</Link> : undefined} />}
        {canMembers && !canReview && (
          <StatCard label="Calls due today" value={data.calls} icon={PhoneCall} hint={data.calls ? <Link href="/renewals?tab=today" className="text-(--accent-text) hover:underline">Open the call list</Link> : undefined} />
        )}
        {canBilling && (
          <StatCard
            label="Collected today"
            value={collectedNothing ? <span className="text-lg font-medium text-zinc-400 sm:text-xl">Nothing yet</span> : formatMoney(data.collected, data.club.currency)}
            icon={Receipt}
            hint={
              data.dues?.invoices || data.toBill ? (
                <span className="flex flex-wrap gap-x-3">
                  {data.dues && data.dues.invoices > 0 && (
                    <Link href="/billing?tab=due" className={Number(data.dues.overdue) > 0 ? "text-red-600 hover:underline dark:text-red-400" : "text-(--accent-text) hover:underline"}>
                      {formatMoney(data.dues.total, data.club.currency)} in dues
                    </Link>
                  )}
                  {data.toBill > 0 && (
                    <Link href="/billing?tab=unbilled" className="text-(--accent-text) hover:underline">
                      {data.toBill} visit{data.toBill === 1 ? "" : "s"} to bill
                    </Link>
                  )}
                </span>
              ) : undefined
            }
          />
        )}
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        {canReview && (
          <Panel flush title="Waiting for approval" actions={<ButtonLink href="/requests" variant="secondary" size="sm">All requests</ButtonLink>}>
            {data.requests.length === 0 ? (
              <EmptyState icon={Inbox} title="All caught up" description="When someone scans the club QR code to join, they will wait here for you." />
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {data.requests.map((q) => (
                  <li key={q.id} className="flex items-center justify-between gap-4 px-5 py-3 lg:px-6">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name={q.fullName} />
                      <div className="min-w-0">
                        <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">{q.fullName}</p>
                        <p className="text-xs text-zinc-500">
                          {formatMobile(q.mobile)} · joined at {formatTime(q.submittedAt, tz)}
                        </p>
                      </div>
                    </div>
                    <ButtonLink href={`/requests#${q.id}`} variant="secondary" size="sm">
                      Review
                    </ButtonLink>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}

        {canAttendance && (
          <Panel
            flush
            title={
              <span className="inline-flex items-center gap-1">
                Ending soon ({data.endingTotal})
                <InfoHint>
                  {endingSoonDescription(r)} A package past its last day moves to Renewals → Ended, not renewed.
                </InfoHint>
              </span>
            }
            description={
              (canMembers && data.lapsedTotal > 0) || data.calls ? (
                <>
                  {canMembers && data.lapsedTotal > 0 && (
                    <Link href="/renewals?tab=lapsed" className="text-(--accent-text) hover:underline">
                      {data.lapsedTotal} ended, not renewed
                    </Link>
                  )}
                  {canMembers && data.lapsedTotal > 0 && data.calls ? " · " : ""}
                  {data.calls ? (
                    <Link href="/renewals?tab=today" className="text-(--accent-text) hover:underline">
                      {data.calls} call{data.calls === 1 ? "" : "s"} to make today
                    </Link>
                  ) : null}
                </>
              ) : undefined
            }
            actions={
              canMembers ? (
                <ButtonLink href="/renewals" variant="secondary" size="sm">
                  View all
                </ButtonLink>
              ) : undefined
            }
          >
            {data.asked.length > 0 && (
              <ul className="divide-y divide-zinc-100 border-b border-zinc-100 bg-amber-50/60 dark:divide-zinc-800 dark:border-zinc-800 dark:bg-amber-950/10">
                {data.asked.map((a) => (
                  <li key={a.memberId} className="flex items-center justify-between gap-4 px-5 py-3 lg:px-6">
                    <Link href={`/members/${a.memberId}`} className="group flex min-w-0 items-center gap-3">
                      <Avatar name={a.fullName} />
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-zinc-900 group-hover:underline dark:text-zinc-100">{a.fullName}</span>
                        <span className="block text-xs text-zinc-500">Asked to renew on their phone, {formatRelative(a.askedAt)}</span>
                      </span>
                    </Link>
                    {canSell && (
                      <ButtonLink href={`/members/${a.memberId}?renew=1`} variant="primary" size="sm">
                        Renew
                      </ButtonLink>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {data.alerts.length === 0 && data.asked.length === 0 ? (
              <EmptyState icon={AlarmClock} title="No renewals to chase" description="Everyone has days and visits left. Members running low will show up here." />
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {data.alerts.map((a) => (
                  <li key={a.memberId} className="flex items-center justify-between gap-4 px-5 py-3 lg:px-6">
                    <Link href={`/members/${a.memberId}`} className="group flex min-w-0 items-center gap-3">
                      <Avatar name={a.fullName} />
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-zinc-900 group-hover:underline dark:text-zinc-100">{a.fullName}</span>
                        <span className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                          {a.packageName} <StatusBadge tone="warning">{alertText(a)}</StatusBadge>
                        </span>
                      </span>
                    </Link>
                    <span className="flex shrink-0 gap-1">
                      {canSell && (
                        <ButtonLink href={`/members/${a.memberId}?renew=1`} variant="secondary" size="sm">
                          <LogIn className="h-4 w-4" aria-hidden /> Renew
                        </ButtonLink>
                      )}
                      <a
                        href={whatsappLink(
                          a.mobile,
                          `Hello ${a.fullName.split(" ")[0]}, your ${a.packageName} at ${data.club.displayName} is ending soon. Reply here or visit us to renew.`,
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={buttonClass("ghost", "sm")}
                        aria-label={`Message ${a.fullName} on WhatsApp`}
                        title="Remind on WhatsApp"
                      >
                        <MessageCircle className="h-4 w-4" aria-hidden />
                      </a>
                    </span>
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
