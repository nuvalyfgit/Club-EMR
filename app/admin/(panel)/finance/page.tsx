import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarRange, Download, Receipt, Wallet } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { Pager, pageOffset, PAGE_SIZE } from "@/components/app/pager";
import { StatusBadge } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { inputClass } from "@/components/app/styles";
import { RefundDialog, VoidInvoiceButton, WriteOffButton } from "@/components/admin/billing-tools";
import { requireAdmin } from "@/lib/auth/admin-session";
import { hasAdminPermission } from "@/lib/access/admin-permissions";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatMoney, fromMinor, toMinor } from "@/lib/money";
import { cn } from "@/lib/utils";
import { balanceDue, paymentStatus, PAYMENT_STATUS_LABELS, METHOD_LABELS } from "@/features/billing/billing-rules";
import { collections, countInvoices, countPayments, dayClose, duesSummary, listInvoices, recentPayments } from "@/features/billing/billing.service";
import { dayRange } from "@/features/club/day-range";
import { parsePeriod } from "@/features/reports/period";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub } from "@/features/admin/page-data";
import { gstSummary, refundsInRange, voidsInRange } from "@/features/admin/admin-finance.service";
import { formatByCurrency } from "@/features/admin/money-by-currency";

export const metadata = { title: "Finance" };

const VIEWS = ["due", "all", "payments", "refunds", "staff", "gst"] as const;
type View = (typeof VIEWS)[number];
const MAX_MERGED_OFFSET = 2000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AdminFinancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAdmin();
  if (ctx.mustChangePassword) redirect("/admin/account");
  const params = await searchParams;
  const view: View = VIEWS.find((v) => v === params.view) ?? "due";
  const clubs = await selectedClubs(ctx, params.clubs);
  const canFinance = hasAdminPermission(ctx, "finance");
  const merged = clubs.length > 1;
  let offset = pageOffset(params.page);
  const tooDeep = merged && offset > MAX_MERGED_OFFSET;
  if (tooDeep) offset = MAX_MERGED_OFFSET;
  const take = merged ? offset + PAGE_SIZE : PAGE_SIZE;
  const skip = merged ? 0 : offset;
  const method = params.method && params.method in METHOD_LABELS ? params.method : undefined;
  const staffId = params.staff && UUID.test(params.staff) ? params.staff : undefined;

  const pages = await forEachClub(ctx, clubs, async (tx, { club, today }) => {
    const period = parsePeriod(params, today);
    const range = dayRange(period.from, period.to, club.timezone);
    const base = { period, today, money: await collections(tx, range), dues: await duesSummary(tx, today) };
    const payInput = { ...range, method, staffId };
    return {
      ...base,
      invoices: view === "due" || view === "all" ? await listInvoices(tx, { ...range, status: view, limit: take, offset: skip }) : null,
      payments: view === "payments" ? await recentPayments(tx, { ...payInput, limit: take, offset: skip }) : null,
      total: view === "due" || view === "all" ? await countInvoices(tx, { ...range, status: view }) : view === "payments" ? await countPayments(tx, payInput) : null,
      refunds: view === "refunds" ? await refundsInRange(tx, range) : null,
      voids: view === "refunds" ? await voidsInRange(tx, range) : null,
      close: view === "staff" ? await dayClose(tx, range) : null,
      gst: view === "gst" ? await gstSummary(tx, range) : null,
    };
  });

  const period = pages[0]?.data.period;
  const tzOf = (p: (typeof pages)[number]) => p.scope.club.timezone;
  const cur = (p: (typeof pages)[number]) => p.scope.club.currency;
  const collected = formatByCurrency(pages.map((p) => ({ currency: cur(p), amount: p.data.money.total })));
  const owed = formatByCurrency(pages.map((p) => ({ currency: cur(p), amount: p.data.dues.total })));
  const overdue = formatByCurrency(pages.map((p) => ({ currency: cur(p), amount: p.data.dues.overdue })));
  const ages = (k: "d0to30" | "d31to60" | "d61plus") => formatByCurrency(pages.map((p) => ({ currency: cur(p), amount: p.data.dues.ages[k] })));
  const byMethod = new Map<string, { currency: string; amount: string }[]>();
  for (const p of pages) for (const m of p.data.money.byMethod) byMethod.set(m.method, [...(byMethod.get(m.method) ?? []), { currency: cur(p), amount: m.net }]);

  const keep: Record<string, string | undefined> = {
    view,
    clubs: params.clubs,
    days: params.from ? undefined : params.days,
    from: params.from && params.to ? params.from : undefined,
    to: params.from && params.to ? params.to : undefined,
    method,
    staff: staffId,
  };
  const qs = (over: Record<string, string | undefined>) => {
    const q = new URLSearchParams(Object.entries({ ...keep, ...over }).filter((e): e is [string, string] => Boolean(e[1])));
    return q.toString();
  };
  const exportKind = view === "due" ? "dues" : view === "all" ? "invoices" : view === "payments" || view === "refunds" ? "payments" : null;
  const exportQs = qs({ view: view === "all" ? "all" : undefined, type: view === "refunds" ? "refund" : undefined, page: undefined });

  const invoiceRows =
    view === "due" || view === "all"
      ? pages
          .flatMap((p) => (p.data.invoices ?? []).map((i) => ({ ...i, clubId: p.club.id, clubName: p.scope.club.displayName, tz: tzOf(p), currency: cur(p) })))
          .sort((a, b) => b.issuedAt.getTime() - a.issuedAt.getTime())
      : [];
  const paymentRows =
    view === "payments"
      ? pages
          .flatMap((p) => (p.data.payments ?? []).map((x) => ({ ...x, clubId: p.club.id, clubName: p.scope.club.displayName, tz: tzOf(p), currency: cur(p) })))
          .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime())
      : [];
  const shownInvoices = merged ? invoiceRows.slice(offset, offset + PAGE_SIZE) : invoiceRows;
  const shownPayments = merged ? paymentRows.slice(offset, offset + PAGE_SIZE) : paymentRows;
  const pagerTotal = pages.reduce((n, p) => n + (p.data.total ?? 0), 0);
  const staffOptions = [...new Map(pages.flatMap((p) => p.data.payments ?? []).filter((x) => x.receivedBy).map((x) => [x.receivedBy!, x.receivedByName])).entries()];

  return (
    <PageShell>
      <PageHeader
        icon={Receipt}
        eyebrow={ctx.orgName}
        title="Finance"
        description={view === "due" ? "What members owe today, across the selected clubs." : period ? `${formatDate(period.from, ctx.orgTimezone)} to ${formatDate(period.to, ctx.orgTimezone)}` : undefined}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/* BP-11: dues are as of today; a period does not apply to them. */}
            {view !== "due" && (
              <>
                {(["7", "30", "90"] as const).map((d) => (
                  <Link key={d} href={`/admin/finance?${qs({ days: d, from: undefined, to: undefined })}`} className={buttonClass(period?.preset === d ? "primary" : "secondary", "sm")}>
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
              </>
            )}
            {exportKind && canFinance && (
              <a href={`/api/admin/export/${exportKind}?${exportQs}`} className={buttonClass("secondary", "sm")} download>
                <Download className="h-4 w-4" aria-hidden /> Export CSV
              </a>
            )}
          </div>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard label="Owed today" value={owed} icon={Receipt} hint={`Overdue ${overdue}`} />
        <StatCard label="Owed by age" value={ages("d61plus")} icon={Receipt} hint={`Over 60 days. 31–60 days: ${ages("d31to60")} · up to 30 days: ${ages("d0to30")}`} />
        {view !== "due" && (
          <StatCard label="Collected in period" value={collected} icon={Wallet} hint={[...byMethod.entries()].map(([m, v]) => `${METHOD_LABELS[m] ?? m} ${formatByCurrency(v)}`).join(" · ") || undefined} />
        )}
      </div>
      <TabNav
        label="Finance view"
        active={view}
        tabs={[
          { key: "due", label: "Owed", href: `/admin/finance?${qs({ view: "due", method: undefined, staff: undefined })}` },
          { key: "all", label: "Invoices", href: `/admin/finance?${qs({ view: "all", method: undefined, staff: undefined })}` },
          { key: "payments", label: "Payments", href: `/admin/finance?${qs({ view: "payments" })}` },
          { key: "refunds", label: "Refunds & voids", href: `/admin/finance?${qs({ view: "refunds", method: undefined, staff: undefined })}` },
          { key: "staff", label: "By staff", href: `/admin/finance?${qs({ view: "staff", method: undefined, staff: undefined })}` },
          { key: "gst", label: "GST", href: `/admin/finance?${qs({ view: "gst", method: undefined, staff: undefined })}` },
        ]}
      />
      {tooDeep && <p className="text-sm text-zinc-500">That page is too far back across several clubs. Narrow the dates to see older rows.</p>}

      {(view === "due" || view === "all") && (
        <Panel flush>
          <DataTable
            rows={shownInvoices}
            rowKey={(r) => r.id}
            empty={<EmptyState icon={Receipt} title={view === "due" ? "Nothing owed" : "No invoices in this period"} />}
            columns={[
              { key: "n", header: "Invoice", cell: (r) => <span><span className="font-mono text-xs">{r.number}</span><span className="block text-xs text-zinc-500">{formatDate(r.issuedAt, r.tz)}</span></span> },
              { key: "m", header: "Member", cell: (r) => <Link href={`/admin/members/${r.clubId}/${r.memberId}`} className="hover:underline">{r.memberName}<span className="block font-mono text-xs text-zinc-500">{r.memberCode}</span></Link> },
              { key: "c", header: "Club", hideOnMobile: true, cell: (r) => r.clubName },
              { key: "t", header: "Total", align: "right", cell: (r) => formatMoney(r.total, r.currency) },
              { key: "b", header: "Owed", align: "right", cell: (r) => (r.status === "void" ? "—" : formatMoney(balanceDue(r), r.currency)) },
              { key: "s", header: "Status", cell: (r) => { const st = paymentStatus(r); return <StatusBadge tone={st === "paid" ? "success" : st === "void" ? "neutral" : "warning"}>{PAYMENT_STATUS_LABELS[st]}</StatusBadge>; } },
              {
                key: "a",
                header: "",
                align: "right",
                cell: (r) =>
                  r.status === "void" || !canFinance ? null : (
                    <span className="flex justify-end gap-1.5">
                      {toMinor(r.amountPaid) > 0 && <RefundDialog clubId={r.clubId} invoiceId={r.id} number={r.number} maxAmount={r.amountPaid} />}
                      {toMinor(r.amountPaid) > 0 && toMinor(balanceDue(r)) > 0 && <WriteOffButton clubId={r.clubId} invoiceId={r.id} number={r.number} owed={formatMoney(balanceDue(r), r.currency)} />}
                      {toMinor(r.amountPaid) === 0 && <VoidInvoiceButton clubId={r.clubId} invoiceId={r.id} number={r.number} />}
                    </span>
                  ),
              },
            ]}
          />
          <Pager total={pagerTotal} offset={offset} shown={shownInvoices.length} basePath="/admin/finance" params={keep} noun="invoices" />
        </Panel>
      )}

      {view === "payments" && (
        <>
          <form className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="view" value="payments" />
            {params.clubs && <input type="hidden" name="clubs" value={params.clubs} />}
            {keep.from && <input type="hidden" name="from" value={keep.from} />}
            {keep.to && <input type="hidden" name="to" value={keep.to} />}
            {keep.days && <input type="hidden" name="days" value={keep.days} />}
            <select name="method" defaultValue={method ?? ""} aria-label="Method" className={cn(inputClass, "h-10 w-auto pr-8")}>
              <option value="">Every method</option>
              {Object.entries(METHOD_LABELS).map(([k, l]) => (
                <option key={k} value={k}>{l}</option>
              ))}
            </select>
            {!merged && (
              <select name="staff" defaultValue={staffId ?? ""} aria-label="Received by" className={cn(inputClass, "h-10 w-auto pr-8")}>
                <option value="">Everyone</option>
                {staffOptions.map(([id, name]) => (
                  <option key={id} value={id}>{name}</option>
                ))}
              </select>
            )}
            <button type="submit" className={buttonClass("secondary", "md")}>Apply</button>
          </form>
          <Panel flush>
            <DataTable
              rows={shownPayments}
              rowKey={(r) => r.id}
              empty={<EmptyState icon={Wallet} title="No payments in this period" />}
              columns={[
                { key: "w", header: "When", cell: (r) => <span className="whitespace-nowrap text-sm">{formatDateTime(r.receivedAt, r.tz)}</span> },
                { key: "m", header: "Member", cell: (r) => <Link href={`/admin/members/${r.clubId}/${r.memberId}`} className="hover:underline">{r.memberName}<span className="block font-mono text-xs text-zinc-500">{r.invoiceNumber}</span></Link> },
                { key: "c", header: "Club", hideOnMobile: true, cell: (r) => r.clubName },
                { key: "k", header: "Method", hideOnMobile: true, cell: (r) => METHOD_LABELS[r.method] ?? r.method },
                { key: "b", header: "Received by", hideOnMobile: true, cell: (r) => r.receivedByName },
                { key: "a", header: "Amount", align: "right", cell: (r) => (r.kind === "refund" ? <span className="text-red-600">−{formatMoney(r.amount, r.currency)}</span> : formatMoney(r.amount, r.currency)) },
              ]}
            />
            <Pager total={pagerTotal} offset={offset} shown={shownPayments.length} basePath="/admin/finance" params={keep} noun="payments" />
          </Panel>
        </>
      )}

      {view === "refunds" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel flush title="Refunds" description="Money given back in the period.">
            <DataTable
              rows={pages.flatMap((p) => (p.data.refunds ?? []).map((r) => ({ ...r, clubId: p.club.id, clubName: p.scope.club.displayName, tz: tzOf(p), currency: cur(p) }))).sort((a, b) => b.at.getTime() - a.at.getTime())}
              rowKey={(r) => r.id}
              empty={<EmptyState icon={Wallet} title="No refunds" />}
              columns={[
                { key: "w", header: "When", cell: (r) => <span className="text-sm">{formatDateTime(r.at, r.tz)}<span className="block text-xs text-zinc-500">{r.clubName} · {r.by}</span></span> },
                { key: "m", header: "Member", cell: (r) => <Link href={`/admin/members/${r.clubId}/${r.memberId}`} className="hover:underline">{r.memberName}<span className="block font-mono text-xs text-zinc-500">{r.invoiceNumber}</span></Link> },
                { key: "a", header: "Amount", align: "right", cell: (r) => formatMoney(r.amount, r.currency) },
              ]}
            />
          </Panel>
          <Panel flush title="Voided invoices" description="Cancelled before anything was paid.">
            <DataTable
              rows={pages.flatMap((p) => (p.data.voids ?? []).map((r) => ({ ...r, clubId: p.club.id, clubName: p.scope.club.displayName, tz: tzOf(p), currency: cur(p) })))}
              rowKey={(r) => r.id}
              empty={<EmptyState icon={Receipt} title="No voided invoices" />}
              columns={[
                { key: "n", header: "Invoice", cell: (r) => <span><span className="font-mono text-xs">{r.number}</span><span className="block text-xs text-zinc-500">{r.at ? formatDateTime(r.at, r.tz) : ""} · {r.clubName}</span></span> },
                { key: "m", header: "Member / reason", cell: (r) => <span className="text-sm">{r.memberName}<span className="block text-xs text-zinc-500">{r.reason}</span></span> },
                { key: "t", header: "Total", align: "right", cell: (r) => formatMoney(r.total, r.currency) },
              ]}
            />
          </Panel>
        </div>
      )}

      {view === "staff" &&
        pages.map((p) => (
          <Panel key={p.club.id} flush title={p.scope.club.displayName} description="Money in per person and method, less refunds: check each drawer.">
            <DataTable
              rows={(p.data.close ?? []).flatMap((s) => s.methods.map((m) => ({ key: `${s.staffId ?? "none"}:${m.method}`, name: s.name, ...m })))}
              rowKey={(r) => r.key}
              empty={<EmptyState icon={Wallet} title="No payments in this period" />}
              columns={[
                { key: "s", header: "Received by", cell: (r) => r.name },
                { key: "m", header: "Method", cell: (r) => METHOD_LABELS[r.method] ?? r.method },
                { key: "c", header: "Payments", align: "right", hideOnMobile: true, cell: (r) => r.count },
                { key: "r", header: "Received", align: "right", hideOnMobile: true, cell: (r) => formatMoney(r.received, cur(p)) },
                { key: "f", header: "Refunded", align: "right", hideOnMobile: true, cell: (r) => formatMoney(r.refunded, cur(p)) },
                { key: "n", header: "Net", align: "right", cell: (r) => <span className="font-semibold">{formatMoney(r.net, cur(p))}</span> },
              ]}
            />
          </Panel>
        ))}

      {view === "gst" && (
        <Panel flush description="Invoices issued in the period (voided ones left out). Taxable value is after discount.">
          <DataTable
            rows={pages.map((p) => ({ id: p.club.id, club: p.scope.club.displayName, currency: cur(p), ...p.data.gst! }))}
            rowKey={(r) => r.id}
            empty={<EmptyState icon={Receipt} title="No clubs selected" />}
            columns={[
              { key: "c", header: "Club", cell: (r) => r.club },
              { key: "i", header: "Invoices", align: "right", cell: (r) => `${r.invoices}${r.taxed ? ` (${r.taxed} with GST)` : ""}` },
              { key: "v", header: "Taxable value", align: "right", cell: (r) => formatMoney(fromMinor(toMinor(r.subtotal) - toMinor(r.discount)), r.currency) },
              { key: "t", header: "GST", align: "right", cell: (r) => formatMoney(r.tax, r.currency) },
              { key: "g", header: "Invoice total", align: "right", cell: (r) => <span className="font-semibold">{formatMoney(r.total, r.currency)}</span> },
            ]}
          />
        </Panel>
      )}
    </PageShell>
  );
}
