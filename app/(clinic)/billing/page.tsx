import Link from "next/link";
import { Banknote, Receipt, Wallet } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { LiveRefresh } from "@/components/app/live-refresh";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { ReasonDialog } from "@/components/app/reason-dialog";
import { StatusBadge } from "@/components/app/status-badge";
import { inputClass } from "@/components/app/styles";
import { TabNav } from "@/components/app/tabs";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { formatDate, formatDateTime, formatTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { addDaysToDateString, isValidDateString } from "@/lib/time";
import { cn } from "@/lib/utils";
import { collections, listInvoices, recentPayments, unbilledVisits } from "@/features/billing/billing.service";
import { balanceDue, METHOD_LABELS, paymentStatus, PAYMENT_STATUS_LABELS } from "@/features/billing/billing-rules";
import { dayRange } from "@/features/club/day-range";
import { withClub } from "@/features/club/page-data";
import { waiveVisitAction } from "@/features/club/billing.actions";
import { BillVisitDialog } from "./BillingForms";

export const metadata = { title: "Billing" };

type Tab = "collections" | "due" | "unbilled" | "invoices";

export default async function BillingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireClinic({ permission: "billing:read" });
  const params = await searchParams;
  const tab: Tab = (["collections", "due", "unbilled", "invoices"] as const).find((t) => t === params.tab) ?? "collections";

  const data = await withClub(ctx, async (tx, { club, rules, today }) => {
    // Reception sees today only, unless the club allows history.
    const history = rules["billing.receptionHistory"] || can(ctx, "reports:read");
    const to = history && params.to && isValidDateString(params.to) && params.to <= today ? params.to : today;
    let from = history && params.from && isValidDateString(params.from) ? params.from : to;
    if (from > to) from = to;
    if (from < addDaysToDateString(to, -366)) from = addDaysToDateString(to, -366);
    const range = dayRange(from, to, club.timezone);
    const unbilled = await unbilledVisits(tx);
    return {
      club,
      rules,
      today,
      from,
      to,
      history,
      unbilledCount: unbilled.length,
      collected: await collections(tx, range),
      payments: tab === "collections" ? await recentPayments(tx, range) : [],
      due: tab === "due" ? await listInvoices(tx, { ...range, status: "due" }) : [],
      invoices: tab === "invoices" ? await listInvoices(tx, range) : [],
      unbilled: tab === "unbilled" ? unbilled : [],
    };
  });
  const tz = data.club.timezone;
  const money = (v: string) => formatMoney(v, data.club.currency);
  const qs = (t: Tab) => `/billing?tab=${t}${data.history ? `&from=${data.from}&to=${data.to}` : ""}`;
  const single = data.from === data.to;
  const canManage = can(ctx, "billing:manage");

  const invoiceColumns = [
    {
      key: "no",
      header: "Invoice",
      cell: (i: (typeof data.invoices)[number]) => (
        <Link href={`/billing/${i.id}`} className="hover:underline">
          <span className="font-mono text-sm">{i.number}</span>
          <span className="block text-xs text-zinc-500">{formatDate(i.issuedAt, tz)}</span>
        </Link>
      ),
    },
    {
      key: "member",
      header: "Member",
      cell: (i: (typeof data.invoices)[number]) => (
        <Link href={`/members/${i.memberId}`} className="hover:underline">
          {i.memberName}
          <span className="block truncate text-xs text-zinc-500">{i.description}</span>
        </Link>
      ),
    },
    { key: "total", header: "Total", align: "right" as const, cell: (i: (typeof data.invoices)[number]) => money(i.total) },
    { key: "due", header: "Due", align: "right" as const, hideOnMobile: true, cell: (i: (typeof data.invoices)[number]) => (i.status === "void" ? "—" : money(balanceDue(i))) },
    {
      key: "st",
      header: "",
      align: "right" as const,
      cell: (i: (typeof data.invoices)[number]) => {
        const s = paymentStatus(i);
        return <StatusBadge tone={s === "paid" ? "success" : s === "void" ? "neutral" : "warning"}>{PAYMENT_STATUS_LABELS[s]}</StatusBadge>;
      },
    },
  ];

  return (
    <PageShell>
      <LiveRefresh src="/api/live/club" />
      <PageHeader icon={Receipt} eyebrow={data.club.displayName} title="Billing" description={single ? formatDate(data.from, tz) : `${formatDate(data.from, tz)} to ${formatDate(data.to, tz)}`} />

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label={single && data.from === data.today ? "Collected today" : "Collected"} value={money(data.collected.total)} icon={Wallet} hint="Payments minus refunds" />
        {data.collected.byMethod.slice(0, 2).map((m) => (
          <StatCard key={m.method} label={METHOD_LABELS[m.method] ?? m.method} value={money(m.net)} icon={Banknote} hint={`${m.count} payment${m.count === 1 ? "" : "s"}`} />
        ))}
      </div>

      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
        <TabNav
          label="Billing sections"
          active={tab}
          tabs={[
            { key: "collections", label: "Payments", href: qs("collections") },
            { key: "due", label: "Unpaid invoices", href: qs("due") },
            { key: "unbilled", label: "Visits to bill", href: qs("unbilled"), badge: data.unbilledCount ? <StatusBadge tone="warning">{data.unbilledCount}</StatusBadge> : undefined },
            { key: "invoices", label: "All invoices", href: qs("invoices") },
          ]}
        />
        {data.history && (tab === "collections" || tab === "invoices") && (
          <form className="flex items-center gap-2">
            <input type="hidden" name="tab" value={tab} />
            <input type="date" name="from" defaultValue={data.from} max={data.today} aria-label="From" className={cn(inputClass, "h-10 w-40")} />
            <input type="date" name="to" defaultValue={data.to} max={data.today} aria-label="To" className={cn(inputClass, "h-10 w-40")} />
            <button type="submit" className={buttonClass("secondary", "sm")}>
              Show
            </button>
          </form>
        )}
      </div>

      {tab === "collections" && (
        <Panel flush>
          <DataTable
            rows={data.payments}
            rowKey={(p) => p.id}
            empty={<EmptyState icon={Wallet} title="No payments" description="Payments taken at the desk appear here." />}
            columns={[
              { key: "when", header: "When", cell: (p) => (single ? formatTime(p.receivedAt, tz) : formatDateTime(p.receivedAt, tz)) },
              {
                key: "member",
                header: "Member",
                cell: (p) => (
                  <span>
                    {p.memberName}
                    <Link href={`/billing/${p.invoiceId}`} className="block font-mono text-xs text-zinc-500 hover:underline">
                      {p.invoiceNumber}
                    </Link>
                  </span>
                ),
              },
              { key: "method", header: "Method", hideOnMobile: true, cell: (p) => `${METHOD_LABELS[p.method] ?? p.method}${p.reference ? ` · ${p.reference}` : ""}` },
              { key: "amount", header: "Amount", align: "right", cell: (p) => (p.kind === "refund" ? <span className="text-red-600">- {money(p.amount)}</span> : money(p.amount)) },
            ]}
          />
        </Panel>
      )}

      {tab === "due" && (
        <Panel flush description="Invoices with money still owed, oldest debts included.">
          <DataTable rows={data.due} rowKey={(i) => i.id} empty={<EmptyState icon={Receipt} title="Nothing unpaid" />} columns={invoiceColumns} />
        </Panel>
      )}

      {tab === "invoices" && (
        <Panel flush>
          <DataTable rows={data.invoices} rowKey={(i) => i.id} empty={<EmptyState icon={Receipt} title="No invoices in this period" />} columns={invoiceColumns} />
        </Panel>
      )}

      {tab === "unbilled" && (
        <Panel flush description="Visits not covered by a package. Bill each one, or waive it with a reason.">
          <DataTable
            rows={data.unbilled}
            rowKey={(v) => v.id}
            empty={<EmptyState icon={Receipt} title="No visits to bill" />}
            columns={[
              {
                key: "member",
                header: "Member",
                cell: (v) => (
                  <Link href={`/members/${v.memberId}`} className="hover:underline">
                    {v.memberName}
                    <span className="block font-mono text-xs text-zinc-500">{v.memberCode}</span>
                  </Link>
                ),
              },
              { key: "when", header: "Visit", cell: (v) => formatDateTime(v.checkInAt, tz) },
              { key: "st", header: "", hideOnMobile: true, cell: (v) => (v.status === "open" ? <StatusBadge tone="success">Inside</StatusBadge> : null) },
              {
                key: "act",
                header: "",
                align: "right",
                cell: (v) =>
                  canManage ? (
                    <span className="flex justify-end gap-2">
                      <BillVisitDialog visitId={v.id} memberName={v.memberName} price={String(data.rules["billing.singleVisitPrice"])} methods={data.rules["billing.methods"]} referenceRequired={data.rules["billing.referenceRequired"]} />
                      {can(ctx, "billing:discount") && (
                        <ReasonDialog action={waiveVisitAction} hidden={{ visitId: v.id }} trigger="Waive" title="Waive this visit?" description="The visit stays on record as free, with your reason." submitLabel="Waive visit" successMessage="Visit waived" />
                      )}
                    </span>
                  ) : null,
              },
            ]}
          />
        </Panel>
      )}
    </PageShell>
  );
}
