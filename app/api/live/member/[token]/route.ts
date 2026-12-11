// Live updates for a member's own page: only events about the member (or
// the registration request) this phone is recognised as. Events carry just a
// kind; the page re-fetches through its own checks.
import { clubByQr, identify } from "@/features/member/member-session";
import { withClinic } from "@/lib/db";
import { liveResponse } from "@/lib/live";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const club = await clubByQr(token);
  if (!club || !club.open) return new Response("Not found", { status: 404 });
  const who = await withClinic({ clinicId: club.clinicId }, (tx) => identify(tx, club.clinicId));
  if (who.kind === "none") return new Response("Unauthorized", { status: 401 });
  // A family phone that has not chosen yet hears about each member it remembers.
  const memberIds = new Set(who.kind === "member" ? [who.member.id] : who.kind === "choose" ? who.options.map((m) => m.id) : who.request.memberId ? [who.request.memberId] : []);
  const requestId = who.kind === "request" ? who.request.id : null;
  return liveResponse([club.clinicId], (e) => (e.m !== undefined && memberIds.has(e.m)) || (requestId !== null && e.r === requestId), request.signal);
}
