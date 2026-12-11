// PDF of a shared report, under the same checks as the page.
import { recordAudit } from "@/lib/audit";
import { requestMetaFrom } from "@/lib/request";
import { nutritionReportPdf } from "@/features/nutrition/report-pdf";
import { withShare } from "@/features/member/report-share";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const pdf = await withShare(token, async (tx, open) => {
    if (open.state !== "ok") return null;
    const result = await nutritionReportPdf(tx, open.scope, open.share.assessmentId);
    if (result) await recordAudit(tx, { clinicId: open.share.clinicId, actorType: "member", action: "REPORT_PDF_OPENED", targetType: "assessment", targetId: open.share.assessmentId, memberId: open.member.id, meta: requestMetaFrom(request) });
    return result;
  });
  // Expired, withdrawn or not yet verified: the page explains which, in the member's language.
  if (!pdf) return new Response(null, { status: 303, headers: { Location: `/r/${encodeURIComponent(token)}` } });
  return new Response(Buffer.from(pdf.bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${pdf.filename}"`, "Cache-Control": "private, no-store" },
  });
}
