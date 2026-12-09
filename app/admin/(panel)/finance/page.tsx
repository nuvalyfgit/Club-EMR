import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarRange, Receipt, Wallet } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { inputClass } from "@/components/app/styles";
import { RefundDialog, VoidInvoiceButton } from "@/components/admin/billing-tools";
import { requireAdmin } from "@/lib/auth/admin-session";
import { formatDate } from "@/lib/format";
import { formatMoney, fromMinor, toMinor } from "@/lib/money";
import { cn } from "@/lib/utils";
import { balanceDue, paymentStatus, PAYMENT_STATUS_LABELS, METHOD_LABELS } from "@/features/billing/billing-rules";
import { collections, listInvoices } from "@/features/billing/billing.service";
import { dayRange } from "@/features/club/day-range";
import { parsePeriod } from "@/features/reports/period";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub } from "@/features/admin/page-data";

export const metadata = { title: "Finance" };

export default async function AdminFinancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAdmin();
  if (ctx.mustChangePassword) redirect("/admin/account");
  const params = await searchParams;
  const view = params.view === "all" ? "all" : "due";
  const clubs = await selectedClubs(ctx, params.clubs);

  const pages = await forEachClub(ctx, clubs, async (tx, { club, today }) => {
    const period = parsePeriod(params, today);
    const range = dayRange(period.from, period.to, club.timezone);
    return { period, today, invoices: await listInvoices(tx, { ...range, status: view, limit: 200 }), money: await collections(tx, range) };
  });
  const period = pages[0]?.data.period;
  const currency = pages[0]?.scope.club.currency ?? "INR";
  const money = (v: string) => formatMoney(v, currency);
  const rows = pages
    .flatMap((p) => p.data.invoices.map((i) => ({ ...i, clubId: p.club.id, clubName: p.scope.club.displayName, tz: p.scope.club.timezone })))
    .sort((a, b) => b.issuedAt.getTime() - a.issuedAt.getTime());
  const collected = fromMinor(pages.reduce((n, p) => n + toMinor(p.data.money.total), 0));
  const byMethod = new Map<string, number>();
  for (const p of pages) for (const m of p.data.money.byMethod) byMethod.set(m.method, (byMethod.get(m.method) ?? 0) + toMinor(m.net));
  const due = fromMinor(rows.filter((r) => r.status !== "void").reduce((n, r) => n + toMinor(balanceDue(r)), 0));
  const dates = period ? `&from=${period.from}&to=${period.to}` : "";
  const clubsQs = params.clubs ? `&clubs=${encodeURIComponent(params.clubs)}` : "";

  return (
    <PageShell>
      <PageHeader
        icon={Receipt}
        eyebrow={ctx.orgName}
        title="Finance"
        description={period ? `${formatDate(period.from, "Asia/Kolkata")} to ${formatDate(period.to, "Asia/Kolkata")}` : undefined}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {(["7", "30", "90"] as const).map((d) => (
              <Link key={d} href={`/admin/finance?view=${view}&days=${d}${clubsQs}`} className={buttonClass(period?.preset === d ? "primary" : "secondary", "sm")}>
                {d} days
              </Link>
            ))}
            <form className="flex items-center gap-2">
              <input type="hidden" name="view" value={view} />
              {params.clubs && <input type="hidden" name="clubs" value={params.clubs} />}
              <input type="date" name="from" defaultValue={period?.from} aria-label="From" className={cn(inputClass, "h-9 w-36")} />
              <input type="date" name="to" defaultValue={period?.to} aria-label="To" className={cn(inputClass, "h-9 w-36")} />
              <button type="submit" className={buttonClass("secondary", "sm")} aria-label="Show period"><CalendarRange className="h-4 w-4" /></button>
            </form>
          </div>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard label="Collected in period" value={money(collected)} icon={Wallet} hint={[...byMethod.entries()].map(([m, v]) => `${METHOD_LABELS[m] ?? m} ${money(fromMinor(v))}`).join(" · ") || undefined} />
        {view === "due" && <StatCard label="Outstanding" value={money(due)} icon={Receipt} hint={`${rows.length} invoice${rows.length === 1 ? "" : "s"} not fully paid`} />}
      </div>
      <TabNav
        label="Invoices"
        active={view}
        tabs={[
          { key: "due", label: "Not fully paid", href: `/admin/finance?view=due${dates}${clubsQs}` },
          { key: "all", label: "All invoices in period", href: `/admin/finance?view=all${dates}${clubsQs}` },
        ]}
      />
      <Panel flush>
        <DataTable
          rows={rows}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={Receipt} title={view === "due" ? "Nothing outstanding" : "No invoices in this period"} />}
          columns={[
            { key: "n", header: "Invoice", cell: (r) => <span><span className="font-mono text-xs">{r.number}</span><span className="block text-xs text-zinc-500">{formatDate(r.issuedAt, r.tz)}</span></span> },
            { key: "m", header: "Member", cell: (r) => <Link href={`/admin/members/${r.clubId}/${r.memberId}`} className="hover:underline">{r.memberName}<span className="block font-mono text-xs text-zinc-500">{r.memberCode}</span></Link> },
            { key: "c", header: "Club", hideOnMobile: true, cell: (r) => r.clubName },
            { key: "t", header: "Total", align: "right", cell: (r) => money(r.total) },
            { key: "b", header: "Due", align: "right", hideOnMobile: true, cell: (r) => (r.status === "void" ? "—" : money(balanceDue(r))) },
            { key: "s", header: "Status", cell: (r) => { const st = paymentStatus(r); return <StatusBadge tone={st === "paid" ? "success" : st === "void" ? "neutral" : "warning"}>{PAYMENT_STATUS_LABELS[st]}</StatusBadge>; } },
            {
              key: "a",
              header: "",
              align: "right",
              cell: (r) =>
                r.status === "void" ? null : toMinor(r.amountPaid) > 0 ? (
                  <RefundDialog clubId={r.clubId} invoiceId={r.id} number={r.number} maxAmount={r.amountPaid} />
                ) : (
                  <VoidInvoiceButton clubId={r.clubId} invoiceId={r.id} number={r.number} />
                ),
            },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
