// Invoice / receipt PDF for club staff with billing access.
import { can, getClinicSession } from "@/lib/auth/clinic-session";
import { recordAudit } from "@/lib/audit";
import { requestMetaFrom } from "@/lib/request";
import { formatMobile } from "@/lib/phone";
import { renderInvoicePdf } from "@/lib/pdf/invoice-pdf";
import { getInvoice } from "@/features/billing/billing.service";
import { invoiceDocument } from "@/features/billing/invoice-document";
import { withClub } from "@/features/club/page-data";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const state = await getClinicSession();
  if (state.status !== "ok") return new Response("Unauthorized", { status: 401 });
  const ctx = state.ctx;
  if (!can(ctx, "billing:read")) return new Response("Forbidden", { status: 403 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });

  const result = await withClub(ctx, async (tx, { club }) => {
    const found = await getInvoice(tx, id);
    if (!found) return null;
    await recordAudit(tx, { clinicId: ctx.clinicId, actorUserId: ctx.userId, action: "INVOICE_PRINTED", targetType: "invoice", targetId: id, memberId: found.invoice.memberId, details: { number: found.invoice.number }, meta: requestMetaFrom(request) });
    return { club, found };
  });
  if (!result) return new Response("Not found", { status: 404 });
  const { club, found } = result;
  const inv = found.invoice;

  const bytes = await renderInvoicePdf(
    {
      doc: invoiceDocument({ invoice: inv, payments: found.payments, package: found.package, currency: club.currency }),
      member: { name: found.memberName, code: found.memberCode, mobile: formatMobile(found.memberMobile) },
    },
    { name: club.displayName, addressLine: club.addressLine, city: club.city, phone: club.phone, email: club.email, letterheadText: club.letterheadText, footerText: club.footerText },
    club.currency,
    club.timezone,
  );
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${inv.number.replace(/[^A-Za-z0-9-]/g, "_")}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
