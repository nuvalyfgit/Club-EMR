import Link from "next/link";
import { notFound } from "next/navigation";
import { FileDown, Printer, ReceiptIndianRupee as Receipt, ScrollText } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { DetailList, PageHeader, PageShell, Panel } from "@/components/app/page";
import { ReasonDialog } from "@/components/app/reason-dialog";
import { StatusBadge } from "@/components/app/status-badge";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { formatMobile } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { getInvoice } from "@/features/billing/billing.service";
import { amountInWords, balanceDue, gstSplit, METHOD_LABELS, paymentStatus, PAYMENT_STATUS_LABELS } from "@/features/billing/billing-rules";
import { SUBSCRIPTION_STATUS_LABELS } from "@/features/attendance/visit-labels";
import { dayRange } from "@/features/club/day-range";
import { withClub } from "@/features/club/page-data";
import { reversePaymentAction, voidInvoiceAction, writeOffAction } from "@/features/club/billing.actions";
import { RecordPaymentDialog, RefundDialog } from "../BillingForms";

export const metadata = { title: "Invoice" };

const REVERSED_MARK = /\(payment ([0-9a-f-]{36})\)/i;

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireClinic({ permission: "billing:read" });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await withClub(ctx, async (tx, { club, rules, today }) => ({ club, rules, today, found: await getInvoice(tx, id) }));
  if (!data.found) notFound();
  const { invoice, payments, package: pkg } = data.found;
  const tz = data.club.timezone;
  const money = (v: string) => formatMoney(v, data.club.currency);
  const status = paymentStatus(invoice);
  const due = balanceDue(invoice);
  const isVoid = invoice.status === "void";
  const owes = !isVoid && Number(due) > 0;
  const canManage = can(ctx, "billing:manage");
  const canVoid = can(ctx, "billing:void");
  const dayStart = dayRange(data.today, data.today, tz).from;
  // A reversal is a refund row whose note names the payment it undoes.
  const reversedIds = new Set(payments.filter((p) => p.kind === "refund").map((p) => p.note?.match(REVERSED_MARK)?.[1]).filter(Boolean) as string[]);
  const tax = Number(invoice.taxAmount) > 0;
  const split = tax ? gstSplit(invoice.taxAmount) : null;
  const halfRate = Number(invoice.taxRate) / 2;

  return (
    <PageShell width="narrow">
      <PageHeader
        icon={Receipt}
        eyebrow={<span className="font-mono">{invoice.number}</span>}
        title={data.found.memberName}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={status === "paid" ? "success" : isVoid || status === "closed" ? "neutral" : "warning"}>{PAYMENT_STATUS_LABELS[status]}</StatusBadge>
            <span className="text-sm">Issued {formatDateTime(invoice.issuedAt, tz)}</span>
          </span>
        }
        actions={
          <>
            {owes && canManage && <RecordPaymentDialog invoiceId={invoice.id} due={money(due)} methods={data.rules["billing.methods"]} referenceRequired={data.rules["billing.referenceRequired"]} />}
            <a href={`/api/club/invoices/${invoice.id}/pdf`} target="_blank" rel="noopener" className={buttonClass("secondary", "md")}>
              <FileDown className="h-4 w-4" aria-hidden /> PDF
            </a>
            <a href={`/print/invoice/${invoice.id}?receipt=1&auto=1`} target="_blank" rel="noopener" className={buttonClass("secondary", "md")} title="Narrow receipt for an 80 mm printer">
              <ScrollText className="h-4 w-4" aria-hidden /> Receipt
            </a>
            <a href={`/print/invoice/${invoice.id}?auto=1`} target="_blank" rel="noopener" className={buttonClass("primary", "md")}>
              <Printer className="h-4 w-4" aria-hidden /> Print now
            </a>
          </>
        }
      />

      <Panel title="Invoice">
        <DetailList
          items={[
            {
              label: "Member",
              value: (
                <Link href={`/members/${invoice.memberId}`} className="hover:underline">
                  {data.found.memberName} · <span className="font-mono">{data.found.memberCode}</span>
                </Link>
              ),
            },
            { label: "Mobile", value: formatMobile(data.found.memberMobile) },
            { label: "For", value: invoice.description },
            ...(pkg
              ? [
                  {
                    label: "Package",
                    value: (
                      <span className="flex flex-wrap items-center gap-2">
                        {pkg.startsOn ? `${formatDate(pkg.startsOn, "UTC")} to ${pkg.endsOn ? formatDate(pkg.endsOn, "UTC") : "open"}` : pkg.requestedStart ? `Starts ${formatDate(pkg.requestedStart, "UTC")} once paid` : "Starts once paid"}
                        <StatusBadge tone={pkg.status === "active" ? "success" : "neutral"}>{SUBSCRIPTION_STATUS_LABELS[pkg.status] ?? pkg.status}</StatusBadge>
                      </span>
                    ),
                  },
                ]
              : []),
            { label: "Price", value: money(invoice.subtotal) },
            ...(Number(invoice.discount) > 0 ? [{ label: "Discount", value: `− ${money(invoice.discount)}${invoice.discountReason ? ` (${invoice.discountReason})` : ""}` }] : []),
            ...(tax && split
              ? invoice.sellerGstin
                ? [
                    { label: `CGST ${halfRate}%`, value: `${money(split.cgst)}${invoice.taxInclusive ? " (included)" : ""}` },
                    { label: `SGST ${halfRate}%`, value: `${money(split.sgst)}${invoice.taxInclusive ? " (included)" : ""}` },
                  ]
                : [{ label: `Tax ${Number(invoice.taxRate)}%`, value: `${money(invoice.taxAmount)}${invoice.taxInclusive ? " (included)" : ""}` }]
              : []),
            { label: "Total", value: <span className="font-semibold">{money(invoice.total)}</span> },
            ...(!isVoid ? [{ label: "In words", value: <span className="text-sm text-zinc-600 dark:text-zinc-400">{amountInWords(invoice.total)}</span> }] : []),
            { label: "Paid", value: money(invoice.amountPaid) },
            ...(Number(invoice.writtenOff) > 0 ? [{ label: "Written off", value: `${money(invoice.writtenOff)}${invoice.writeOffReason ? ` (${invoice.writeOffReason})` : ""}` }] : []),
            { label: "Balance due", value: <span className={cn("font-semibold", owes && "text-amber-700 dark:text-amber-400")}>{isVoid ? "—" : money(due)}</span> },
            ...(owes && invoice.dueOn
              ? [{ label: "Due by", value: <span className="flex items-center gap-2">{formatDate(invoice.dueOn, "UTC")}{invoice.dueOn < data.today && <StatusBadge tone="danger">Overdue</StatusBadge>}</span> }]
              : []),
            ...(invoice.sellerGstin ? [{ label: "GSTIN", value: <span className="font-mono">{invoice.sellerGstin}</span> }] : []),
            ...(invoice.sacCode ? [{ label: "SAC", value: <span className="font-mono">{invoice.sacCode}</span> }] : []),
            ...(isVoid ? [{ label: "Voided", value: `${invoice.voidedAt ? formatDateTime(invoice.voidedAt, tz) : ""}${invoice.voidReason ? ` · ${invoice.voidReason}` : ""}` }] : []),
          ]}
        />
      </Panel>

      <Panel flush title="Payments">
        <DataTable
          rows={payments}
          rowKey={(p) => p.id}
          empty={<p className="px-6 py-2 text-sm text-zinc-500 lg:px-8">No payments yet.</p>}
          columns={[
            { key: "when", header: "When", cell: (p) => formatDateTime(p.receivedAt, tz) },
            {
              key: "how",
              header: "Method",
              cell: (p) => (
                <span className="text-sm">
                  {p.kind === "refund" ? (REVERSED_MARK.test(p.note ?? "") ? "Reversed · " : "Refund · ") : ""}
                  {METHOD_LABELS[p.method] ?? p.method}
                  {p.reference ? ` · ${p.reference}` : ""}
                  {p.kind === "refund" && p.note && <span className="block text-xs text-zinc-500">{p.note.replace(REVERSED_MARK, "").trim()}</span>}
                </span>
              ),
            },
            { key: "by", header: "Received by", hideOnMobile: true, cell: (p) => <span className="text-sm">{p.receivedByName ?? "Admin panel"}</span> },
            {
              key: "amt",
              header: "Amount",
              align: "right",
              cell: (p) =>
                p.kind === "refund" ? (
                  <span className="text-red-600 dark:text-red-400">− {money(p.amount)}</span>
                ) : (
                  <span>
                    {money(p.amount)}
                    {reversedIds.has(p.id) && <span className="block text-xs text-zinc-500">Reversed</span>}
                  </span>
                ),
            },
            {
              key: "act",
              header: <span className="sr-only">Actions</span>,
              align: "right",
              cell: (p) =>
                !isVoid && canManage && p.kind === "payment" && !reversedIds.has(p.id) && (canVoid || (p.receivedBy === ctx.userId && p.receivedAt >= dayStart)) ? (
                  <ReasonDialog
                    action={reversePaymentAction}
                    hidden={{ paymentId: p.id }}
                    trigger="Reverse"
                    variant="ghost"
                    title="Reverse this payment?"
                    description={`${money(p.amount)} by ${METHOD_LABELS[p.method] ?? p.method}. Use this for a payment entered by mistake: the amount is owed again until it is recorded correctly.`}
                    placeholder="Entered as cash, was UPI"
                    submitLabel="Reverse payment"
                    successMessage="Payment reversed"
                    destructive
                  />
                ) : null,
            },
          ]}
        />
      </Panel>

      {!isVoid && canVoid && (
        <Panel title="Corrections" description="Refund money paid back, write off a balance that will not be collected, or void an invoice issued by mistake (refund its payments first). All are kept on record.">
          <div className="flex flex-wrap gap-2">
            {Number(invoice.amountPaid) > 0 && <RefundDialog invoiceId={invoice.id} paid={money(invoice.amountPaid)} methods={data.rules["billing.methods"]} />}
            {owes && (
              <ReasonDialog
                action={writeOffAction}
                hidden={{ invoiceId: invoice.id }}
                trigger="Write off balance"
                variant="secondary"
                title={`Write off ${money(due)}?`}
                description="The balance is closed without payment and no longer counts as a due. It stays on the invoice as written off, with your reason."
                placeholder="Goodwill, member moved away"
                submitLabel="Write off"
                successMessage="Balance written off"
                destructive
              />
            )}
            {Number(invoice.amountPaid) === 0 && (
              <ReasonDialog action={voidInvoiceAction} hidden={{ invoiceId: invoice.id }} trigger="Void invoice" title={`Void ${invoice.number}?`} description="A void invoice cannot be changed again. Its number is kept, so the sequence has no gaps." submitLabel="Void invoice" successMessage="Invoice voided" variant="danger-outline" destructive />
            )}
          </div>
        </Panel>
      )}
    </PageShell>
  );
}
