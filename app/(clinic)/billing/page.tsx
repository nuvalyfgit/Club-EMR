import Link from "next/link";
import { AlertTriangle, Banknote, Calculator, Download, MessageCircle, Printer, ReceiptIndianRupee as Receipt, Search, Users, Wallet } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { LiveRefresh } from "@/components/app/live-refresh";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { Pager, pageOffset, PAGE_SIZE } from "@/components/app/pager";
import { ReasonDialog } from "@/components/app/reason-dialog";
import { StatusBadge } from "@/components/app/status-badge";
import { inputClass } from "@/components/app/styles";
import { TabNav } from "@/components/app/tabs";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { currencySymbol } from "@/lib/currency";
import { formatDate, formatDateTime, formatTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { addDaysToDateString, isValidDateString } from "@/lib/time";
import { cn } from "@/lib/utils";
import {
  collections,
  countInvoices,
  countPayments,
  countUnbilledVisits,
  dayClose,
  duesByMember,
  duesSummary,
  listInvoices,
  paymentStaff,
  recentPayments,
  unbilledVisits,
} from "@/features/billing/billing.service";
import { getMember } from "@/features/members/members.service";
import { formatMobile, whatsappLink } from "@/lib/phone";
import { balanceDue, METHOD_LABELS, paymentStatus, PAYMENT_STATUS_LABELS } from "@/features/billing/billing-rules";
import { dayRange } from "@/features/club/day-range";
import { withClub } from "@/features/club/page-data";
import { reversePaymentAction, waiveVisitAction } from "@/features/club/billing.actions";
import { BillVisitDialog, CollectDuesDialog } from "./BillingForms";

export const metadata = { title: "Billing" };

const TABS = ["collections", "dayclose", "due", "unbilled", "invoices"] as const;
type Tab = (typeof TABS)[number];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REVERSED_MARK = /\(payment ([0-9a-f-]{36})\)/i;

export default async function BillingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireClinic({ permission: "billing:read" });
  const params = await searchParams;
  const tab: Tab = TABS.find((t) => t === params.tab) ?? "collections";
  const offset = pageOffset(params.page);
  const q = params.q?.trim().slice(0, 80) || undefined;
  const memberId = params.member && UUID.test(params.member) ? params.member : undefined;
  const staffId = params.staff && UUID.test(params.staff) ? params.staff : undefined;
  const method = params.method && /^[a-z_]{2,20}$/.test(params.method) ? params.method : undefined;

  const data = await withClub(ctx, async (tx, { club, rules, today }) => {
    // Reception sees today only, unless the club allows history.
    const history = rules["billing.receptionHistory"] || can(ctx, "reports:read");
    const to = history && params.to && isValidDateString(params.to) && params.to <= today ? params.to : today;
    let from = history && params.from && isValidDateString(params.from) ? params.from : to;
    if (from > to) from = to;
    if (from < addDaysToDateString(to, -366)) from = addDaysToDateString(to, -366);
    const range = dayRange(from, to, club.timezone);
    const payFilter = { ...range, staffId, method };
    const invFilter = { ...range, search: q, memberId };
    return {
      club,
      rules,
      today,
      from,
      to,
      history,
      member: memberId ? await getMember(tx, memberId) : null,
      unbilledCount: await countUnbilledVisits(tx),
      dues: await duesSummary(tx, today),
      collected: await collections(tx, range),
      staff: tab === "collections" ? await paymentStaff(tx, range) : [],
      payments: tab === "collections" ? await recentPayments(tx, { ...payFilter, limit: PAGE_SIZE, offset }) : [],
      paymentCount: tab === "collections" ? await countPayments(tx, payFilter) : 0,
      close: tab === "dayclose" ? await dayClose(tx, range) : [],
      due: tab === "due" ? await duesByMember(tx, today, { q, limit: PAGE_SIZE, offset }) : { total: 0, rows: [] },
      invoices: tab === "invoices" ? await listInvoices(tx, { ...invFilter, limit: PAGE_SIZE, offset }) : [],
      invoiceCount: tab === "invoices" ? await countInvoices(tx, invFilter) : 0,
      unbilled: tab === "unbilled" ? await unbilledVisits(tx, { limit: PAGE_SIZE, offset }) : [],
    };
  });
  const tz = data.club.timezone;
  const money = (v: string) => formatMoney(v, data.club.currency);
  const range: Record<string, string> = data.history ? { from: data.from, to: data.to } : {};
  const qs = (t: Tab) => {
    const p = new URLSearchParams({ tab: t, ...range });
    return `/billing?${p}`;
  };
  const single = data.from === data.to;
  const canManage = can(ctx, "billing:manage");
  const canVoid = can(ctx, "billing:void");
  const methods = data.rules["billing.methods"];
  const refRequired = data.rules["billing.referenceRequired"];
  const reversed = new Set(data.payments.filter((p) => p.kind === "refund").map((p) => p.note?.match(REVERSED_MARK)?.[1]).filter(Boolean) as string[]);
  const dayStart = new Date(`${data.today}T00:00:00Z`);
  const billing = {
    price: String(data.rules["billing.singleVisitPrice"]),
    currencySymbol: currencySymbol(data.club.currency),
    tax: { enabled: data.rules["billing.taxEnabled"], rate: data.rules["billing.taxRate"], inclusive: data.rules["billing.taxInclusive"] },
    methods,
    referenceRequired: refRequired,
    discountLimit: can(ctx, "billing:discount") ? data.rules["billing.discountManager"] : data.rules["billing.discountReception"],
    canDiscountAbove: can(ctx, "billing:discount"),
    today: data.today,
    dueDays: data.rules["billing.dueDays"],
  };
  const exportHref = (kind: string, extra: Record<string, string | undefined> = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...range, ...extra })) if (v) p.set(k, v);
    return `/api/club/export/${kind}?${p}`;
  };
  const csvLink = (href: string) =>
    can(ctx, "reports:read") ? (
      <a href={href} className={buttonClass("secondary", "sm")}>
        <Download className="h-4 w-4" aria-hidden /> CSV
      </a>
    ) : null;
  const rangeForm = (extra?: React.ReactNode) =>
    data.history && (
      <form className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
        <input type="hidden" name="tab" value={tab} />
        {extra}
        <input type="date" name="from" defaultValue={data.from} max={data.today} aria-label="From" className={cn(inputClass, "h-10 min-w-0 flex-1 basis-32 sm:w-40 sm:flex-none")} />
        <input type="date" name="to" defaultValue={data.to} max={data.today} aria-label="To" className={cn(inputClass, "h-10 min-w-0 flex-1 basis-32 sm:w-40 sm:flex-none")} />
        <button type="submit" className={buttonClass("secondary", "sm")}>
          Show
        </button>
      </form>
    );

  return (
    <PageShell>
      <LiveRefresh src="/api/live/club" />
      <PageHeader icon={Receipt} title="Billing" description={single ? formatDate(data.from, "UTC") : `${formatDate(data.from, "UTC")} to ${formatDate(data.to, "UTC")}`} />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard label={single && data.from === data.today ? "Collected today" : "Collected"} value={money(data.collected.total)} icon={Wallet} hint="Payments minus refunds" />
        {data.collected.byMethod.map((m) => (
          <StatCard key={m.method} label={METHOD_LABELS[m.method] ?? m.method} value={money(m.net)} icon={Banknote} hint={`${m.count} payment${m.count === 1 ? "" : "s"}`} />
        ))}
      </div>

      <TabNav
        label="Billing sections"
        active={tab}
        tabs={[
          { key: "collections", label: "Payments", href: qs("collections") },
          { key: "dayclose", label: "Day close", href: qs("dayclose") },
          { key: "due", label: "Dues", href: qs("due"), badge: data.dues.invoices ? <StatusBadge tone={Number(data.dues.overdue) > 0 ? "danger" : "warning"}>{data.dues.members}</StatusBadge> : undefined },
          { key: "unbilled", label: "Visits to bill", href: qs("unbilled"), badge: data.unbilledCount ? <StatusBadge tone="warning">{data.unbilledCount}</StatusBadge> : undefined },
          { key: "invoices", label: "All invoices", href: qs("invoices") },
        ]}
      />

      {tab === "collections" && (
        <Panel
          flush
          title="Payments"
          description="Every payment and refund, with who took it. Reception can reverse their own payment the same day."
          actions={
            <>
              {rangeForm(
                <>
                  <select name="staff" defaultValue={staffId ?? ""} aria-label="Received by" className={cn(inputClass, "h-10 w-full sm:w-44")}>
                    <option value="">Anyone</option>
                    {data.staff.map((s) => (
                      <option key={s.id} value={s.id}>
                        {`${s.firstName} ${s.lastName ?? ""}`.trim()}
                      </option>
                    ))}
                  </select>
                  <select name="method" defaultValue={method ?? ""} aria-label="Method" className={cn(inputClass, "h-10 w-full sm:w-36")}>
                    <option value="">All methods</option>
                    {methods.map((m) => (
                      <option key={m} value={m}>
                        {METHOD_LABELS[m] ?? m}
                      </option>
                    ))}
                  </select>
                </>,
              )}
              {csvLink(exportHref("payments", { staff: staffId, method }))}
            </>
          }
        >
          <DataTable
            rows={data.payments}
            rowKey={(p) => p.id}
            empty={<EmptyState icon={Wallet} title="No money in yet" description="Payments you take at the desk show up here, newest first." />}
            columns={[
              { key: "when", header: "When", sortValue: (p) => p.receivedAt, cell: (p) => (single ? formatTime(p.receivedAt, tz) : formatDateTime(p.receivedAt, tz)) },
              {
                key: "member",
                header: "Member",
                sortValue: (p) => p.memberName,
                cell: (p) => (
                  <span>
                    <Link href={`/members/${p.memberId}`} className="hover:underline">
                      {p.memberName}
                    </Link>
                    <Link href={`/billing/${p.invoiceId}`} className="block font-mono text-xs text-zinc-500 hover:underline">
                      {p.invoiceNumber}
                    </Link>
                  </span>
                ),
              },
              { key: "method", header: "Method", cell: (p) => <span className="text-sm">{METHOD_LABELS[p.method] ?? p.method}{p.reference ? <span className="block text-xs text-zinc-500">{p.reference}</span> : null}</span> },
              { key: "by", header: "Received by", hideOnMobile: true, sortValue: (p) => p.receivedByName, cell: (p) => <span className="text-sm">{p.receivedByName}</span> },
              {
                key: "amount",
                header: "Amount",
                align: "right",
                sortValue: (p) => (p.kind === "refund" ? -Number(p.amount) : Number(p.amount)),
                cell: (p) =>
                  p.kind === "refund" ? (
                    <span className="text-red-600 dark:text-red-400" title={p.note ?? undefined}>
                      − {money(p.amount)}
                      <span className="block text-xs">{REVERSED_MARK.test(p.note ?? "") ? "Reversed" : "Refund"}</span>
                    </span>
                  ) : (
                    <span>
                      {money(p.amount)}
                      {reversed.has(p.id) && <span className="block text-xs text-zinc-500">Reversed</span>}
                    </span>
                  ),
              },
              {
                key: "act",
                header: <span className="sr-only">Actions</span>,
                align: "right",
                cell: (p) =>
                  canManage && p.kind === "payment" && !reversed.has(p.id) && (canVoid || (p.receivedBy === ctx.userId && p.receivedAt >= dayStart)) ? (
                    <ReasonDialog
                      action={reversePaymentAction}
                      hidden={{ paymentId: p.id }}
                      trigger="Reverse"
                      variant="ghost"
                      title="Reverse this payment?"
                      description={`${money(p.amount)} by ${METHOD_LABELS[p.method] ?? p.method}. Use this for a payment entered by mistake; the amount is owed again until it is recorded correctly.`}
                      placeholder="Entered as cash, was UPI"
                      submitLabel="Reverse payment"
                      successMessage="Payment reversed"
                      destructive
                    />
                  ) : null,
              },
            ]}
          />
          <Pager total={data.paymentCount} offset={offset} shown={data.payments.length} basePath="/billing" params={{ tab, ...range, staff: staffId, method }} noun="payments" />
        </Panel>
      )}

      {tab === "dayclose" && (
        <Panel
          title="Day close"
          description="Money taken per person and method (payments minus refunds). Count the cash drawer against the cash lines."
          actions={
            <>
              {rangeForm()}
              {csvLink(exportHref("dayclose"))}
            </>
          }
        >
          {data.close.length === 0 ? (
            <EmptyState icon={Calculator} title="Nothing collected in these dates" description="Try a wider range of dates." />
          ) : (
            <div className="space-y-6">
              {data.close.map((s) => (
                <div key={s.staffId ?? "none"} className="rounded-2xl border border-zinc-200 dark:border-zinc-800">
                  <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-3 dark:border-zinc-800">
                    <p className="font-semibold text-zinc-900 dark:text-zinc-100">{s.name}</p>
                    <p className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">{money(s.net)}</p>
                  </div>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs font-medium text-zinc-500">
                        <th className="px-5 py-2 font-semibold">Method</th>
                        <th className="px-5 py-2 text-right font-semibold">Payments</th>
                        <th className="px-5 py-2 text-right font-semibold">Received</th>
                        <th className="px-5 py-2 text-right font-semibold">Refunded</th>
                        <th className="px-5 py-2 text-right font-semibold">Net</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                      {s.methods.map((m) => (
                        <tr key={m.method} className={m.method === "cash" ? "bg-amber-50/50 dark:bg-amber-950/10" : undefined}>
                          <td className="px-5 py-2">{METHOD_LABELS[m.method] ?? m.method}{m.method === "cash" ? " (drawer)" : ""}</td>
                          <td className="px-5 py-2 text-right tabular-nums">{m.count}</td>
                          <td className="px-5 py-2 text-right tabular-nums">{money(m.received)}</td>
                          <td className="px-5 py-2 text-right tabular-nums">{Number(m.refunded) > 0 ? `− ${money(m.refunded)}` : "—"}</td>
                          <td className="px-5 py-2 text-right font-semibold tabular-nums">{money(m.net)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      {tab === "due" && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard label="Total dues" value={money(data.dues.total)} icon={Wallet} hint={`${data.dues.invoices} invoice${data.dues.invoices === 1 ? "" : "s"}`} />
            <StatCard label="Overdue" value={money(data.dues.overdue)} icon={AlertTriangle} hint="Past the due date" />
            <StatCard label="Members owing" value={data.dues.members} icon={Users} />
            <StatCard label="Older than 60 days" value={money(data.dues.ages.d61plus)} icon={AlertTriangle} hint={`31–60 days: ${money(data.dues.ages.d31to60)}`} />
          </div>
          <Panel
            flush
            title="Who owes"
            description="Each member's dues together, largest overdue first. Collect all pays the oldest invoice first."
            actions={
              <>
                <form role="search" className="flex gap-2">
                  <input type="hidden" name="tab" value="due" />
                  <input name="q" defaultValue={q} placeholder="Name, ID, mobile or invoice" aria-label="Search dues" className={cn(inputClass, "h-10 w-full sm:w-56")} />
                  <button type="submit" className={buttonClass("secondary", "sm")} aria-label="Search">
                    <Search className="h-4 w-4" aria-hidden />
                  </button>
                </form>
                {csvLink(exportHref("dues"))}
              </>
            }
          >
            <DataTable
              rows={data.due.rows}
              rowKey={(d) => d.memberId}
              empty={<EmptyState icon={Receipt} title={q ? "Nobody matches" : "No dues"} description={q ? "Try another name or number." : "Every invoice is paid."} />}
              columns={[
                {
                  key: "member",
                  header: "Member",
                  sortValue: (d) => d.memberName,
                  cell: (d) => (
                    <Link href={`/members/${d.memberId}#invoices`} className="hover:underline">
                      <span className="font-medium text-zinc-900 dark:text-zinc-100">{d.memberName}</span>
                      <span className="block text-xs text-zinc-500">{formatMobile(d.memberMobile)}</span>
                    </Link>
                  ),
                },
                {
                  key: "inv",
                  header: "Invoices",
                  cell: (d) => (
                    <span className="flex flex-wrap gap-x-2 text-xs">
                      {d.numbers.map((n, i) => (
                        <Link key={d.invoiceIds[i]} href={`/billing/${d.invoiceIds[i]}`} className="font-mono text-zinc-600 hover:underline dark:text-zinc-400">
                          {n}
                        </Link>
                      ))}
                    </span>
                  ),
                },
                {
                  key: "owed",
                  header: "Owed",
                  align: "right",
                  sortValue: (d) => Number(d.owed),
                  cell: (d) => (
                    <span>
                      <span className="font-semibold text-amber-700 dark:text-amber-400">{money(d.owed)}</span>
                      {Number(d.overdue) > 0 && <span className="block text-xs text-red-600 dark:text-red-400">{money(d.overdue)} overdue</span>}
                    </span>
                  ),
                },
                {
                  key: "by",
                  header: "Due by",
                  sortValue: (d) => d.firstDue,
                  cell: (d) =>
                    d.firstDue ? (
                      <span className={cn("text-sm", d.firstDue < data.today && "font-medium text-red-600 dark:text-red-400")}>{formatDate(d.firstDue, "UTC")}</span>
                    ) : (
                      <span className="text-sm text-zinc-400">Not set</span>
                    ),
                },
                {
                  key: "act",
                  header: <span className="sr-only">Actions</span>,
                  align: "right",
                  cell: (d) => (
                    <span className="flex justify-end gap-1">
                      {canManage && <CollectDuesDialog memberId={d.memberId} memberName={d.memberName} total={d.owed} totalText={money(d.owed)} methods={methods} referenceRequired={refRequired} trigger={d.invoices > 1 ? "Collect all" : "Collect"} />}
                      <a
                        href={whatsappLink(
                          d.memberMobile,
                          `Hello ${d.memberName.split(" ")[0]}, a balance of ${money(d.owed)} is due at ${data.club.displayName}${d.firstDue ? ` (due by ${formatDate(d.firstDue, "UTC")})` : ""}. Please pay at the desk on your next visit, or reply here.${data.rules["billing.upiId"] ? ` UPI: ${data.rules["billing.upiId"]}` : ""}`,
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={buttonClass("ghost", "sm")}
                        aria-label={`Remind ${d.memberName} on WhatsApp`}
                        title="Remind on WhatsApp"
                      >
                        <MessageCircle className="h-4 w-4" aria-hidden />
                      </a>
                      {d.invoices === 1 && (
                        <a href={`/print/invoice/${d.invoiceIds[0]}?auto=1`} target="_blank" rel="noopener" className={buttonClass("ghost", "sm")} aria-label={`Print ${d.numbers[0]}`} title="Print">
                          <Printer className="h-4 w-4" aria-hidden />
                        </a>
                      )}
                    </span>
                  ),
                },
              ]}
            />
            <Pager total={data.due.total} offset={offset} shown={data.due.rows.length} basePath="/billing" params={{ tab: "due", q }} noun="members" />
          </Panel>
        </>
      )}

      {tab === "invoices" && (
        <Panel
          flush
          title={data.member ? `Invoices: ${data.member.fullName}` : "Invoices"}
          description={data.member ? "All dates in the range." : undefined}
          actions={
            <>
              <form role="search" className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <input type="hidden" name="tab" value="invoices" />
                {memberId && <input type="hidden" name="member" value={memberId} />}
                <input name="q" defaultValue={q} placeholder="Number, name, ID or mobile" aria-label="Search invoices" className={cn(inputClass, "h-10 w-full sm:w-52")} />
                {data.history && (
                  <>
                    <input type="date" name="from" defaultValue={data.from} max={data.today} aria-label="From" className={cn(inputClass, "h-10 min-w-0 flex-1 basis-32 sm:w-40 sm:flex-none")} />
                    <input type="date" name="to" defaultValue={data.to} max={data.today} aria-label="To" className={cn(inputClass, "h-10 min-w-0 flex-1 basis-32 sm:w-40 sm:flex-none")} />
                  </>
                )}
                <button type="submit" className={buttonClass("secondary", "sm")}>
                  Show
                </button>
                {(q || memberId) && (
                  <Link href={qs("invoices")} className={buttonClass("ghost", "sm")}>
                    Clear
                  </Link>
                )}
              </form>
              {csvLink(exportHref("invoices", { q, member: memberId }))}
            </>
          }
        >
          <DataTable
            rows={data.invoices}
            rowKey={(i) => i.id}
            empty={<EmptyState icon={Receipt} title="No invoices" description={q ? "Nothing matches the search." : "No invoices in this period."} />}
            columns={[
              {
                key: "no",
                header: "Invoice",
                sortValue: (i) => i.issuedAt,
                cell: (i) => (
                  <Link href={`/billing/${i.id}`} className="hover:underline">
                    <span className="font-mono text-sm">{i.number}</span>
                    <span className="block text-xs text-zinc-500">{formatDate(i.issuedAt, tz)}</span>
                  </Link>
                ),
              },
              {
                key: "member",
                header: "Member",
                sortValue: (i) => i.memberName,
                cell: (i) => (
                  <Link href={`/members/${i.memberId}`} className="hover:underline">
                    {i.memberName}
                    <span className="block truncate text-xs text-zinc-500">{i.description}</span>
                  </Link>
                ),
              },
              { key: "total", header: "Total", align: "right", sortValue: (i) => Number(i.total), cell: (i) => money(i.total) },
              { key: "due", header: "Due", align: "right", sortValue: (i) => (i.status === "void" ? null : Number(balanceDue(i))), cell: (i) => (i.status === "void" || Number(balanceDue(i)) <= 0 ? "—" : money(balanceDue(i))) },
              {
                key: "st",
                header: <span className="sr-only">Status</span>,
                align: "right",
                cell: (i) => {
                  const s = paymentStatus(i);
                  return <StatusBadge tone={s === "paid" ? "success" : s === "void" || s === "closed" ? "neutral" : "warning"}>{PAYMENT_STATUS_LABELS[s]}</StatusBadge>;
                },
              },
            ]}
          />
          <Pager total={data.invoiceCount} offset={offset} shown={data.invoices.length} basePath="/billing" params={{ tab: "invoices", ...range, q, member: memberId }} noun="invoices" />
        </Panel>
      )}

      {tab === "unbilled" && (
        <Panel flush title="Visits to bill" description="Visits not covered by a package and not invoiced yet. Bill each one, or waive it with a reason.">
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
              { key: "st", header: <span className="sr-only">State</span>, hideOnMobile: true, cell: (v) => (v.status === "open" ? <StatusBadge tone="success">Inside</StatusBadge> : null) },
              {
                key: "act",
                header: <span className="sr-only">Actions</span>,
                align: "right",
                cell: (v) =>
                  canManage ? (
                    <span className="flex justify-end gap-2">
                      <BillVisitDialog visitId={v.id} memberName={v.memberName} {...billing} />
                      {can(ctx, "billing:discount") && (
                        <ReasonDialog action={waiveVisitAction} hidden={{ visitId: v.id }} trigger="Waive" title="Waive this visit?" description="The visit stays on record as free, with your reason." submitLabel="Waive visit" successMessage="Visit waived" />
                      )}
                    </span>
                  ) : null,
              },
            ]}
          />
          <Pager total={data.unbilledCount} offset={offset} shown={data.unbilled.length} basePath="/billing" params={{ tab: "unbilled" }} noun="visits" />
        </Panel>
      )}
    </PageShell>
  );
}
