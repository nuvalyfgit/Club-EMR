// Live updates for the club panel (Server-Sent Events). Signed-in staff
// only; events carry just a kind, never member data: the page re-fetches
// through its own permission checks.
import { getClinicSession } from "@/lib/auth/clinic-session";
import { liveResponse } from "@/lib/live";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const state = await getClinicSession();
  if (state.status !== "ok") return new Response("Unauthorized", { status: 401 });
  return liveResponse([state.ctx.clinicId], () => true, request.signal);
}
