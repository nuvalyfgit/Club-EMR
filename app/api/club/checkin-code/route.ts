// The current check-in code for the reception display. Staff with the
// check-in display permission only; the club's secret never leaves the server.
import { can, getClinicSession } from "@/lib/auth/clinic-session";
import { checkinCode, secondsLeft } from "@/lib/checkin-code";
import { getCheckinSecret } from "@/features/clubs/club.service";
import { withClub } from "@/features/club/page-data";

export const dynamic = "force-dynamic";

export async function GET() {
  const state = await getClinicSession();
  if (state.status !== "ok") return Response.json({ error: "signed_out" }, { status: 401 });
  if (!can(state.ctx, "checkin:display")) return Response.json({ error: "forbidden" }, { status: 403 });
  const { secret, window, required } = await withClub(state.ctx, async (tx, { rules }) => ({
    secret: await getCheckinSecret(tx, state.ctx.clinicId),
    window: rules["checkin.codeSeconds"],
    required: rules["checkin.requireCode"],
  }));
  const now = Date.now();
  return Response.json({ code: checkinCode(secret, window, now), secondsLeft: secondsLeft(window, now), window, required }, { headers: { "Cache-Control": "no-store" } });
}
