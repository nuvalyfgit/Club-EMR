// The current check-in code for a reception display link (UI-15). The link's
// key is checked on every call; a retired link gets 404.
import { displayState, resolveDisplay } from "@/features/club/checkin-display";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const display = await resolveDisplay(token);
  if (!display) return Response.json({ error: "not_found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  return Response.json(displayState(display), { headers: { "Cache-Control": "no-store" } });
}
