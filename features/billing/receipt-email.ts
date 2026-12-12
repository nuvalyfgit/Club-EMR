import "server-only";

// Emailed receipts (billing.emailReceipts): after a payment, a member with an
// email address gets the invoice as a PDF. Sent after the response, so a slow
// or broken mail server never delays or fails the payment itself.
import { after } from "next/server";
import { emailEnabled } from "@/lib/email/config";
import { sendEmail, type Email } from "@/lib/email/mailer";
import { formatMoney } from "@/lib/money";
import { formatMobile } from "@/lib/phone";
import { renderInvoicePdf } from "@/lib/pdf/invoice-pdf";
import type { RuleValues } from "@/lib/club-rules/registry";
import type { Tx } from "@/lib/db";
import { getInvoice } from "./billing.service";
import { invoiceDocument, type InvoiceDocument } from "./invoice-document";

const escapeHtml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[c]!);

type Club = {
  displayName: string;
  addressLine: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  letterheadText: string | null;
  footerText: string | null;
  currency: string;
  timezone: string;
};

export function receiptEmail(input: { to: string; firstName: string; clubName: string; doc: InvoiceDocument; currency: string; pdf: Uint8Array }): Email {
  const { doc } = input;
  const money = (v: string) => formatMoney(v, input.currency, { exact: true });
  const paid = doc.lines.find((l) => l.label === "Paid")?.amount ?? "0";
  const owes = Number(doc.balance) > 0;
  const summary = owes ? `Paid so far: ${money(paid)}. Balance: ${money(doc.balance)}.` : `Paid in full: ${money(paid)}.`;
  const text = [
    `Hello ${input.firstName},`,
    "",
    `Thank you for your payment at ${input.clubName}. Your ${doc.heading.toLowerCase()} ${doc.number} is attached.`,
    `${doc.description}${doc.period ? ` (${doc.period})` : ""}`,
    summary,
    "",
    `If something is not right, please tell ${input.clubName}.`,
  ].join("\n");
  const club = escapeHtml(input.clubName);
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:480px;background:#ffffff;border-radius:16px;border:1px solid #e4e4e7" cellpadding="0" cellspacing="0">
<tr><td style="padding:28px 28px 8px;font-size:13px;font-weight:bold;letter-spacing:1px;color:#047857">${escapeHtml(input.clubName.toUpperCase())}</td></tr>
<tr><td style="padding:0 28px;font-size:20px;font-weight:bold">Thank you for your payment</td></tr>
<tr><td style="padding:12px 28px 0;font-size:15px;line-height:1.5">Hello ${escapeHtml(input.firstName)}, your ${escapeHtml(doc.heading.toLowerCase())} <b>${escapeHtml(doc.number)}</b> is attached as a PDF.</td></tr>
<tr><td style="padding:12px 28px 0;font-size:15px;line-height:1.5">${escapeHtml(doc.description)}${doc.period ? `<br><span style="color:#52525b">${escapeHtml(doc.period)}</span>` : ""}</td></tr>
<tr><td style="padding:12px 28px 28px;font-size:15px;line-height:1.5"><b>${escapeHtml(summary)}</b><br><span style="font-size:13px;color:#52525b">If something is not right, please tell ${club}.</span></td></tr>
</table></td></tr></table></body></html>`;
  return {
    to: input.to,
    subject: `${doc.heading === "RECEIPT" ? "Receipt" : "Invoice"} ${doc.number} from ${input.clubName}`,
    text,
    html,
    attachments: [{ filename: `${doc.number.replace(/[^A-Za-z0-9-]/g, "_")}.pdf`, content: input.pdf, contentType: "application/pdf" }],
  };
}

/**
 * Queues a receipt for each invoice just paid. Reads what it needs inside the
 * payment's transaction; renders and sends once the response has gone.
 */
export async function queueReceiptEmails(tx: Tx, input: { invoiceIds: string[]; club: Club; rules: RuleValues }) {
  if (!input.rules["billing.emailReceipts"] || !emailEnabled() || input.invoiceIds.length === 0) return;
  const found: NonNullable<Awaited<ReturnType<typeof getInvoice>>>[] = [];
  for (const id of new Set(input.invoiceIds)) {
    const f = await getInvoice(tx, id);
    if (f?.memberEmail && f.invoice.status !== "void") found.push(f);
  }
  if (found.length === 0) return;
  const { club } = input;
  const letterhead = { name: club.displayName, addressLine: club.addressLine, city: club.city, phone: club.phone, email: club.email, letterheadText: club.letterheadText, footerText: club.footerText };
  const send = async () => {
    for (const f of found) {
      try {
        const doc = invoiceDocument({ invoice: f.invoice, payments: f.payments, package: f.package, currency: club.currency });
        const pdf = await renderInvoicePdf({ doc, member: { name: f.memberName, code: f.memberCode, mobile: formatMobile(f.memberMobile) } }, letterhead, club.currency, club.timezone);
        await sendEmail({ ...receiptEmail({ to: f.memberEmail!, firstName: f.memberName.split(" ")[0], clubName: club.displayName, doc, currency: club.currency, pdf }), fromName: club.displayName, replyTo: club.email ?? undefined });
      } catch (error) {
        // The payment stands; the receipt can be printed or sent again from the invoice.
        console.error(`[receipt] ${f.invoice.number}:`, error instanceof Error ? error.message : error);
      }
    }
  };
  try {
    after(send);
  } catch {
    // Outside a request (scripts, tests): nothing to defer to, so no email.
  }
}
