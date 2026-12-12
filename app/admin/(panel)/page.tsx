import Link from "next/link";
import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { AlarmClock, Building2, CalendarDays, CheckCircle2, Circle, DoorOpen, Gauge, Inbox, ListChecks, ReceiptIndianRupee as Receipt, Users } from "lucide-react";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { requireAdmin } from "@/lib/auth/admin-session";
import { formatMoney, toMinor } from "@/lib/money";
import { countToBill, listOpenVisits } from "@/features/attendance/attendance.service";
import { periodTotals } from "@/features/reports/reports.service";
import { monthToDate } from "@/features/admin/week";
import { formatByCurrency } from "@/features/admin/money-by-currency";
import { collections } from "@/features/billing/billing.service";
import { countPending } from "@/features/members/registration.service";
import { renewalAlerts, visitsBetween } from "@/features/club/dashboard.service";
import { dayRange } from "@/features/club/day-range";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub } from "@/features/admin/page-data";
import { clubCounts } from "@/features/admin/org-admin.service";
import { cn } from "@/lib/utils";

export const metadata = { title: "Dashboard" };

export default async function AdminDashboardPage() {
  const ctx = await requireAdmin({ allowPendingPasswordChange: true });
  if (ctx.mustChangePassword) redirect("/admin/account");
  const clubs = await selectedClubs(ctx);

  // Read-only: stale visits are closed by the club itself, not by opening this page (AD-13).
  const rows = await forEachClub(ctx, clubs, async (tx, { club, rules, today }) => {
    const range = dayRange(today, today, club.timezone);
    const month = monthToDate(today);
    const [open, visitsToday, pending, toBill, collected, alerts, counts, mtd, lastMonth] = [
      await listOpenVisits(tx),
      await visitsBetween(tx, range),
      await countPending(tx),
      await countToBill(tx),
      await collections(tx, range),
      await renewalAlerts(tx, today, rules, 500),
      await clubCounts(tx),
      await periodTotals(tx, dayRange(month.from, month.to, club.timezone)),
      await periodTotals(tx, dayRange(month.prevFrom, month.prevTo, club.timezone)),
    ];
    // First-run checklist (XC-10): packages edited or added since the defaults were seeded.
    const [plans] = await tx.execute<{ reviewed: boolean }>(
      sql`select coalesce(bool_or(updated_at > created_at + interval '1 minute') or count(distinct date_trunc('hour', created_at)) > 1, false) as reviewed from app.membership_plans`,
    );
    const setup = { packages: Boolean(plans?.reviewed), details: Boolean(club.phone && club.addressLine), gst: Boolean(rules["billing.gstin"]), staff: counts.staff > 0, firstMember: counts.members > 0 };
    return { inside: open.length, visitsToday, pending, toBill, collected: collected.total, renewals: alerts.length, members: counts.members, staff: counts.staff, mtd, lastMonth, setup };
  });

  const currency = rows[0]?.scope.club.currency ?? "INR";
  const sum = (pick: (d: (typeof rows)[number]["data"]) => number) => rows.reduce((n, r) => n + pick(r.data), 0);
  // Never added across currencies: one figure per currency (AD-13).
  const acrossClubs = (pick: (d: (typeof rows)[number]["data"]) => string) => formatByCurrency(rows.map((r) => ({ currency: r.scope.club.currency, amount: pick(r.data) })), currency);
  const change = (now: number, before: number) => (before === 0 ? (now > 0 ? "new" : "–") : `${now >= before ? "+" : ""}${Math.round(((now - before) / before) * 100)}%`);
  const singleCurrency = new Set(rows.map((r) => r.scope.club.currency)).size <= 1;
  const mtdMoney = rows.reduce((n, r) => n + toMinor(r.data.mtd.collected), 0);
  const lastMoney = rows.reduce((n, r) => n + toMinor(r.data.lastMonth.collected), 0);

  // First-run checklist (XC-10): shown until every club has done the required steps.
  const missing = (key: keyof (typeof rows)[number]["data"]["setup"]) => rows.filter((r) => !r.data.setup[key]).map((r) => r.scope.club.displayName);
  const firstClub = rows[0]?.club.id;
  const steps = [
    { key: "packages", label: "Check your packages and prices", help: "The defaults are examples: set your own visits, days and prices.", href: "/admin/packages", missing: missing("packages") },
    { key: "details", label: "Add each club's address and phone", help: "They print on invoices, receipts and the member page.", href: firstClub ? `/admin/clubs/${firstClub}` : "/admin/clubs", missing: missing("details") },
    { key: "gst", label: "Add your GSTIN", help: "Only if you are GST-registered: then turn on GST in Settings.", href: "/admin/settings", missing: missing("gst"), optional: true },
    { key: "staff", label: "Add your staff", help: "Each person gets their own sign-in and role (reception, coach, manager).", href: "/admin/staff", missing: missing("staff") },
    { key: "qr", label: "Print the QR poster and register the first member", help: "Put the poster at the counter and the door; members scan it to join and to check in.", href: "/admin/qr-sheet", missing: missing("firstMember") },
  ];
  const showChecklist = rows.length > 0 && steps.some((st) => !st.optional && st.missing.length > 0);

  return (
    <PageShell>
      <PageHeader
        icon={Gauge}
        title="Today across your clubs"
        description={clubs.length === ctx.clubs.length ? `All ${clubs.length} club${clubs.length === 1 ? "" : "s"}.` : `${clubs.length} of ${ctx.clubs.length} clubs selected.`}
      />

      {showChecklist && (
        <Panel title={<span className="inline-flex items-center gap-2"><ListChecks className="h-5 w-5 text-(--accent-text)" aria-hidden /> Get your clubs ready</span>} description="A few steps before the first day. This list goes away once they are done.">
          <ol className="space-y-3">
            {steps.map((st) => {
              const done = st.missing.length === 0;
              return (
                <li key={st.key} className="flex items-start gap-3">
                  {done ? <CheckCircle2 className="mt-0.5 h-5 w-5 flex-shrink-0 text-emerald-600" aria-hidden /> : <Circle className="mt-0.5 h-5 w-5 flex-shrink-0 text-zinc-300 dark:text-zinc-600" aria-hidden />}
                  <div className="min-w-0">
                    <Link href={st.href} className={cn("font-medium hover:underline", done ? "text-zinc-500 line-through" : "text-zinc-900 dark:text-zinc-100")}>
                      {st.label}
                    </Link>
                    {st.optional && <span className="ml-2 text-xs text-zinc-500">Optional</span>}
                    <span className="sr-only">{done ? " (done)" : " (to do)"}</span>
                    {!done && (
                      <p className="text-sm text-zinc-500">
                        {st.help}
                        {rows.length > 1 && ` Still to do: ${st.missing.join(", ")}.`}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </Panel>
      )}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard label="Inside now" value={sum((d) => d.inside)} icon={DoorOpen} />
        <StatCard label="Visits today" value={sum((d) => d.visitsToday)} icon={Users} />
        <StatCard label="Collected today" value={acrossClubs((d) => d.collected)} icon={Receipt} hint={sum((d) => d.toBill) ? `${sum((d) => d.toBill)} visits to bill` : undefined} />
        <StatCard label="Waiting for approval" value={sum((d) => d.pending)} icon={Inbox} hint={sum((d) => d.renewals) ? `${sum((d) => d.renewals)} renewals due` : undefined} />
      </div>

      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        <StatCard
          label="Collected this month"
          value={acrossClubs((d) => d.mtd.collected)}
          icon={CalendarDays}
          hint={`Same days last month: ${acrossClubs((d) => d.lastMonth.collected)}${singleCurrency ? ` (${change(mtdMoney, lastMoney)})` : ""}`}
        />
        <StatCard label="Visits this month" value={sum((d) => d.mtd.visits).toLocaleString()} icon={Users} hint={`Same days last month: ${sum((d) => d.lastMonth.visits).toLocaleString()} (${change(sum((d) => d.mtd.visits), sum((d) => d.lastMonth.visits))})`} />
        <StatCard label="New members this month" value={sum((d) => d.mtd.newMembers)} icon={Users} hint={`Same days last month: ${sum((d) => d.lastMonth.newMembers)} (${change(sum((d) => d.mtd.newMembers), sum((d) => d.lastMonth.newMembers))})`} />
      </div>

      <Panel flush title="By club" description="Today in each club's own time zone; month figures run from the 1st to today.">
        <DataTable
          rows={rows}
          rowKey={(r) => r.club.id}
          empty={<EmptyState icon={Building2} title="No clubs selected" description="Choose clubs with the picker at the top." />}
          columns={[
            {
              key: "club",
              header: "Club",
              cell: (r) => (
                <Link href={`/admin/clubs/${r.club.id}`} className="hover:underline">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">{r.scope.club.displayName}</span>
                  <span className="block font-mono text-xs text-zinc-500">{r.club.code}</span>
                </Link>
              ),
            },
            { key: "inside", header: "Inside", align: "right", cell: (r) => r.data.inside },
            { key: "visits", header: "Visits today", align: "right", cell: (r) => r.data.visitsToday },
            { key: "collected", header: "Collected", align: "right", cell: (r) => formatMoney(r.data.collected, r.scope.club.currency) },
            { key: "mtd", header: "This month", align: "right", hideOnMobile: true, cell: (r) => <span>{formatMoney(r.data.mtd.collected, r.scope.club.currency)}<span className="block text-xs text-zinc-500">last month {formatMoney(r.data.lastMonth.collected, r.scope.club.currency)}</span></span> },
            { key: "members", header: "Active members", align: "right", hideOnMobile: true, cell: (r) => r.data.members },
            {
              key: "attention",
              header: "Needs attention",
              hideOnMobile: true,
              cell: (r) => (
                <span className="flex flex-wrap gap-1">
                  {r.data.pending > 0 && <StatusBadge tone="warning">{r.data.pending} to approve</StatusBadge>}
                  {r.data.toBill > 0 && <StatusBadge tone="warning">{r.data.toBill} to bill</StatusBadge>}
                  {r.data.renewals > 0 && (
                    <StatusBadge tone="info">
                      <AlarmClock className="mr-1 inline h-3 w-3" aria-hidden />
                      {r.data.renewals} renewals
                    </StatusBadge>
                  )}
                  {r.club.status !== "active" && <StatusBadge tone="danger">Suspended</StatusBadge>}
                  {r.data.pending + r.data.toBill + r.data.renewals === 0 && r.club.status === "active" && <span className="text-xs text-zinc-400">All clear</span>}
                </span>
              ),
            },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
