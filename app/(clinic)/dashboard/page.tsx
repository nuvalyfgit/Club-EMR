import Link from "next/link";
import { forbidden } from "next/navigation";
import { AlarmClock, DoorOpen, Gauge, Inbox, LogIn, MessageCircle, PhoneCall, Receipt, Search, Users } from "lucide-react";
import { ActionButton } from "@/components/app/action-button";
import { ButtonLink, buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { LiveRefresh } from "@/components/app/live-refresh";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { ReasonDialog } from "@/components/app/reason-dialog";
import { StatusBadge } from "@/components/app/status-badge";
import { inputClass } from "@/components/app/styles";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { formatRelative, formatTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { formatMobile, whatsappLink } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { autoCloseStale, countToBill, listOpenVisits } from "@/features/attendance/attendance.service";
import { durationMinutes, formatDuration, isOverdue } from "@/features/attendance/visit-rules";
import { collections, duesSummary } from "@/features/billing/billing.service";
import { listMembers } from "@/features/members/members.service";
import { countPending, listRequests } from "@/features/members/registration.service";
import { alertText, renewalAlerts, renewalRequests, visitsBetween } from "@/features/club/dashboard.service";
import { followupsDue } from "@/features/club/renewals.service";
import { dayRange } from "@/features/club/day-range";
import { withClub } from "@/features/club/page-data";
import { cancelVisitAction, checkOutAction, closeOverdueAction } from "@/features/club/attendance.actions";
import { BillVisitDialog } from "../billing/BillingForms";
import { CheckInButton, type BillingSetup } from "../members/[id]/ProfileActions";
import { visitBillingSetup } from "@/features/club/billing-setup";

export const metadata = { title: "Dashboard" };

const FIND_LIMIT = 6;

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ find?: string }> }) {
  const ctx = await requireClinic();
  if (!can(ctx, "attendance:read") && !can(ctx, "registrations:review")) forbidden();
  const canAttendance = can(ctx, "attendance:read");
  const canManage = can(ctx, "attendance:manage");
  const canReview = can(ctx, "registrations:review");
  const canBilling = can(ctx, "billing:read");
  const canSell = can(ctx, "billing:manage");
  const canMembers = can(ctx, "members:read");
  const find = (await searchParams).find?.trim().slice(0, 80) ?? "";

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
      asked: canMembers ? await renewalRequests(tx) : [],
      calls: canMembers ? (await followupsDue(tx, today, 100)).length : 0,
      found: find && canMembers && canManage ? await listMembers(tx, { q: find, status: "active", limit: FIND_LIMIT, today: range, todayDate: today, sort: "name" }) : null,
    };
  });
  const now = new Date();
  const tz = data.club.timezone;
  const r = data.rules;
  const billing: BillingSetup | null = visitBillingSetup(ctx, r, data.club.currency, data.today);
  const overdue = data.open.filter((v) => isOverdue(v.checkInAt, r["checkin.overdueHours"], now));

  return (
    <PageShell>
      <LiveRefresh src="/api/live/club" />
      <PageHeader icon={Gauge} eyebrow={data.club.displayName} title="Dashboard" description="Who is inside, who is waiting, and what needs attention today." />

      {canManage && canMembers && (
        <Panel title="Quick check-in" description="Type the last 4 digits of the mobile, a name or a member ID.">
          <form role="search" className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-56 flex-1">
              <span className="sr-only">Find a member to check in</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" aria-hidden />
              <input name="find" defaultValue={find} autoFocus={!find} inputMode="search" autoComplete="off" placeholder="Last 4 digits, name or ID" className={cn(inputClass, "h-11 pl-9")} />
            </label>
            <button type="submit" className={buttonClass("primary", "md")}>
              Find
            </button>
            {find && (
              <Link href="/dashboard" className={buttonClass("ghost", "md")}>
                Clear
              </Link>
            )}
          </form>
          {data.found && (
            <div className="mt-4">
              {data.found.rows.length === 0 ? (
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  Nobody active matches “{find}”.{" "}
                  <Link href={`/members?q=${encodeURIComponent(find)}`} className="text-(--accent-text) hover:underline">
                    Search all members
                  </Link>
                </p>
              ) : (
                <ul className="divide-y divide-zinc-100 rounded-2xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
                  {data.found.rows.map((m) => {
                    const hasPackage = m.packageName !== null && (m.remaining ?? 0) > 0;
                    return (
                      <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                        <Link href={`/members/${m.id}`} className="min-w-0 hover:underline">
                          <span className="font-medium text-zinc-900 dark:text-zinc-100">{m.fullName}</span>
                          <span className="block text-xs text-zinc-500">
                            {m.memberCode} · {formatMobile(m.mobile)} · {hasPackage ? `${m.packageName}, ${m.remaining} left` : "No package running"}
                          </span>
                        </Link>
                        {m.inside ? (
                          <span className="flex items-center gap-2">
                            <StatusBadge tone="success">Inside</StatusBadge>
                            <ActionButton action={checkOutAction} input={{ memberId: m.id }} successMessage={`${m.fullName} checked out`}>
                              Check out
                            </ActionButton>
                          </span>
                        ) : (
                          <CheckInButton memberId={m.id} memberName={m.fullName} hasPackage={hasPackage} billing={billing} />
                        )}
                      </li>
                    );
                  })}
                  {data.found.total > FIND_LIMIT && (
                    <li className="px-4 py-3 text-sm">
                      <Link href={`/members?q=${encodeURIComponent(find)}`} className="text-(--accent-text) hover:underline">
                        {data.found.total - FIND_LIMIT} more: see all matches
                      </Link>
                    </li>
                  )}
                </ul>
              )}
            </div>
          )}
        </Panel>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {canAttendance && <StatCard label="Inside now" value={data.open.length} icon={DoorOpen} hint={overdue.length ? <span className="text-red-600 dark:text-red-400">{overdue.length} overdue</span> : undefined} />}
        {canAttendance && <StatCard label="Visits today" value={data.visitsToday} icon={Users} />}
        {canReview && <StatCard label="Waiting for approval" value={data.pending} icon={Inbox} hint={data.pending ? <Link href="/requests" className="text-(--accent-text) hover:underline">Review now</Link> : undefined} />}
        {canMembers && !canReview && (
          <StatCard label="Calls due today" value={data.calls} icon={PhoneCall} hint={data.calls ? <Link href="/renewals?tab=today" className="text-(--accent-text) hover:underline">Open the call list</Link> : undefined} />
        )}
        {canBilling && (
          <StatCard
            label="Collected today"
            value={formatMoney(data.collected, data.club.currency)}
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

      {canAttendance && (
        <Panel
          flush
          title="Inside now"
          description={`Visits are marked overdue after ${r["checkin.overdueHours"]} hours.`}
          actions={
            canManage && overdue.length > 0 ? (
              <ActionButton action={closeOverdueAction} input={{}} variant="secondary" successMessage="Overdue visits closed">
                Close {overdue.length} overdue
              </ActionButton>
            ) : undefined
          }
        >
          <DataTable
            rows={data.open}
            rowKey={(v) => v.id}
            empty={<EmptyState icon={DoorOpen} title="Nobody is checked in" description="Members check in by scanning the club QR code, or with Quick check-in above." />}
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
              { key: "in", header: "Checked in", cell: (v) => formatTime(v.checkInAt, tz) },
              { key: "for", header: "Inside for", hideOnMobile: true, cell: (v) => formatDuration(durationMinutes(v.checkInAt, now)) },
              {
                key: "flags",
                header: <span className="sr-only">Notes</span>,
                cell: (v) => (
                  <span className="flex flex-wrap gap-1">
                    {v.billingStatus === "to_bill" && !v.invoiceId && <StatusBadge tone="warning">To bill</StatusBadge>}
                    {v.billingStatus === "free_trial" && <StatusBadge tone="info">Free trial</StatusBadge>}
                    {isOverdue(v.checkInAt, r["checkin.overdueHours"], now) && <StatusBadge tone="danger">Overdue</StatusBadge>}
                    {v.checkInSource === "reception" && <StatusBadge>By reception</StatusBadge>}
                  </span>
                ),
              },
              {
                key: "actions",
                header: <span className="sr-only">Actions</span>,
                align: "right",
                cell: (v) =>
                  canManage ? (
                    <span className="flex flex-wrap justify-end gap-1.5">
                      {billing && v.billingStatus === "to_bill" && !v.invoiceId && <BillVisitDialog visitId={v.id} memberName={v.fullName} {...billing} trigger="Bill" variant="secondary" size="sm" />}
                      <ActionButton action={checkOutAction} input={{ memberId: v.memberId }} successMessage={`${v.fullName} checked out`}>
                        Check out
                      </ActionButton>
                      <ReasonDialog
                        action={cancelVisitAction}
                        hidden={{ visitId: v.id }}
                        trigger="Undo"
                        variant="ghost"
                        title={`Undo ${v.fullName}'s check-in?`}
                        description="Use this for a check-in made by mistake. A package visit goes back to the package."
                        placeholder="Checked in the wrong member"
                        submitLabel="Undo check-in"
                        successMessage="Check-in undone"
                        destructive
                      />
                    </span>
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
                {data.requests.map((q) => (
                  <li key={q.id} className="flex items-center justify-between gap-4 px-6 py-4 lg:px-8">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">{q.fullName}</p>
                      <p className="text-xs text-zinc-500">
                        {formatMobile(q.mobile)} · {formatTime(q.submittedAt, tz)}
                      </p>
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
            title="Renewals"
            description={`Ended and not renewed, ending within ${r["alerts.expiryDays"]} days, or ${r["alerts.lowVisits"]} or fewer visits left.${data.calls ? ` ${data.calls} follow-up call${data.calls === 1 ? "" : "s"} due today.` : ""}`}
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
                  <li key={a.memberId} className="flex items-center justify-between gap-4 px-6 py-3 lg:px-8">
                    <Link href={`/members/${a.memberId}`} className="min-w-0 hover:underline">
                      <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">{a.fullName}</p>
                      <p className="text-xs text-zinc-500">Asked to renew on their phone {formatRelative(a.askedAt)}</p>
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
              <div className="p-6 lg:p-8">
                <EmptyState icon={AlarmClock} title="Nothing due" description="Members whose package is running out appear here." />
              </div>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {data.alerts.map((a) => (
                  <li key={a.memberId} className="flex items-center justify-between gap-4 px-6 py-4 lg:px-8">
                    <Link href={`/members/${a.memberId}`} className="min-w-0 hover:underline">
                      <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">{a.fullName}</p>
                      <p className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                        {a.packageName} ·<StatusBadge tone={a.reason === "ended" ? "danger" : "warning"}>{alertText(a)}</StatusBadge>
                      </p>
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
                          a.reason === "ended"
                            ? `Hello ${a.fullName.split(" ")[0]}, your ${a.packageName} at ${data.club.displayName} has ended. We would love to see you back: reply here or visit us to renew.`
                            : `Hello ${a.fullName.split(" ")[0]}, your ${a.packageName} at ${data.club.displayName} is ending soon. Reply here or visit us to renew.`,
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
