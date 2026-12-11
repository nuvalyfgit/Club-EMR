// The printed invoice (A4, 80 mm receipt, PDF) and CSV exports.
import { describe, expect, it } from "vitest";
import { invoiceDocument } from "@/features/billing/invoice-document";
import { csvFileName, toCsv } from "@/lib/csv";

const base = {
  number: "NC-IND-2026-27-0001",
  status: "issued",
  issuedAt: new Date("2026-12-11T06:00:00Z"),
  description: "10-day package",
  subtotal: "2500.00",
  discount: "0.00",
  discountReason: null,
  taxRate: "18.00",
  taxInclusive: true,
  taxAmount: "0.00",
  total: "2500.00",
  amountPaid: "0.00",
  writtenOff: "0.00",
  writeOffReason: null,
  dueOn: "2026-12-18",
  sellerGstin: null,
  sacCode: null,
  voidReason: null,
};
const pay = (over: Partial<{ kind: string; amount: string; note: string | null }> = {}) => ({
  id: "11111111-1111-1111-1111-111111111111",
  kind: "payment",
  amount: "1000.00",
  method: "upi",
  reference: "UPI-1",
  note: null,
  receivedAt: new Date("2026-12-11T06:05:00Z"),
  receivedByName: "Asha K",
  ...over,
});

describe("invoiceDocument", () => {
  it("shows a part-paid invoice with the balance, due date and words", () => {
    const doc = invoiceDocument({ invoice: { ...base, amountPaid: "1000.00" }, payments: [pay()], package: { startsOn: "2026-12-11", endsOn: "2027-01-09", requestedStart: null }, currency: "INR" });
    expect(doc.heading).toBe("INVOICE");
    expect(doc.balance).toBe("1500.00");
    expect(doc.dueOn).toBe("2026-12-18");
    expect(doc.words).toBe("Rupees Two Thousand Five Hundred Only");
    expect(doc.period).toMatch(/^Valid 11 Dec 2026 to 9 Jan 2027$/);
    expect(doc.lines.map((l) => l.label)).toEqual(["Price", "Total", "Paid", "Balance due"]);
    expect(doc.payments[0]).toMatchObject({ label: "Paid by UPI (UPI-1)", by: "Asha K", refund: false });
  });

  it("splits GST into CGST and SGST with the seller's details", () => {
    const doc = invoiceDocument({
      invoice: { ...base, taxAmount: "381.36", sellerGstin: "29ABCDE1234F1Z5", sacCode: "999723", amountPaid: "2500.00" },
      payments: [],
      package: null,
      currency: "INR",
    });
    expect(doc.heading).toBe("TAX INVOICE");
    expect(doc.placeOfSupply).toBe("29 - Karnataka");
    expect(doc.sacCode).toBe("999723");
    const cgst = doc.lines.find((l) => l.label.startsWith("CGST 9%"));
    const sgst = doc.lines.find((l) => l.label.startsWith("SGST 9%"));
    expect(Number(cgst!.amount) + Number(sgst!.amount)).toBeCloseTo(381.36, 2);
    expect(doc.dueOn).toBeNull();
  });

  it("shows tax as one line when no GSTIN was on the invoice", () => {
    const doc = invoiceDocument({ invoice: { ...base, taxAmount: "381.36" }, payments: [], package: null, currency: "INR" });
    expect(doc.lines.some((l) => l.label === "Tax 18% (included)")).toBe(true);
    expect(doc.sellerGstin).toBeNull();
  });

  it("shows a written-off balance and calls a closed invoice a receipt", () => {
    const doc = invoiceDocument({ invoice: { ...base, amountPaid: "2000.00", writtenOff: "500.00", writeOffReason: "Goodwill" }, payments: [], package: null, currency: "INR" });
    expect(doc.heading).toBe("RECEIPT");
    expect(doc.lines.find((l) => l.label === "Written off")).toMatchObject({ amount: "500.00", note: "Goodwill" });
    expect(doc.balance).toBe("0.00");
  });

  it("labels a reversed payment and hides words on a void invoice", () => {
    const reversed = pay({ kind: "refund", note: "Reversed: wrong method (payment 22222222-2222-2222-2222-222222222222)" });
    const doc = invoiceDocument({ invoice: { ...base, status: "void", voidReason: "Issued twice" }, payments: [reversed], package: null, currency: "INR" });
    expect(doc.heading).toBe("VOID INVOICE");
    expect(doc.words).toBeNull();
    expect(doc.voidReason).toBe("Issued twice");
    expect(doc.payments[0]).toMatchObject({ label: "Reversed by UPI (UPI-1)", refund: true });
  });

  it("does not write rupees in words for another currency", () => {
    expect(invoiceDocument({ invoice: base, payments: [], package: null, currency: "USD" }).words).toBeNull();
  });
});

describe("toCsv", () => {
  const cols = [
    { header: "Name", value: (r: { name: string; n: number | null }) => r.name },
    { header: "Amount", value: (r: { name: string; n: number | null }) => r.n },
  ];

  it("starts with a BOM, uses CRLF and quotes cells that need it", () => {
    const csv = toCsv(cols, [{ name: 'Ravi "R", K', n: 5 }]);
    expect(csv.startsWith("﻿Name,Amount\r\n")).toBe(true);
    expect(csv).toContain('"Ravi ""R"", K",5\r\n');
  });

  it("neutralises formulas but keeps negative numbers", () => {
    const csv = toCsv(cols, [
      { name: "=HYPERLINK(\"x\")", n: -250 },
      { name: "@SUM(A1)", n: null },
    ]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")",-250`);
    expect(csv).toContain("'@SUM(A1),\r\n");
  });

  it("makes a safe file name", () => {
    expect(csvFileName("Nuva Club, Indiranagar", "visits", "2026-12-01")).toBe("Nuva_Club_Indiranagar-visits-2026-12-01.csv");
  });
});

describe("receiptEmail", () => {
  it("attaches the PDF and states what is still owed, escaping names", async () => {
    const { receiptEmail } = await import("@/features/billing/receipt-email");
    const doc = invoiceDocument({ invoice: { ...base, amountPaid: "1000.00" }, payments: [pay()], package: null, currency: "INR" });
    const mail = receiptEmail({ to: "m@example.com", firstName: "<Ravi>", clubName: "Nuva & Co", doc, currency: "INR", pdf: new Uint8Array([1, 2]) });
    expect(mail.subject).toBe("Invoice NC-IND-2026-27-0001 from Nuva & Co");
    expect(mail.attachments?.[0]).toMatchObject({ filename: "NC-IND-2026-27-0001.pdf", contentType: "application/pdf" });
    expect(mail.text).toContain("Balance:");
    expect(mail.html).toContain("&lt;Ravi&gt;");
    expect(mail.html).not.toContain("<Ravi>");
  }, 30_000);
});
