// PDF of the member's own report, from the club QR page: same checks as the page.
import { recordAudit } from "@/lib/audit";
import { requestMetaFrom } from "@/lib/request";
import { nutritionReportPdf } from "@/features/nutrition/report-pdf";
import { ownAssessment } from "@/features/member/member-page";
import { clubByQr, withMemberPage } from "@/features/member/member-session";
import { isUuid } from "@/features/member/member-status";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await params;
  const back = () => new Response(null, { status: 303, headers: { Location: `/m/${encodeURIComponent(token)}` } });
  const club = await clubByQr(token);
  if (!club || !club.open || !isUuid(id)) return back();
  const pdf = await withMemberPage(club, async (tx, scope, who) => {
    if (who.kind !== "member" || !(await ownAssessment(tx, who.member.id, id))) return null;
    const result = await nutritionReportPdf(tx, scope, id);
    if (result) await recordAudit(tx, { clinicId: club.clinicId, actorType: "member", action: "REPORT_PDF_OPENED", targetType: "assessment", targetId: id, memberId: who.member.id, meta: requestMetaFrom(request) });
    return result;
  });
  if (!pdf) return back();
  return new Response(Buffer.from(pdf.bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${pdf.filename}"`, "Cache-Control": "private, no-store" },
  });
}
