import Link from "next/link";
import { BarChart3, CalendarRange, Repeat, TrendingUp, UserPlus, Users, Wallet } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { BarChartPanel } from "@/components/app/charts";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { inputClass } from "@/components/app/styles";
import { requireClinic } from "@/lib/auth/clinic-session";
import { formatDate } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { formatMobile, whatsappLink } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { dayRange } from "@/features/club/day-range";
import { withClub } from "@/features/club/page-data";
import { eachDay, parsePeriod } from "@/features/reports/period";
import { forecast, noShows, packageSales, periodTotals, regulars, revenueByDay, visitsByDay } from "@/features/reports/reports.service";

export const metadata = { title: "Reports" };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireClinic({ permission: "reports:read", module: "reports" });
  const params = await searchParams;

  const data = await withClub(ctx, async (tx, { club, rules, today }) => {
    const period = parsePeriod(params, today);
    const range = dayRange(period.from, period.to, club.timezone);
    return {
      club,
      rules,
      today,
      period,
      totals: await periodTotals(tx, range),
      visits: await visitsByDay(tx, range, club.timezone),
      revenue: await revenueByDay(tx, range, club.timezone),
      sales: await packageSales(tx, range),
      noShows: await noShows(tx, today, rules["alerts.noShowDays"]),
      regulars: await regulars(tx, today, rules["alerts.regularVisits"], rules["alerts.regularDays"], club.timezone),
      forecast: rules["alerts.forecast"] ? await forecast(tx, today, club.timezone, rules) : null,
    };
  });
  const { period, club } = data;
  const tz = club.timezone;
  const money = (v: string) => formatMoney(v, club.currency);
  const days = eachDay(period.from, period.to);
  const visitMap = new Map(data.visits.map((v) => [v.day, v.visits]));
  const revMap = new Map(data.revenue.map((r) => [r.day, Number(r.net)]));
  const label = (d: string) => formatDate(d, tz).replace(/ \d{4}$/, "");

  return (
    <PageShell>
      <PageHeader
        icon={BarChart3}
        eyebrow={club.displayName}
        title="Reports"
        description={`${formatDate(period.from, tz)} to ${formatDate(period.to, tz)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {(["7", "30", "90"] as const).map((d) => (
              <Link key={d} href={`/reports?days=${d}`} className={buttonClass(period.preset === d ? "primary" : "secondary", "sm")}>
                {d} days
              </Link>
            ))}
            <form className="flex items-center gap-2">
              <input type="date" name="from" defaultValue={period.from} max={data.today} aria-label="From" className={cn(inputClass, "h-9 w-36")} />
              <input type="date" name="to" defaultValue={period.to} max={data.today} aria-label="To" className={cn(inputClass, "h-9 w-36")} />
              <button type="submit" className={buttonClass("secondary", "sm")}>
                <CalendarRange className="h-4 w-4" />
              </button>
            </form>
          </div>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Visits" value={data.totals.visits.toLocaleString()} icon={Users} hint={`${data.totals.activeMembers} members visited`} />
        <StatCard label="New members" value={data.totals.newMembers} icon={UserPlus} />
        <StatCard label="Collected" value={money(data.totals.collected)} icon={Wallet} hint={Number(data.totals.due) > 0 ? `${money(data.totals.due)} still due on this period's invoices` : undefined} />
        <StatCard label="Regular visitors" value={data.regulars} icon={Repeat} hint={`${data.rules["alerts.regularVisits"]}+ visits in ${data.rules["alerts.regularDays"]} days`} />
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <Panel title="Visits per day">
          <BarChartPanel data={days.map((d) => ({ day: label(d), visits: visitMap.get(d) ?? 0 }))} xKey="day" bars={[{ key: "visits", label: "Visits" }]} />
        </Panel>
        <Panel title="Money collected per day">
          <BarChartPanel data={days.map((d) => ({ day: label(d), amount: revMap.get(d) ?? 0 }))} xKey="day" bars={[{ key: "amount", label: "Collected" }]} valuePrefix="₹" />
        </Panel>
      </div>

      {data.forecast && (
        <Panel
          flush
          title="Forecast: next 4 weeks"
          description={`An estimate: packages ending each week × the club's renewal rate over the last 90 days (${Math.round(data.forecast.renewalRate * 100)}%), and visits at the recent average of ${data.forecast.dailyVisits.toFixed(1)} a day.`}
        >
          <DataTable
            rows={data.forecast.weeks}
            rowKey={(w) => w.weekStart}
            columns={[
              { key: "w", header: "Week from", cell: (w) => formatDate(w.weekStart, tz) },
              { key: "e", header: "Packages ending", align: "right", cell: (w) => w.ending },
              { key: "r", header: "Expected renewals", align: "right", cell: (w) => w.expectedRenewals },
              { key: "v", header: "Expected renewal value", align: "right", cell: (w) => money(w.expectedRevenue) },
              { key: "x", header: "Expected visits", align: "right", hideOnMobile: true, cell: (w) => w.expectedVisits },
            ]}
          />
        </Panel>
      )}

      <div className="grid gap-8 lg:grid-cols-2">
        <Panel flush title="Packages sold">
          <DataTable
            rows={data.sales}
            rowKey={(s) => s.name}
            empty={<EmptyState icon={TrendingUp} title="No packages sold in this period" />}
            columns={[
              { key: "n", header: "Package", cell: (s) => s.name },
              { key: "c", header: "Sold", align: "right", cell: (s) => s.sold },
              { key: "v", header: "Value", align: "right", cell: (s) => money(s.value) },
            ]}
          />
        </Panel>

        <Panel flush title="Not seen lately" description={`Active package, no visit for ${data.rules["alerts.noShowDays"]} days.`}>
          <DataTable
            rows={data.noShows}
            rowKey={(m) => m.id}
            empty={<EmptyState icon={Users} title="Everyone has been in" />}
            columns={[
              {
                key: "m",
                header: "Member",
                cell: (m) => (
                  <Link href={`/members/${m.id}`} className="hover:underline">
                    {m.fullName}
                    <span className="block text-xs text-zinc-500">{m.lastVisit ? `Last visit ${formatDate(m.lastVisit, tz)}` : "No visits yet"}</span>
                  </Link>
                ),
              },
              {
                key: "w",
                header: "",
                align: "right",
                cell: (m) => (
                  <a href={whatsappLink(m.mobile, `Hello ${m.fullName.split(" ")[0]}, we missed you at ${club.displayName}! See you soon.`)} target="_blank" rel="noopener noreferrer" className="text-sm text-(--accent-text) hover:underline" title={formatMobile(m.mobile)}>
                    Message
                  </a>
                ),
              },
            ]}
          />
        </Panel>
      </div>
    </PageShell>
  );
}
