// What an invoice says on paper, built once for the print page, the 80 mm
// receipt and the PDF, so the three never disagree. Amounts stay as decimal
// strings; each renderer formats them for its medium.
import { formatDate } from "@/lib/format";
import { amountInWords, balanceDue, gstSplit, METHOD_LABELS, placeOfSupply } from "./billing-rules";

type InvoiceRow = {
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
  writtenOff: string;
  writeOffReason: string | null;
  dueOn: string | null;
  sellerGstin: string | null;
  sacCode: string | null;
  voidReason: string | null;
};

type PaymentRow = { id: string; kind: string; amount: string; method: string; reference: string | null; note: string | null; receivedAt: Date; receivedByName: string | null };

type PackageRow = { startsOn: string | null; endsOn: string | null; requestedStart: string | null } | null;

export type InvoiceLine = { label: string; amount: string; minus?: boolean; strong?: boolean; note?: string };

export type InvoiceDocument = {
  heading: "INVOICE" | "TAX INVOICE" | "RECEIPT" | "VOID INVOICE";
  isVoid: boolean;
  number: string;
  issuedAt: Date;
  description: string;
  /** "Valid 1 Dec 2026 to 30 Dec 2026", when the invoice is for a package. */
  period: string | null;
  sellerGstin: string | null;
  sacCode: string | null;
  placeOfSupply: string | null;
  subtotal: string;
  lines: InvoiceLine[];
  /** The total in words (rupee invoices only). */
  words: string | null;
  balance: string;
  dueOn: string | null;
  payments: { when: Date; label: string; amount: string; refund: boolean; by: string | null }[];
  voidReason: string | null;
};

const REVERSED_MARK = /\s*\(payment [0-9a-f-]{36}\)/i;

export function invoiceDocument(input: { invoice: InvoiceRow; payments: PaymentRow[]; package: PackageRow; currency: string }): InvoiceDocument {
  const inv = input.invoice;
  const isVoid = inv.status === "void";
  const balance = isVoid ? "0.00" : balanceDue(inv);
  const taxed = Number(inv.taxAmount) > 0;
  const gst = taxed && Boolean(inv.sellerGstin);
  const included = inv.taxInclusive ? " (included)" : "";
  const half = Number(inv.taxRate) / 2;

  const lines: InvoiceLine[] = [{ label: "Price", amount: inv.subtotal }];
  if (Number(inv.discount) > 0) lines.push({ label: "Discount", amount: inv.discount, minus: true, note: inv.discountReason ?? undefined });
  if (gst) {
    const split = gstSplit(inv.taxAmount);
    lines.push({ label: `CGST ${half}%${included}`, amount: split.cgst }, { label: `SGST ${half}%${included}`, amount: split.sgst });
  } else if (taxed) {
    lines.push({ label: `Tax ${Number(inv.taxRate)}%${included}`, amount: inv.taxAmount });
  }
  lines.push({ label: "Total", amount: inv.total, strong: true });
  lines.push({ label: "Paid", amount: inv.amountPaid });
  if (Number(inv.writtenOff) > 0) lines.push({ label: "Written off", amount: inv.writtenOff, note: inv.writeOffReason ?? undefined });
  lines.push({ label: "Balance due", amount: balance, strong: true });

  const pkg = input.package;
  const period = pkg
    ? pkg.startsOn
      ? `Valid ${formatDate(pkg.startsOn, "UTC")}${pkg.endsOn ? ` to ${formatDate(pkg.endsOn, "UTC")}` : ""}`
      : pkg.requestedStart
        ? `Starts ${formatDate(pkg.requestedStart, "UTC")} once paid`
        : "Starts once paid"
    : null;

  return {
    heading: isVoid ? "VOID INVOICE" : gst ? "TAX INVOICE" : Number(balance) <= 0 && Number(inv.total) > 0 ? "RECEIPT" : "INVOICE",
    isVoid,
    number: inv.number,
    issuedAt: inv.issuedAt,
    description: inv.description,
    period,
    sellerGstin: gst ? inv.sellerGstin : null,
    sacCode: gst ? inv.sacCode : null,
    placeOfSupply: gst ? placeOfSupply(inv.sellerGstin) : null,
    subtotal: inv.subtotal,
    lines,
    words: !isVoid && input.currency === "INR" && Number(inv.total) > 0 ? amountInWords(inv.total) : null,
    balance,
    dueOn: !isVoid && Number(balance) > 0 ? inv.dueOn : null,
    payments: input.payments.map((p) => {
      const reversed = p.kind === "refund" && REVERSED_MARK.test(p.note ?? "");
      const kind = p.kind === "refund" ? (reversed ? "Reversed" : "Refund") : "Paid";
      return {
        when: p.receivedAt,
        label: `${kind} by ${METHOD_LABELS[p.method] ?? p.method}${p.reference ? ` (${p.reference})` : ""}`,
        amount: p.amount,
        refund: p.kind === "refund",
        by: p.receivedByName,
      };
    }),
    voidReason: isVoid ? inv.voidReason : null,
  };
}
