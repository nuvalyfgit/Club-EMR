import Link from "next/link";
import { BarChart3, CalendarRange, Download, Gauge, HandCoins, Repeat, Target, TrendingUp, UserPlus, Users, Wallet } from "lucide-react";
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
import { forecast, keyNumbers, leakage, noShows, packageSales, periodTotals, regulars, revenueByDay, salesVsCollections, visitHeatmap, visitsByDay } from "@/features/reports/reports.service";
import { collections, duesSummary } from "@/features/billing/billing.service";
import { METHOD_LABELS } from "@/features/billing/billing-rules";
import { addDaysToDateString } from "@/lib/time";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "+12% vs previous period", or nothing when there is nothing to compare with. */
function change(now: number, before: number): string | undefined {
  if (before === 0) return now === 0 ? undefined : "new this period";
  const pct = Math.round(((now - before) / Math.abs(before)) * 100);
  return `${pct > 0 ? "+" : ""}${pct}% vs previous period`;
}

const ratio = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");

export const metadata = { title: "Reports" };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireClinic({ permission: "reports:read", module: "reports" });
  const params = await searchParams;

  const data = await withClub(ctx, async (tx, { club, rules, today }) => {
    const period = parsePeriod(params, today);
    const range = dayRange(period.from, period.to, club.timezone);
    // The same number of days just before, for comparison.
    const length = eachDay(period.from, period.to).length;
    const prevTo = addDaysToDateString(period.from, -1);
    const prevRange = dayRange(addDaysToDateString(prevTo, -(length - 1)), prevTo, club.timezone);
    const monthStart = `${today.slice(0, 8)}01`;
    const target = rules["alerts.monthlyTarget"];
    return {
      club,
      rules,
      today,
      period,
      totals: await periodTotals(tx, range),
      visits: await visitsByDay(tx, range, club.timezone),
      revenue: await revenueByDay(tx, range, club.timezone),
      packages: await packageSales(tx, range),
      noShows: await noShows(tx, today, rules["alerts.noShowDays"]),
      regulars: await regulars(tx, today, rules["alerts.regularVisits"], rules["alerts.regularDays"], club.timezone),
      forecast: rules["alerts.forecast"] ? await forecast(tx, today, club.timezone, rules) : null,
      previous: await periodTotals(tx, prevRange),
      sales: await salesVsCollections(tx, range),
      byMethod: (await collections(tx, range)).byMethod,
      dues: await duesSummary(tx, today),
      leaks: await leakage(tx, range),
      heat: await visitHeatmap(tx, range, club.timezone),
      kpi: await keyNumbers(tx, { range, from: period.from, to: period.to, today }),
      month: target > 0 ? { target, collected: (await collections(tx, dayRange(monthStart, today, club.timezone))).total } : null,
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
              <button type="submit" className={buttonClass("secondary", "sm")} aria-label="Show this period" title="Show this period">
                <CalendarRange className="h-4 w-4" aria-hidden />
              </button>
            </form>
          </div>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Visits" value={data.totals.visits.toLocaleString()} icon={Users} hint={[`${data.totals.activeMembers} members visited`, change(data.totals.visits, data.previous.visits)].filter(Boolean).join(" · ")} />
        <StatCard label="New members" value={data.totals.newMembers} icon={UserPlus} hint={change(data.totals.newMembers, data.previous.newMembers)} />
        <StatCard label="Collected" value={money(data.totals.collected)} icon={Wallet} hint={change(Number(data.totals.collected), Number(data.previous.collected))} />
        <StatCard label="Regular visitors" value={data.regulars} icon={Repeat} hint={`${data.rules["alerts.regularVisits"]}+ visits in ${data.rules["alerts.regularDays"]} days`} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Active paying members" value={data.kpi.activePaying} icon={Gauge} hint="A package running today" />
        <StatCard
          label="Renewal rate"
          value={ratio(data.kpi.renewal.renewed, data.kpi.renewal.ended)}
          icon={Repeat}
          hint={data.kpi.renewal.ended ? `${data.kpi.renewal.renewed} of ${data.kpi.renewal.ended} packages that ended were renewed` : "No package ended in this period"}
        />
        <StatCard
          label="Free trial to paid"
          value={ratio(data.kpi.trials.converted, data.kpi.trials.tried)}
          icon={TrendingUp}
          hint={data.kpi.trials.tried ? `${data.kpi.trials.converted} of ${data.kpi.trials.tried} first trials bought a package` : "No first trials in this period"}
        />
        <StatCard
          label="New member to first package"
          value={ratio(data.kpi.joined.bought, data.kpi.joined.joined)}
          icon={UserPlus}
          hint={data.kpi.joined.joined ? `${data.kpi.joined.bought} of ${data.kpi.joined.joined} who joined have bought one` : "Nobody joined in this period"}
        />
      </div>

      {data.month && (
        <Panel title="This month's target" description={`Money collected since the 1st against the club's monthly target of ${money(String(data.month.target))}.`}>
          <div className="flex items-center gap-4">
            <Target className="h-6 w-6 shrink-0 text-(--accent-text)" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="h-3 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800" role="progressbar" aria-valuemin={0} aria-valuemax={data.month.target} aria-valuenow={Number(data.month.collected)} aria-label="Collected against target">
                <div className="h-full rounded-full bg-(--accent-solid)" style={{ width: `${Math.min(100, (Number(data.month.collected) / data.month.target) * 100)}%` }} />
              </div>
            </div>
            <p className="shrink-0 text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
              {money(data.month.collected)} of {money(String(data.month.target))} ({ratio(Number(data.month.collected), data.month.target)})
            </p>
          </div>
        </Panel>
      )}

      <Panel title="Sales and collections" description="Sold: invoices issued in the period. Collected: money taken in the period, for any invoice (payments minus refunds).">
        <div className="grid gap-8 lg:grid-cols-3">
          <dl className="space-y-2 text-sm">
            {[
              { label: `Sold (${data.sales.invoices} invoice${data.sales.invoices === 1 ? "" : "s"})`, value: money(data.sales.sold), strong: true },
              { label: "of which packages", value: money(data.sales.packages) },
              { label: "of which single visits", value: money(data.sales.visits) },
              { label: "Paid on these invoices", value: money(data.sales.paidOnThem) },
              { label: "Written off", value: money(data.sales.writtenOff) },
              { label: "Still owed on them", value: money(data.sales.owed), strong: true },
              { label: "Collected in the period", value: money(data.totals.collected), strong: true },
            ].map((r) => (
              <div key={r.label} className={cn("flex justify-between gap-4", r.strong && "font-semibold text-zinc-900 dark:text-zinc-100")}>
                <dt className={r.strong ? undefined : "text-zinc-600 dark:text-zinc-400"}>{r.label}</dt>
                <dd className="tabular-nums">{r.value}</dd>
              </div>
            ))}
          </dl>
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">Collected by method</p>
            {data.byMethod.length === 0 ? (
              <p className="text-sm text-zinc-500">Nothing collected.</p>
            ) : (
              <dl className="space-y-2 text-sm">
                {data.byMethod.map((m) => (
                  <div key={m.method} className="flex justify-between gap-4">
                    <dt className="text-zinc-600 dark:text-zinc-400">
                      {METHOD_LABELS[m.method] ?? m.method} ({m.count})
                    </dt>
                    <dd className="tabular-nums">{money(m.net)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">All dues today, by age</p>
            <dl className="space-y-2 text-sm">
              {[
                { label: "Up to 30 days", value: data.dues.ages.d0to30 },
                { label: "31 to 60 days", value: data.dues.ages.d31to60 },
                { label: "Over 60 days", value: data.dues.ages.d61plus },
              ].map((r) => (
                <div key={r.label} className="flex justify-between gap-4">
                  <dt className="text-zinc-600 dark:text-zinc-400">{r.label}</dt>
                  <dd className="tabular-nums">{money(r.value)}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-4 font-semibold text-zinc-900 dark:text-zinc-100">
                <dt>Total owed</dt>
                <dd className="tabular-nums">{money(data.dues.total)}</dd>
              </div>
            </dl>
            <Link href="/billing?tab=due" className="mt-3 inline-block text-sm text-(--accent-text) hover:underline">
              See who owes
            </Link>
          </div>
        </div>
      </Panel>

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
            empty={<p className="text-sm text-zinc-500">No forecast yet: it needs a few weeks of packages and visits.</p>}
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

      <Panel
        flush
        title="Given away"
        description="Free trials, waived, undone and reversed visits, discounts, refunds, voids and write-offs in the period, by who did them. Reversals of a payment entered by mistake are not counted as refunds."
        actions={
          <a href={`/api/club/export/payments?from=${period.from}&to=${period.to}`} className={buttonClass("secondary", "sm")}>
            <Download className="h-4 w-4" aria-hidden /> Payments CSV
          </a>
        }
      >
        <DataTable
          rows={data.leaks}
          rowKey={(r) => r.staffId ?? "none"}
          empty={<EmptyState icon={HandCoins} title="Nothing given away in this period" />}
          columns={[
            { key: "n", header: "Who", cell: (r) => r.name },
            { key: "t", header: "Free trials", align: "right", cell: (r) => r.freeTrials || "—" },
            { key: "w", header: "Waived · undone · reversed", align: "right", hideOnMobile: true, cell: (r) => (r.waived || r.undone || r.reversed ? `${r.waived} · ${r.undone} · ${r.reversed}` : "—") },
            { key: "d", header: "Discounts", align: "right", cell: (r) => (r.discounts ? <span>{money(r.discountAmount)}<span className="block text-xs text-zinc-500">{r.discounts} invoice{r.discounts === 1 ? "" : "s"}</span></span> : "—") },
            { key: "r", header: "Refunds", align: "right", cell: (r) => (r.refunds ? <span>{money(r.refundAmount)}<span className="block text-xs text-zinc-500">{r.refunds}</span></span> : "—") },
            { key: "v", header: "Voids", align: "right", hideOnMobile: true, cell: (r) => (r.voids ? <span>{money(r.voidAmount)}<span className="block text-xs text-zinc-500">{r.voids}</span></span> : "—") },
            { key: "o", header: "Written off", align: "right", hideOnMobile: true, cell: (r) => (r.writeOffs ? <span>{money(r.writeOffAmount)}<span className="block text-xs text-zinc-500">{r.writeOffs}</span></span> : "—") },
          ]}
        />
      </Panel>

      <Panel title="Busy hours" description="Check-ins per weekday and hour in the period. Darker is busier.">
        <Heatmap cells={data.heat} />
      </Panel>

      {(data.kpi.coaches.length > 0 || data.kpi.weight.members > 0) && (
        <Panel title="Nutrition" description="Assessments in the period, and weight change for members assessed in it.">
          <div className="grid gap-8 lg:grid-cols-2">
            <dl className="space-y-2 text-sm">
              {data.kpi.coaches.length === 0 && <p className="text-zinc-500">No assessments in this period.</p>}
              {data.kpi.coaches.map((c) => (
                <div key={c.name} className="flex justify-between gap-4">
                  <dt className="text-zinc-600 dark:text-zinc-400">{c.name}</dt>
                  <dd className="tabular-nums">
                    {c.assessments} assessment{c.assessments === 1 ? "" : "s"}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="text-sm text-zinc-700 dark:text-zinc-300">
              {data.kpi.weight.members > 0 && data.kpi.weight.avgChangeKg !== null
                ? `Average change from first to latest assessment: ${data.kpi.weight.avgChangeKg > 0 ? "+" : ""}${data.kpi.weight.avgChangeKg} kg, across ${data.kpi.weight.members} member${data.kpi.weight.members === 1 ? "" : "s"} with two or more assessments.`
                : "No member assessed in this period has two or more assessments yet."}
            </p>
          </div>
        </Panel>
      )}

      <div className="grid gap-8 lg:grid-cols-2">
        <Panel flush title="Packages sold">
          <DataTable
            rows={data.packages}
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

/** Weekday × hour grid of check-ins; only the hours with any visits are shown. */
function Heatmap({ cells }: { cells: { dow: number; hour: number; visits: number }[] }) {
  if (cells.length === 0) return <p className="text-sm text-zinc-500">No visits in this period.</p>;
  const hours = cells.map((c) => c.hour);
  const first = Math.min(...hours);
  const last = Math.max(...hours);
  const max = Math.max(...cells.map((c) => c.visits));
  const at = new Map(cells.map((c) => [`${c.dow}:${c.hour}`, c.visits]));
  const span = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? "am" : "pm"}`;
  return (
    <div className="overflow-x-auto">
      <table className="border-separate border-spacing-1 text-xs">
        <thead>
          <tr>
            <th className="sr-only">Day</th>
            {span.map((h) => (
              <th key={h} scope="col" className="px-1 font-medium text-zinc-500">
                {hourLabel(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {WEEKDAYS.map((day, i) => (
            <tr key={day}>
              <th scope="row" className="pr-2 text-left font-medium text-zinc-600 dark:text-zinc-400">
                {day}
              </th>
              {span.map((h) => {
                const n = at.get(`${i + 1}:${h}`) ?? 0;
                return (
                  <td
                    key={h}
                    title={`${day} ${hourLabel(h)}: ${n} visit${n === 1 ? "" : "s"}`}
                    className="h-7 min-w-9 rounded-md text-center tabular-nums text-zinc-900 dark:text-zinc-100"
                    style={{ backgroundColor: n ? `color-mix(in oklab, var(--accent-solid) ${Math.round(15 + (n / max) * 70)}%, transparent)` : undefined }}
                  >
                    {n || ""}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
