import "server-only";

// Server components of the club panel read through this: one transaction
// scoped (RLS) to the signed-in user's club, with the club's rules and date.
import { withClinic, type Tx } from "@/lib/db";
import type { ClinicContext } from "@/features/auth/clinic-context.service";
import { clubScope, type ClubScope } from "./club-context";

export async function withClub<T>(ctx: Pick<ClinicContext, "clinicId" | "userId">, fn: (tx: Tx, scope: ClubScope) => Promise<T>): Promise<T> {
  return withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => fn(tx, await clubScope(tx, ctx.clinicId)));
}
