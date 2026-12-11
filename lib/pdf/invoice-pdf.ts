import "server-only";

// Club invoice / receipt PDF on the club letterhead, from the same
// InvoiceDocument as the print page and the 80 mm receipt.
import { formatDate, formatDateTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import type { InvoiceDocument } from "@/features/billing/invoice-document";
import { ACCENT, Letter, MARGIN, MUTED, type Letterhead } from "./letter";

export type InvoiceForPdf = {
  doc: InvoiceDocument;
  member: { name: string; code: string; mobile: string | null };
};

export async function renderInvoicePdf({ doc, member }: InvoiceForPdf, club: Letterhead, currency: string, timezone: string): Promise<Uint8Array> {
  const pdf = await Letter.create({ title: `Invoice ${doc.number}`, author: club.name });
  // The standard PDF fonts have no rupee sign.
  const money = (v: string) => formatMoney(v, currency).replace(/₹/g, "Rs. ");
  pdf.letterhead(club);

  pdf.right(doc.number, pdf.y - 14, { size: 12, font: pdf.bold });
  pdf.right(formatDate(doc.issuedAt, timezone), pdf.y - 28, { size: 9, color: MUTED });
  pdf.text(doc.heading, { size: 16, font: pdf.bold, color: ACCENT, gap: 6 });
  pdf.text(member.name, { size: 11, font: pdf.bold });
  pdf.text(`Member ${member.code}${member.mobile ? `   ·   ${member.mobile}` : ""}`, { size: 9, color: MUTED });
  if (doc.sellerGstin) pdf.text(`GSTIN ${doc.sellerGstin}${doc.placeOfSupply ? `   ·   Place of supply ${doc.placeOfSupply}` : ""}`, { size: 9, color: MUTED });
  if (doc.dueOn) pdf.text(`Balance due by ${formatDate(doc.dueOn, "UTC")}`, { size: 9, font: pdf.bold });
  pdf.rule(18);

  const amountEdge = MARGIN + pdf.contentWidth;
  const labelEdge = MARGIN + 400;
  const header = pdf.y - 9;
  pdf.page.drawText("Description", { x: MARGIN, y: header, size: 8.5, font: pdf.bold, color: MUTED });
  pdf.right("Amount", header, { size: 8.5, font: pdf.bold, color: MUTED, rightEdge: amountEdge });
  pdf.y -= 16;
  const top = pdf.y;
  pdf.text(doc.description, { size: 10, width: 360, gap: 3 });
  if (doc.period) pdf.text(doc.period, { size: 9, color: MUTED, width: 360, gap: 3 });
  if (doc.sacCode) pdf.text(`SAC ${doc.sacCode}`, { size: 9, color: MUTED, width: 360, gap: 3 });
  pdf.right(money(doc.subtotal), top - 10, { size: 10, rightEdge: amountEdge });
  pdf.y -= 4;
  pdf.rule(12);

  for (const line of doc.lines) {
    pdf.ensure(16);
    const baseline = pdf.y - 10;
    const label = line.note ? `${line.label} (${line.note})` : line.label;
    pdf.right(label, baseline, { size: 10, font: line.strong ? pdf.bold : pdf.regular, color: line.strong ? undefined : MUTED, rightEdge: labelEdge });
    pdf.right(`${line.minus ? "- " : ""}${money(line.amount)}`, baseline, { size: 10, font: line.strong ? pdf.bold : pdf.regular, rightEdge: amountEdge });
    pdf.y -= 16;
  }
  if (doc.words) pdf.text(doc.words, { size: 9, color: MUTED, gap: 3 });

  if (doc.payments.length) {
    pdf.y -= 10;
    pdf.text("Payments", { size: 10, font: pdf.bold });
    for (const p of doc.payments) {
      const label = `${formatDateTime(p.when, timezone)}   ${p.label}${p.by ? `   ·   ${p.by}` : ""}`;
      pdf.ensure(14);
      const baseline = pdf.y - 9;
      pdf.text(label, { size: 9, color: MUTED, gap: 3 });
      pdf.right(`${p.refund ? "- " : ""}${money(p.amount)}`, baseline, { size: 9, rightEdge: amountEdge });
    }
  }
  if (doc.voidReason) {
    pdf.y -= 8;
    pdf.text(`Voided: ${doc.voidReason}`, { size: 9, font: pdf.bold });
  }

  return pdf.finish(club.footerText, doc.number);
}
