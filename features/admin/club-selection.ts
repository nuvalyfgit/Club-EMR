import "server-only";

// The clubs the Admin panel is looking at, kept in a cookie so every page
// (dashboard, reports, settings, staff...) opens on the same selection.
import { cookies } from "next/headers";
import { selectClubs, type AdminClub, type AdminContext } from "@/lib/auth/admin-session";

export const CLUB_SELECTION_COOKIE = "nuvaclub.admin.clubs";

/** The selected clubs: ?clubs= in the URL wins, then the cookie, else all the admin's clubs. */
export async function selectedClubs(ctx: AdminContext, fromUrl?: string | string[]): Promise<AdminClub[]> {
  if (fromUrl) return selectClubs(ctx, fromUrl);
  const jar = await cookies();
  return selectClubs(ctx, jar.get(CLUB_SELECTION_COOKIE)?.value);
}
