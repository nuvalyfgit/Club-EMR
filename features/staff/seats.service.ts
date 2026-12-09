import "server-only";

// Staff account limits on the clinic side (lib/access/seats.ts). Checked when
// an account is created, given a role, or enabled again. The clinic role reads
// its own limits through platform.current_clinic_seat_limits, which shows the
// session's clinic only.
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { currentClinicSeatLimits, roles, userRoles, users } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { seatProblem, seatUsage, type SeatLimits, type SeatUsage } from "@/lib/access/seats";

export async function clinicSeatLimits(tx: Tx): Promise<SeatLimits> {
  const rows = await tx.select().from(currentClinicSeatLimits);
  return Object.fromEntries(rows.map((r) => [r.roleKey, r.maxUsers]));
}

/** Active accounts holding each role. */
async function activeByRole(tx: Tx, roleKeys?: readonly string[]): Promise<Record<string, number>> {
  const rows = await tx
    .select({ key: roles.key, n: sql<number>`count(distinct ${users.id})::int` })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .innerJoin(users, eq(users.id, userRoles.userId))
    .where(and(eq(users.status, "active"), roleKeys ? inArray(roles.key, [...roleKeys]) : undefined))
    .groupBy(roles.key);
  return Object.fromEntries(rows.map((r) => [r.key, Number(r.n)]));
}

/** Each role's places in use and its limit, for the Staff page. */
export async function getSeatUsage(tx: Tx): Promise<SeatUsage[]> {
  const [limits, used] = await Promise.all([clinicSeatLimits(tx), activeByRole(tx)]);
  return seatUsage(limits, used);
}

/**
 * Refuses giving these roles to one more active account if any is at its
 * limit. Locks the roles' rows first, so two admins adding the last doctor at
 * the same moment cannot both succeed: the second waits, then counts again.
 */
export async function assertSeatsFor(tx: Tx, roleKeys: readonly string[]): Promise<void> {
  if (roleKeys.length === 0) return;
  const limits = await clinicSeatLimits(tx);
  const limited = roleKeys.filter((k) => limits[k] !== undefined && limits[k] !== null);
  if (limited.length === 0) return;
  await tx.select({ id: roles.id }).from(roles).where(inArray(roles.key, limited)).orderBy(roles.key).for("update");
  const problem = seatProblem(limits, await activeByRole(tx, limited), limited);
  if (problem) throw new AppError(problem);
}
