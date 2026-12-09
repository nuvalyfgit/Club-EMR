import Link from "next/link";
import { notFound } from "next/navigation";
import { FileDown, Receipt } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { DetailList, PageHeader, PageShell, Panel } from "@/components/app/page";
import { ReasonDialog } from "@/components/app/reason-dialog";
import { StatusBadge } from "@/components/app/status-badge";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { formatMobile } from "@/lib/phone";
import { getInvoice } from "@/features/billing/billing.service";
import { balanceDue, METHOD_LABELS, paymentStatus, PAYMENT_STATUS_LABELS } from "@/features/billing/billing-rules";
import { withClub } from "@/features/club/page-data";
import { voidInvoiceAction } from "@/features/club/billing.actions";
import { RecordPaymentDialog, RefundDialog } from "../BillingForms";

export const metadata = { title: "Invoice" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireClinic({ permission: "billing:read" });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await withClub(ctx, async (tx, { club, rules }) => ({ club, rules, found: await getInvoice(tx, id) }));
  if (!data.found) notFound();
  const { invoice, payments } = data.found;
  const tz = data.club.timezone;
  const money = (v: string) => formatMoney(v, data.club.currency);
  const status = paymentStatus(invoice);
  const due = balanceDue(invoice);
  const isVoid = invoice.status === "void";

  return (
    <PageShell width="narrow">
      <PageHeader
        icon={Receipt}
        eyebrow={<span className="font-mono">{invoice.number}</span>}
        title={data.found.memberName}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={status === "paid" ? "success" : isVoid ? "neutral" : "warning"}>{PAYMENT_STATUS_LABELS[status]}</StatusBadge>
            <span className="text-sm">Issued {formatDate(invoice.issuedAt, tz)}</span>
          </span>
        }
        actions={
          <>
            {!isVoid && Number(due) > 0 && can(ctx, "billing:manage") && (
              <RecordPaymentDialog invoiceId={invoice.id} due={money(due)} methods={data.rules["billing.methods"]} referenceRequired={data.rules["billing.referenceRequired"]} />
            )}
            <a href={`/api/club/invoices/${invoice.id}/pdf`} target="_blank" rel="noopener" className={buttonClass("secondary", "md")}>
              <FileDown className="h-4 w-4" /> {status === "paid" ? "Receipt PDF" : "Invoice PDF"}
            </a>
          </>
        }
      />

      <Panel title="Invoice">
        <DetailList
          items={[
            { label: "Member", value: <Link href={`/members/${invoice.memberId}`} className="hover:underline">{data.found.memberName} · <span className="font-mono">{data.found.memberCode}</span></Link> },
            { label: "Mobile", value: formatMobile(data.found.memberMobile) },
            { label: "For", value: invoice.description },
            { label: "Price", value: money(invoice.subtotal) },
            ...(Number(invoice.discount) > 0 ? [{ label: "Discount", value: `${money(invoice.discount)}${invoice.discountReason ? ` (${invoice.discountReason})` : ""}` }] : []),
            ...(Number(invoice.taxAmount) > 0 ? [{ label: `Tax ${Number(invoice.taxRate)}%`, value: `${money(invoice.taxAmount)}${invoice.taxInclusive ? " (included)" : ""}` }] : []),
            { label: "Total", value: <span className="font-semibold">{money(invoice.total)}</span> },
            { label: "Paid", value: money(invoice.amountPaid) },
            { label: "Balance due", value: <span className="font-semibold">{isVoid ? "—" : money(due)}</span> },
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
            { key: "how", header: "Method", cell: (p) => `${p.kind === "refund" ? "Refund · " : ""}${METHOD_LABELS[p.method] ?? p.method}${p.reference ? ` · ${p.reference}` : ""}` },
            { key: "amt", header: "Amount", align: "right", cell: (p) => (p.kind === "refund" ? <span className="text-red-600">- {money(p.amount)}</span> : money(p.amount)) },
          ]}
        />
      </Panel>

      {!isVoid && can(ctx, "billing:void") && (
        <Panel title="Corrections" description="Refund money paid in error, or void an invoice issued by mistake (refund its payments first). Both are kept on record.">
          <div className="flex flex-wrap gap-2">
            {Number(invoice.amountPaid) > 0 && <RefundDialog invoiceId={invoice.id} paid={money(invoice.amountPaid)} methods={data.rules["billing.methods"]} />}
            {Number(invoice.amountPaid) === 0 && (
              <ReasonDialog action={voidInvoiceAction} hidden={{ invoiceId: invoice.id }} trigger="Void invoice" title={`Void ${invoice.number}?`} description="A void invoice cannot be changed again. Its number is kept, so the sequence has no gaps." submitLabel="Void invoice" successMessage="Invoice voided" variant="danger-outline" destructive />
            )}
          </div>
        </Panel>
      )}
    </PageShell>
  );
}
