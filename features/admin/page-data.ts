import "server-only";

// Admin panel reads: one transaction scoped to the organisation, entering
// each selected club in turn (RLS switches with it).
import { withOrg, type Tx } from "@/lib/db";
import type { AdminClub, AdminContext } from "@/lib/auth/admin-session";
import { clubScope, type ClubScope } from "@/features/club/club-context";

export async function forEachClub<T>(ctx: AdminContext, clubs: AdminClub[], fn: (tx: Tx, scope: ClubScope, club: AdminClub) => Promise<T>): Promise<{ club: AdminClub; scope: ClubScope; data: T }[]> {
  return withOrg({ organizationId: ctx.organizationId, adminId: ctx.id }, async (tx, enterClub) => {
    const out: { club: AdminClub; scope: ClubScope; data: T }[] = [];
    for (const club of clubs) {
      await enterClub(club.id);
      const scope = await clubScope(tx, club.id);
      out.push({ club, scope, data: await fn(tx, scope, club) });
    }
    return out;
  });
}

/** One club (must be one of the admin's). */
export async function inClub<T>(ctx: AdminContext, club: AdminClub, fn: (tx: Tx, scope: ClubScope) => Promise<T>): Promise<T> {
  const [row] = await forEachClub(ctx, [club], fn);
  return row.data;
}

export async function inOrg<T>(ctx: AdminContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withOrg({ organizationId: ctx.organizationId, adminId: ctx.id }, (tx) => fn(tx));
}
