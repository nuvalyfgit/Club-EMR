import "server-only";

// Club invoice / receipt PDF on the club letterhead. One line per invoice
// (a package, a single visit or another charge), tax shown when charged.
import { formatDate, formatDateTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { METHOD_LABELS } from "@/features/billing/billing-rules";
import { ACCENT, Letter, MARGIN, MUTED, type Letterhead } from "./letter";

export type InvoiceForPdf = {
  number: string;
  status: string;
  issuedAt: Date;
  description: string;
  subtotal: string;
  discount: string;
  discountReason: string | null;
  taxRate: string;
  taxInclusive: boolean;
  taxAmount: string;
  total: string;
  amountPaid: string;
  balance: string;
  gstin: string | null;
  member: { name: string; code: string; mobile: string | null };
  payments: { kind: string; amount: string; method: string; reference: string | null; receivedAt: Date }[];
};

export async function renderInvoicePdf(invoice: InvoiceForPdf, club: Letterhead, currency: string, timezone: string): Promise<Uint8Array> {
  const pdf = await Letter.create({ title: `Invoice ${invoice.number}`, author: club.name });
  const money = (v: string) => formatMoney(v, currency).replace(/₹/g, "Rs. ");
  pdf.letterhead(club);

  const heading = invoice.status === "void" ? "VOID INVOICE" : Number(invoice.balance) <= 0 && Number(invoice.total) > 0 ? "RECEIPT" : "INVOICE";
  pdf.right(invoice.number, pdf.y - 14, { size: 12, font: pdf.bold });
  pdf.right(formatDate(invoice.issuedAt, timezone), pdf.y - 28, { size: 9, color: MUTED });
  pdf.text(heading, { size: 16, font: pdf.bold, color: ACCENT, gap: 6 });
  pdf.text(invoice.member.name, { size: 11, font: pdf.bold });
  pdf.text(`Member ${invoice.member.code}${invoice.member.mobile ? `   ·   ${invoice.member.mobile}` : ""}`, { size: 9, color: MUTED });
  if (invoice.gstin) pdf.text(`GSTIN ${invoice.gstin}`, { size: 9, color: MUTED });
  pdf.rule(18);

  const amountEdge = MARGIN + pdf.contentWidth;
  const labelEdge = MARGIN + 400;
  const header = pdf.y - 9;
  pdf.page.drawText("Description", { x: MARGIN, y: header, size: 8.5, font: pdf.bold, color: MUTED });
  pdf.right("Amount", header, { size: 8.5, font: pdf.bold, color: MUTED, rightEdge: amountEdge });
  pdf.y -= 16;
  const top = pdf.y;
  pdf.text(invoice.description, { size: 10, width: 360, gap: 3 });
  pdf.right(money(invoice.subtotal), top - 10, { size: 10, rightEdge: amountEdge });
  pdf.y -= 4;
  pdf.rule(12);

  const row = (label: string, value: string, bold = false) => {
    pdf.ensure(16);
    const baseline = pdf.y - 10;
    pdf.right(label, baseline, { size: 10, font: bold ? pdf.bold : pdf.regular, color: bold ? undefined : MUTED, rightEdge: labelEdge });
    pdf.right(value, baseline, { size: 10, font: bold ? pdf.bold : pdf.regular, rightEdge: amountEdge });
    pdf.y -= 16;
  };
  row("Subtotal", money(invoice.subtotal));
  if (Number(invoice.discount) > 0) row(`Discount${invoice.discountReason ? ` (${invoice.discountReason})` : ""}`, `- ${money(invoice.discount)}`);
  if (Number(invoice.taxAmount) > 0) row(`Tax ${Number(invoice.taxRate)}%${invoice.taxInclusive ? " (included)" : ""}`, money(invoice.taxAmount));
  row("Total", money(invoice.total), true);
  row("Paid", money(invoice.amountPaid));
  row("Balance due", money(invoice.balance), true);

  if (invoice.payments.length) {
    pdf.y -= 10;
    pdf.text("Payments", { size: 10, font: pdf.bold });
    for (const p of invoice.payments) {
      const label = `${formatDateTime(p.receivedAt, timezone)}   ${p.kind === "refund" ? "Refund" : "Paid"} by ${METHOD_LABELS[p.method] ?? p.method}${p.reference ? ` (${p.reference})` : ""}`;
      pdf.ensure(14);
      const baseline = pdf.y - 9;
      pdf.text(label, { size: 9, color: MUTED, gap: 3 });
      pdf.right(`${p.kind === "refund" ? "- " : ""}${money(p.amount)}`, baseline, { size: 9, rightEdge: amountEdge });
    }
  }

  return pdf.finish(club.footerText, invoice.number);
}
