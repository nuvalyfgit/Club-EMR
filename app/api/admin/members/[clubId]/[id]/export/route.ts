// SC-1: a copy of everything the club holds about one member (India DPDP Act
// right of access), as JSON. Owner only; nutrition data only for an owner
// who may see it. Written to the club's audit trail and the head-office trail.
import { getAdminSession } from "@/lib/auth/admin-session";
import { recordAudit, recordOrgAudit } from "@/lib/audit";
import { requestMetaFrom } from "@/lib/request";
import { exportMemberData } from "@/features/members/privacy.service";
import { inClub, inOrg } from "@/features/admin/page-data";
import { AppError } from "@/lib/errors";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request, { params }: { params: Promise<{ clubId: string; id: string }> }) {
  const state = await getAdminSession();
  if (state.status !== "ok") return new Response("Unauthorized", { status: 401 });
  const ctx = state.ctx;
  if (!ctx.isOwner || ctx.mustChangePassword) return new Response("Forbidden", { status: 403 });
  const { clubId, id } = await params;
  const club = ctx.clubs.find((c) => c.id === clubId);
  if (!club || !UUID.test(id)) return new Response("Not found", { status: 404 });
  const meta = requestMetaFrom(request);

  let data: Awaited<ReturnType<typeof exportMemberData>>;
  try {
    data = await inClub(ctx, club, async (tx) => {
      const out = await exportMemberData(tx, id, { includeNutrition: ctx.canViewNutrition });
      await recordAudit(tx, { clinicId: club.id, actorType: "admin", actorUserId: ctx.id, action: "MEMBER_DATA_EXPORTED", targetType: "member", targetId: id, memberId: id, severity: "warning", details: { nutrition: ctx.canViewNutrition }, meta });
      return out;
    });
  } catch (e) {
    if (e instanceof AppError) return new Response("Not found", { status: 404 });
    throw e;
  }
  await inOrg(ctx, (tx) => recordOrgAudit(tx, { organizationId: ctx.organizationId, adminId: ctx.id, action: "MEMBER_DATA_EXPORTED", targetType: "member", targetId: id, clinicId: club.id, meta }));

  const code = String((data as { member?: { memberCode?: string } }).member?.memberCode ?? "member").replace(/[^A-Za-z0-9_-]+/g, "_");
  return new Response(JSON.stringify({ club: club.name, ...data }, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${code}-data.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}
