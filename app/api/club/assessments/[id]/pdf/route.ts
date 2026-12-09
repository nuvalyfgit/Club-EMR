// Nutrition report PDF for club staff with nutrition access.
import { can, getClinicSession } from "@/lib/auth/clinic-session";
import { recordAudit } from "@/lib/audit";
import { requestMetaFrom } from "@/lib/request";
import { nutritionReportPdf } from "@/features/nutrition/report-pdf";
import { withClub } from "@/features/club/page-data";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const state = await getClinicSession();
  if (state.status !== "ok") return new Response("Unauthorized", { status: 401 });
  const ctx = state.ctx;
  if (!ctx.modules.has("nutrition") || !can(ctx, "nutrition:read")) return new Response("Forbidden", { status: 403 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });

  const pdf = await withClub(ctx, async (tx, scope) => {
    const result = await nutritionReportPdf(tx, scope, id);
    if (result) await recordAudit(tx, { clinicId: ctx.clinicId, actorUserId: ctx.userId, action: "REPORT_PDF_OPENED", targetType: "assessment", targetId: id, memberId: result.memberId, meta: requestMetaFrom(request) });
    return result;
  });
  if (!pdf) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(pdf.bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${pdf.filename}"`, "Cache-Control": "private, no-store" },
  });
}
