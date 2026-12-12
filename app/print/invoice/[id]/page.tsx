import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, FileDown, FileText, ScrollText } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { recordAudit } from "@/lib/audit";
import { requireClinic } from "@/lib/auth/clinic-session";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { formatMobile } from "@/lib/phone";
import { getRequestMeta } from "@/lib/request";
import { getInvoice } from "@/features/billing/billing.service";
import { invoiceDocument, type InvoiceLine } from "@/features/billing/invoice-document";
import { withClub } from "@/features/club/page-data";
import { AutoPrint, PrintButton } from "./PrintControls";

export const metadata = { title: "Print invoice" };

// The invoice outside the panel shell: an A4 page, or with ?receipt=1 a narrow
// slip for an 80 mm thermal printer. ?auto=1 opens the print dialog at once.
export default async function PrintInvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ auto?: string; receipt?: string }> }) {
  const ctx = await requireClinic({ permission: "billing:read" });
  const { id } = await params;
  const { auto, receipt } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const slip = receipt === "1";
  const meta = await getRequestMeta();

  const data = await withClub(ctx, async (tx, { club }) => {
    const found = await getInvoice(tx, id);
    if (!found) return null;
    await recordAudit(tx, { clinicId: ctx.clinicId, actorUserId: ctx.userId, action: "INVOICE_PRINTED", targetType: "invoice", targetId: id, memberId: found.invoice.memberId, details: { number: found.invoice.number, format: slip ? "receipt" : "print" }, meta });
    return { club, found };
  });
  if (!data) notFound();
  const { club, found } = data;
  const doc = invoiceDocument({ invoice: found.invoice, payments: found.payments, package: found.package, currency: club.currency });
  const tz = club.timezone;
  const money = (v: string) => formatMoney(v, club.currency, { exact: true });
  const address = [club.addressLine, club.city].filter(Boolean).join(", ");
  const contact = [club.phone, club.email].filter(Boolean).join(" · ");
  const lineValue = (l: InvoiceLine) => `${l.minus ? "− " : ""}${money(l.amount)}`;
  const base = `/print/invoice/${id}`;

  const toolbar = (
    <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-white/90 px-6 py-3 backdrop-blur print:hidden">
      <Link href={`/billing/${id}`} className={buttonClass("ghost", "md")}>
        <ArrowLeft className="h-4 w-4" aria-hidden /> Invoice
      </Link>
      <div className="flex flex-wrap gap-2">
        {slip ? (
          <Link href={base} className={buttonClass("secondary", "md")}>
            <FileText className="h-4 w-4" aria-hidden /> A4
          </Link>
        ) : (
          <Link href={`${base}?receipt=1`} className={buttonClass("secondary", "md")}>
            <ScrollText className="h-4 w-4" aria-hidden /> 80 mm receipt
          </Link>
        )}
        <a href={`/api/club/invoices/${id}/pdf`} target="_blank" rel="noopener" className={buttonClass("secondary", "md")}>
          <FileDown className="h-4 w-4" aria-hidden /> PDF
        </a>
        <PrintButton />
      </div>
    </div>
  );

  if (slip) {
    return (
      <div className="min-h-screen bg-zinc-100 text-black print:bg-white">
        <style>{`@page { size: 80mm auto; margin: 3mm; } @media print { html, body { background: #fff !important; } }`}</style>
        {auto === "1" && <AutoPrint />}
        {toolbar}
        <article className="mx-auto my-6 w-[74mm] bg-white p-[3mm] font-mono text-[11px] leading-snug shadow-sm print:m-0 print:shadow-none">
          <header className="text-center">
            <p className="text-sm font-bold">{club.displayName}</p>
            {address && <p>{address}</p>}
            {club.phone && <p>{club.phone}</p>}
            {doc.sellerGstin && <p>GSTIN {doc.sellerGstin}</p>}
            <p className="mt-2 font-bold">{doc.heading}</p>
            <p>{doc.number}</p>
            <p>{formatDateTime(doc.issuedAt, tz)}</p>
          </header>
          <hr className="my-2 border-dashed border-black" />
          <p className="font-bold">{found.memberName}</p>
          <p>
            {found.memberCode} · {formatMobile(found.memberMobile)}
          </p>
          <hr className="my-2 border-dashed border-black" />
          <p>{doc.description}</p>
          {doc.period && <p>{doc.period}</p>}
          {doc.sacCode && <p>SAC {doc.sacCode}</p>}
          <hr className="my-2 border-dashed border-black" />
          {doc.lines.map((l) => (
            <div key={l.label} className={l.strong ? "flex justify-between font-bold" : "flex justify-between"}>
              <span>{l.label}</span>
              <span className="tabular-nums">{lineValue(l)}</span>
            </div>
          ))}
          {doc.words && <p className="mt-1">{doc.words}</p>}
          {doc.dueOn && <p className="mt-1 font-bold">Due by {formatDate(doc.dueOn, "UTC")}</p>}
          {doc.payments.length > 0 && (
            <>
              <hr className="my-2 border-dashed border-black" />
              {doc.payments.map((p, i) => (
                <div key={i}>
                  <div className="flex justify-between">
                    <span>{p.label}</span>
                    <span className="tabular-nums">{`${p.refund ? "− " : ""}${money(p.amount)}`}</span>
                  </div>
                  <p className="text-[10px]">
                    {formatDateTime(p.when, tz)}
                    {p.by ? ` · ${p.by}` : ""}
                  </p>
                </div>
              ))}
            </>
          )}
          {doc.voidReason && <p className="mt-2 font-bold">VOID: {doc.voidReason}</p>}
          <hr className="my-2 border-dashed border-black" />
          <p className="text-center">{club.footerText || "Thank you."}</p>
        </article>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-100 text-zinc-900 print:bg-white">
      <style>{`@page { size: A4; margin: 14mm; } @media print { html, body { background: #fff !important; } }`}</style>
      {auto === "1" && <AutoPrint />}
      {toolbar}

      <article className="relative mx-auto my-6 w-full max-w-[210mm] bg-white p-[14mm] shadow-sm print:m-0 print:max-w-none print:p-0 print:shadow-none">
        {doc.isVoid && <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-8xl font-bold tracking-widest text-red-500/15">VOID</p>}

        <header className="flex flex-wrap items-start justify-between gap-6 border-b border-zinc-200 pb-6">
          <div>
            <p className="text-2xl font-bold tracking-tight">{club.displayName}</p>
            {club.letterheadText && <p className="mt-1 whitespace-pre-line text-sm text-zinc-600">{club.letterheadText}</p>}
            {address && <p className="mt-1 text-sm text-zinc-600">{address}</p>}
            {contact && <p className="text-sm text-zinc-600">{contact}</p>}
            {doc.sellerGstin && <p className="mt-1 text-sm text-zinc-600">GSTIN {doc.sellerGstin}</p>}
          </div>
          <div className="text-right">
            <p className="text-xl font-semibold tracking-wide">{doc.heading}</p>
            <p className="mt-1 font-mono text-sm">{doc.number}</p>
            <p className="text-sm text-zinc-600">{formatDate(doc.issuedAt, tz)}</p>
            {doc.placeOfSupply && <p className="text-sm text-zinc-600">Place of supply: {doc.placeOfSupply}</p>}
          </div>
        </header>

        <section className="grid gap-6 py-6 sm:grid-cols-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Billed to</p>
            <p className="mt-1 font-medium">{found.memberName}</p>
            <p className="font-mono text-sm text-zinc-600">{found.memberCode}</p>
            <p className="text-sm text-zinc-600">{formatMobile(found.memberMobile)}</p>
          </div>
          {doc.dueOn && (
            <div className="sm:text-right">
              <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Balance due by</p>
              <p className="mt-1 font-medium">{formatDate(doc.dueOn, "UTC")}</p>
            </div>
          )}
        </section>

        <table className="w-full text-sm">
          <thead>
            <tr className="border-y border-zinc-200 text-left text-xs uppercase tracking-wider text-zinc-500">
              <th className="py-2 font-semibold">Description</th>
              {doc.sacCode && <th className="py-2 pr-4 font-semibold">SAC</th>}
              <th className="py-2 text-right font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-zinc-100">
              <td className="py-3 pr-4">
                {doc.description}
                {doc.period && <span className="block text-xs text-zinc-500">{doc.period}</span>}
              </td>
              {doc.sacCode && <td className="py-3 pr-4 font-mono">{doc.sacCode}</td>}
              <td className="py-3 text-right">{money(doc.subtotal)}</td>
            </tr>
          </tbody>
        </table>

        <dl className="ml-auto mt-4 w-full max-w-sm space-y-1.5 text-sm">
          {doc.lines.map((l) => (
            <div key={l.label} className={l.strong ? "flex justify-between gap-4 border-t border-zinc-200 pt-1.5 font-semibold" : "flex justify-between gap-4"}>
              <dt className={l.strong ? "" : "text-zinc-600"}>
                {l.label}
                {l.note && <span className="block text-xs text-zinc-500">{l.note}</span>}
              </dt>
              <dd className="tabular-nums">{lineValue(l)}</dd>
            </div>
          ))}
        </dl>
        {doc.words && <p className="mt-3 text-right text-sm text-zinc-600">{doc.words}</p>}

        {doc.payments.length > 0 && (
          <section className="mt-8">
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Payments</p>
            <table className="mt-2 w-full text-sm">
              <tbody>
                {doc.payments.map((p, i) => (
                  <tr key={i} className="border-b border-zinc-100">
                    <td className="py-2 pr-4 text-zinc-600">{formatDateTime(p.when, tz)}</td>
                    <td className="py-2 pr-4">
                      {p.label}
                      {p.by && <span className="block text-xs text-zinc-500">Received by {p.by}</span>}
                    </td>
                    <td className="py-2 text-right tabular-nums">{`${p.refund ? "− " : ""}${money(p.amount)}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {doc.voidReason && <p className="mt-6 text-sm text-red-700">Voided: {doc.voidReason}</p>}
        <footer className="mt-10 border-t border-zinc-200 pt-4 text-center text-xs text-zinc-500">{club.footerText || "Thank you."}</footer>
      </article>
    </div>
  );
}
