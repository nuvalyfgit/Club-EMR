import Link from "next/link";
import { Avatar } from "@/components/app/avatar";
import { AlarmClock, MessageCircle, PhoneCall, UserX } from "lucide-react";
import { buttonClass, ButtonLink } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { Pager, pageOffset, PAGE_SIZE } from "@/components/app/pager";
import { StatusBadge } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { formatDate, formatRelative } from "@/lib/format";
import { whatsappLink, formatMobile } from "@/lib/phone";
import { alertText, countEndingSoon, endingSoonDescription, renewalAlerts } from "@/features/club/dashboard.service";
import { countLapsed, followupsDue, lapsedMembers, latestFollowups, FOLLOWUP_TOPIC_LABELS, type FollowupTopic } from "@/features/club/renewals.service";
import { withClub } from "@/features/club/page-data";
import { FollowupDialog } from "./FollowupDialog";

export const metadata = { title: "Renewals" };

const WINDOWS = [30, 60, 90, 180] as const;
/** Most "ending soon" rows listed (the list is ordered by end date). */
const SOON_MAX = 500;

export default async function RenewalsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireClinic({ permission: "members:read" });
  const params = await searchParams;
  const tab = params.tab === "lapsed" || params.tab === "today" ? params.tab : "soon";
  const days = WINDOWS.find((w) => String(w) === params.days) ?? 60;
  const offset = pageOffset(params.page);
  const canFollow = can(ctx, "members:write");

  const data = await withClub(ctx, async (tx, { club, rules, today }) => {
    const soon = tab === "soon" ? await renewalAlerts(tx, today, rules, SOON_MAX) : [];
    const lapsed = tab === "lapsed" ? await lapsedMembers(tx, today, days, PAGE_SIZE, offset) : [];
    const lapsedTotal = await countLapsed(tx, today, days);
    const soonTotal = await countEndingSoon(tx, today, rules);
    const due = await followupsDue(tx, today, 200);
    const soonFollowups = await latestFollowups(tx, soon.map((s) => s.memberId));
    return { club, rules, today, soon, soonTotal, lapsed, lapsedTotal, due, soonFollowups };
  });
  const firstName = (name: string) => name.split(" ")[0];
  const club = data.club.displayName;
  const remind = (mobile: string, name: string, text: string) => (
    <a href={whatsappLink(mobile, text)} target="_blank" rel="noopener noreferrer" className={buttonClass("ghost", "sm")} aria-label={`Message ${name} on WhatsApp`}>
      <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp
    </a>
  );
  const memberCell = (r: { memberId: string; fullName: string; memberCode: string; mobile: string }) => (
    <Link href={`/members/${r.memberId}`} className="group flex items-center gap-3">
      <Avatar name={r.fullName} />
      <span className="min-w-0">
        <span className="block font-medium text-zinc-900 group-hover:underline dark:text-zinc-100">{r.fullName}</span>
        <span className="block text-xs text-zinc-500">
          <span className="font-mono">{r.memberCode}</span> · {formatMobile(r.mobile)}
        </span>
      </span>
    </Link>
  );
  const followCell = (f: { createdAt: Date; note: string | null; nextOn: string | null } | null | undefined) =>
    f ? (
      <span className="text-xs text-zinc-500">
        {formatRelative(f.createdAt)}
        {f.note ? `: ${f.note}` : ""}
        {f.nextOn ? <span className="block">Next: {formatDate(f.nextOn, "UTC")}</span> : null}
      </span>
    ) : (
      <span className="text-xs text-zinc-400">None yet</span>
    );

  return (
    <PageShell>
      <PageHeader icon={AlarmClock} title="Renewals" description="Who to remind before their package runs out, and who to call back." />

      <TabNav
        label="Renewal lists"
        active={tab}
        tabs={[
          { key: "soon", label: "Ending soon", href: "/renewals", badge: data.soonTotal ? <StatusBadge tone="warning">{data.soonTotal}</StatusBadge> : undefined },
          { key: "lapsed", label: "Ended, not renewed", href: `/renewals?tab=lapsed&days=${days}`, badge: data.lapsedTotal ? <StatusBadge tone="warning">{data.lapsedTotal}</StatusBadge> : undefined },
          { key: "today", label: "Call today", href: "/renewals?tab=today", badge: data.due.length ? <StatusBadge tone="danger">{data.due.length}</StatusBadge> : undefined },
        ]}
      />

      {tab === "soon" && (
        <Panel flush title="Ending soon" description={`${endingSoonDescription(data.rules)} A package past its last day moves to "Ended, not renewed".`}>
          <DataTable
            rows={data.soon}
            rowKey={(r) => r.memberId}
            empty={<EmptyState icon={AlarmClock} title="No one is running low" description="Members near the end of their package show up here, so you can call before it lapses." />}
            columns={[
              { key: "member", header: "Member", sortValue: (r) => r.fullName, cell: memberCell },
              { key: "package", header: "Package", hideOnMobile: true, cell: (r) => r.packageName },
              {
                key: "when",
                header: "Status",
                sortValue: (r) => r.daysLeft,
                cell: (r) => <StatusBadge tone={r.reason === "expiring" ? "warning" : "info"}>{alertText(r)}</StatusBadge>,
              },
              { key: "follow", header: "Last follow-up", hideOnMobile: true, cell: (r) => followCell(data.soonFollowups.get(r.memberId)) },
              {
                key: "actions",
                header: <span className="sr-only">Actions</span>,
                align: "right",
                cell: (r) => (
                  <span className="flex flex-wrap justify-end gap-1">
                    {remind(r.mobile, r.fullName, `Hello ${firstName(r.fullName)}, your ${r.packageName} at ${club} ${alertText(r)}. Reply here or visit us to renew.`)}
                    {canFollow && <FollowupDialog memberId={r.memberId} memberName={r.fullName} today={data.today} />}
                    <ButtonLink href={`/members/${r.memberId}?renew=1`} variant="secondary" size="sm">
                      Renew
                    </ButtonLink>
                  </span>
                ),
              },
            ]}
          />
          {data.soon.length >= SOON_MAX && <p className="border-t border-zinc-100 px-6 py-4 text-sm text-zinc-500 lg:px-8 dark:border-zinc-800">Showing the first {SOON_MAX}, ordered by end date.</p>}
        </Panel>
      )}

      {tab === "lapsed" && (
        <Panel
          flush
          title="Ended, not renewed"
          description="Members whose last package ended and who have bought nothing since. Newest endings first."
          actions={
            <form className="flex items-center gap-2">
              <input type="hidden" name="tab" value="lapsed" />
              <label htmlFor="days" className="text-sm text-zinc-500">
                Ended in the last
              </label>
              <select id="days" name="days" defaultValue={String(days)} className="h-9 rounded-xl border border-zinc-200 bg-white px-2 text-sm dark:border-zinc-700 dark:bg-zinc-900">
                {WINDOWS.map((w) => (
                  <option key={w} value={w}>
                    {w} days
                  </option>
                ))}
              </select>
              <button type="submit" className={buttonClass("secondary", "sm")}>
                Show
              </button>
            </form>
          }
        >
          <DataTable
            rows={data.lapsed}
            rowKey={(r) => r.memberId}
            empty={<EmptyState icon={UserX} title="No lapsed members" description={`Nobody's package ended in the last ${days} days without a renewal.`} />}
            columns={[
              { key: "member", header: "Member", sortValue: (r) => r.fullName, cell: memberCell },
              {
                key: "ended",
                header: "Ended",
                sortValue: (r) => r.endsOn,
                cell: (r) => (
                  <span>
                    {formatDate(r.endsOn, "UTC")}
                    <span className="block text-xs text-zinc-500">
                      {r.packageName}
                      {r.unused > 0 ? ` · ${r.unused} visit${r.unused === 1 ? "" : "s"} unused` : ""}
                    </span>
                  </span>
                ),
              },
              { key: "seen", header: "Last visit", hideOnMobile: true, sortValue: (r) => r.lastVisit, cell: (r) => (r.lastVisit ? formatRelative(r.lastVisit) : "Never") },
              { key: "follow", header: "Last follow-up", hideOnMobile: true, cell: (r) => followCell(r.lastFollowup) },
              {
                key: "actions",
                header: <span className="sr-only">Actions</span>,
                align: "right",
                cell: (r) => (
                  <span className="flex flex-wrap justify-end gap-1">
                    {remind(r.mobile, r.fullName, `Hello ${firstName(r.fullName)}, we miss you at ${club}! Your ${r.packageName} ended on ${formatDate(r.endsOn, "UTC")}. Reply here or visit us to renew.`)}
                    {canFollow && <FollowupDialog memberId={r.memberId} memberName={r.fullName} today={data.today} />}
                    <ButtonLink href={`/members/${r.memberId}?renew=1`} variant="secondary" size="sm">
                      Renew
                    </ButtonLink>
                  </span>
                ),
              },
            ]}
          />
          <Pager total={data.lapsedTotal} offset={offset} shown={data.lapsed.length} basePath="/renewals" params={{ tab: "lapsed", days: String(days) }} noun="members" />
        </Panel>
      )}

      {tab === "today" && (
        <Panel flush title="Call today" description="Members whose last follow-up agreed to try again today or earlier.">
          <DataTable
            rows={data.due}
            rowKey={(r) => r.memberId}
            empty={<EmptyState icon={PhoneCall} title="No calls planned for today" description="When you note a follow-up with a date, the member comes back here on that day." />}
            columns={[
              { key: "member", header: "Member", sortValue: (r) => r.fullName, cell: memberCell },
              { key: "topic", header: "About", hideOnMobile: true, cell: (r) => FOLLOWUP_TOPIC_LABELS[r.topic as FollowupTopic] ?? r.topic },
              {
                key: "plan",
                header: "Agreed",
                sortValue: (r) => r.nextOn,
                cell: (r) => (
                  <span className="text-sm">
                    {r.nextOn ? formatDate(r.nextOn, "UTC") : "—"}
                    {r.note && <span className="block text-xs text-zinc-500">{r.note}</span>}
                  </span>
                ),
              },
              {
                key: "actions",
                header: <span className="sr-only">Actions</span>,
                align: "right",
                cell: (r) => (
                  <span className="flex flex-wrap justify-end gap-1">
                    <a href={`tel:+${r.mobile}`} className={buttonClass("ghost", "sm")} aria-label={`Call ${r.fullName}`}>
                      <PhoneCall className="h-4 w-4" aria-hidden /> Call
                    </a>
                    {canFollow && <FollowupDialog memberId={r.memberId} memberName={r.fullName} topic={r.topic} today={data.today} variant="secondary" />}
                  </span>
                ),
              },
            ]}
          />
        </Panel>
      )}
    </PageShell>
  );
}
