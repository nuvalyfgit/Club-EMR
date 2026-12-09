import Link from "next/link";
import { redirect } from "next/navigation";
import { BarChart3, CalendarRange, TrendingUp, UserPlus, Users, Wallet } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { BarChartPanel } from "@/components/app/charts";
import { DataTable } from "@/components/app/data-table";
import { PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { inputClass } from "@/components/app/styles";
import { requireAdmin } from "@/lib/auth/admin-session";
import { formatDate } from "@/lib/format";
import { formatMoney, fromMinor, toMinor } from "@/lib/money";
import { clubToday } from "@/features/clubs/club.service";
import { cn } from "@/lib/utils";
import { dayRange } from "@/features/club/day-range";
import { eachDay, parsePeriod } from "@/features/reports/period";
import { forecast, packageSales, periodTotals, revenueByDay, visitsByDay } from "@/features/reports/reports.service";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub } from "@/features/admin/page-data";

export const metadata = { title: "Reports" };

export default async function AdminReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAdmin({ module: "reports" });
  if (ctx.mustChangePassword) redirect("/admin/account");
  const params = await searchParams;
  const clubs = await selectedClubs(ctx, params.clubs);

  const rows = await forEachClub(ctx, clubs, async (tx, { club, rules, today }) => {
    const period = parsePeriod(params, today);
    const range = dayRange(period.from, period.to, club.timezone);
    return {
      period,
      today,
      totals: await periodTotals(tx, range),
      visits: await visitsByDay(tx, range, club.timezone),
      revenue: await revenueByDay(tx, range, club.timezone),
      sales: await packageSales(tx, range),
      forecast: await forecast(tx, today, club.timezone, rules),
    };
  });

  const today = rows[0]?.data.today ?? clubToday({ timezone: "Asia/Kolkata" });
  const period = rows[0]?.data.period ?? parsePeriod(params, today);
  const tz = rows[0]?.scope.club.timezone ?? "Asia/Kolkata";
  const currency = rows[0]?.scope.club.currency ?? "INR";
  const money = (v: string) => formatMoney(v, currency);
  const days = eachDay(period.from, period.to);
  const label = (d: string) => formatDate(d, tz).replace(/ \d{4}$/, "");
  const sumMoney = (pick: (r: (typeof rows)[number]) => string) => fromMinor(rows.reduce((n, r) => n + toMinor(pick(r)), 0));
  const sumInt = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + pick(r), 0);

  // Per-club series (stacked) when several clubs are selected.
  const seriesKey = (i: number) => `c${i}`;
  const bars = rows.length > 1 ? rows.map((r, i) => ({ key: seriesKey(i), label: r.scope.club.displayName })) : [{ key: "c0", label: "Visits" }];
  const visitMaps = rows.map((r) => new Map(r.data.visits.map((v) => [v.day, v.visits])));
  const revMaps = rows.map((r) => new Map(r.data.revenue.map((v) => [v.day, Number(v.net)])));
  const visitData = days.map((d) => Object.fromEntries([["day", label(d)], ...visitMaps.map((m, i) => [seriesKey(i), m.get(d) ?? 0])]));
  const revData = days.map((d) => Object.fromEntries([["day", label(d)], ...revMaps.map((m, i) => [seriesKey(i), m.get(d) ?? 0])]));

  const sales = new Map<string, { name: string; sold: number; value: number }>();
  for (const r of rows) for (const s of r.data.sales) {
    const hit = sales.get(s.name) ?? { name: s.name, sold: 0, value: 0 };
    hit.sold += Number(s.sold);
    hit.value += toMinor(s.value);
    sales.set(s.name, hit);
  }
  const qs = params.clubs ? `&clubs=${encodeURIComponent(params.clubs)}` : "";

  return (
    <PageShell>
      <PageHeader
        icon={BarChart3}
        eyebrow={ctx.orgName}
        title="Reports"
        description={`${formatDate(period.from, tz)} to ${formatDate(period.to, tz)} · ${clubs.length} club${clubs.length === 1 ? "" : "s"}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {(["7", "30", "90"] as const).map((d) => (
              <Link key={d} href={`/admin/reports?days=${d}${qs}`} className={buttonClass(period.preset === d ? "primary" : "secondary", "sm")}>
                {d} days
              </Link>
            ))}
            <form className="flex items-center gap-2">
              {params.clubs && <input type="hidden" name="clubs" value={params.clubs} />}
              <input type="date" name="from" defaultValue={period.from} max={today} aria-label="From" className={cn(inputClass, "h-9 w-36")} />
              <input type="date" name="to" defaultValue={period.to} max={today} aria-label="To" className={cn(inputClass, "h-9 w-36")} />
              <button type="submit" className={buttonClass("secondary", "sm")} aria-label="Show period">
                <CalendarRange className="h-4 w-4" />
              </button>
            </form>
          </div>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Visits" value={sumInt((r) => r.data.totals.visits).toLocaleString()} icon={Users} />
        <StatCard label="New members" value={sumInt((r) => r.data.totals.newMembers)} icon={UserPlus} />
        <StatCard label="Collected" value={money(sumMoney((r) => r.data.totals.collected))} icon={Wallet} hint={toMinor(sumMoney((r) => r.data.totals.due)) > 0 ? `${money(sumMoney((r) => r.data.totals.due))} still due` : undefined} />
        <StatCard label="Expected renewals (4 weeks)" value={money(sumMoney((r) => fromMinor(r.data.forecast.weeks.reduce((n, w) => n + toMinor(w.expectedRevenue), 0))))} icon={TrendingUp} hint="Estimate from recent renewal rates" />
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <Panel title="Visits per day">
          <BarChartPanel data={visitData} xKey="day" bars={bars} stacked={rows.length > 1} />
        </Panel>
        <Panel title="Money collected per day">
          <BarChartPanel data={revData} xKey="day" bars={bars} stacked={rows.length > 1} valuePrefix="₹" />
        </Panel>
      </div>

      <Panel flush title="Clubs compared">
        <DataTable
          rows={rows}
          rowKey={(r) => r.club.id}
          columns={[
            { key: "club", header: "Club", cell: (r) => <span className="font-medium text-zinc-900 dark:text-zinc-100">{r.scope.club.displayName}</span> },
            { key: "visits", header: "Visits", align: "right", cell: (r) => r.data.totals.visits.toLocaleString() },
            { key: "members", header: "Members visited", align: "right", hideOnMobile: true, cell: (r) => r.data.totals.activeMembers },
            { key: "new", header: "New", align: "right", cell: (r) => r.data.totals.newMembers },
            { key: "collected", header: "Collected", align: "right", cell: (r) => money(r.data.totals.collected) },
            { key: "due", header: "Due", align: "right", hideOnMobile: true, cell: (r) => money(r.data.totals.due) },
            { key: "renewal", header: "Renewal rate", align: "right", hideOnMobile: true, cell: (r) => `${Math.round(r.data.forecast.renewalRate * 100)}%` },
          ]}
        />
      </Panel>

      <Panel flush title="Packages sold">
        <DataTable
          rows={[...sales.values()].sort((a, b) => b.value - a.value)}
          rowKey={(s) => s.name}
          empty={<p className="p-8 text-center text-sm text-zinc-500">No packages sold in this period.</p>}
          columns={[
            { key: "n", header: "Package", cell: (s) => s.name },
            { key: "c", header: "Sold", align: "right", cell: (s) => s.sold },
            { key: "v", header: "Value", align: "right", cell: (s) => money(fromMinor(s.value)) },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
