// SC-1: a copy of everything the club holds about one member (India DPDP Act
// right of access), as JSON, for staff allowed to handle privacy requests.
// Nutrition data only for staff who may see it. Written to the audit trail.
import { can, getClinicSession } from "@/lib/auth/clinic-session";
import { recordAudit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { requestMetaFrom } from "@/lib/request";
import { exportMemberData } from "@/features/members/privacy.service";
import { withClub } from "@/features/club/page-data";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const state = await getClinicSession();
  if (state.status !== "ok") return new Response("Unauthorized", { status: 401 });
  const ctx = state.ctx;
  if (!can(ctx, "members:privacy")) return new Response("Forbidden", { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return new Response("Not found", { status: 404 });
  const includeNutrition = can(ctx, "nutrition:read");

  let result: { club: string; data: Awaited<ReturnType<typeof exportMemberData>> };
  try {
    result = await withClub(ctx, async (tx, { club }) => {
      const data = await exportMemberData(tx, id, { includeNutrition });
      await recordAudit(tx, { clinicId: ctx.clinicId, actorUserId: ctx.userId, action: "MEMBER_DATA_EXPORTED", targetType: "member", targetId: id, memberId: id, severity: "warning", details: { nutrition: includeNutrition }, meta: requestMetaFrom(request) });
      return { club: club.displayName, data };
    });
  } catch (e) {
    if (e instanceof AppError) return new Response("Not found", { status: 404 });
    throw e;
  }

  const code = String((result.data as { member?: { memberCode?: string } }).member?.memberCode ?? "member").replace(/[^A-Za-z0-9_-]+/g, "_");
  return new Response(JSON.stringify({ club: result.club, ...result.data }, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${code}-data.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}
