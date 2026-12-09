import "server-only";

// Account limits per role, as the platform manages them: each plan's defaults,
// and a clinic's own limits when it buys more (lib/access/seats.ts). Usage
// comes from platform.clinic_role_usage, which holds counts only.
import { and, eq } from "drizzle-orm";
import type { Queryable } from "@/lib/db";
import { clinicRoleUsage, clinicSeatLimits, clinics, organizations, planSeatLimits } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { effectiveLimit, roleName, SEAT_ROLE_KEYS } from "@/lib/access/seats";
import type { SystemRoleKey } from "@/lib/access/roles";

/** Per role: the most active accounts, or absent for no limit. */
export type PlanSeatLimits = Partial<Record<SystemRoleKey, number>>;

export async function planSeatLimitsById(db: Queryable): Promise<Map<string, PlanSeatLimits>> {
  const rows = await db.select().from(planSeatLimits);
  const byPlan = new Map<string, PlanSeatLimits>();
  for (const r of rows) byPlan.set(r.planId, { ...byPlan.get(r.planId), [r.roleKey]: r.maxUsers });
  return byPlan;
}

/** Replaces a plan's limits (inside the plan's own save transaction). */
export async function replacePlanSeatLimits(db: Queryable, planId: string, limits: PlanSeatLimits) {
  await db.delete(planSeatLimits).where(eq(planSeatLimits.planId, planId));
  const rows = SEAT_ROLE_KEYS.flatMap((roleKey) => (limits[roleKey] === undefined ? [] : [{ planId, roleKey, maxUsers: limits[roleKey]! }]));
  if (rows.length > 0) await db.insert(planSeatLimits).values(rows);
}

export type ClinicSeat = {
  key: SystemRoleKey;
  name: string;
  /** Active accounts with this role now. */
  used: number;
  /** The plan's limit; null: none. */
  planLimit: number | null;
  /** "plan": the plan's limit applies; otherwise the clinic's own. */
  mode: "plan" | "custom" | "unlimited";
  /** The limit the clinic works to; null: none. */
  limit: number | null;
};

export async function getClinicSeats(db: Queryable, clinicId: string): Promise<ClinicSeat[]> {
  const [clinic] = await db
    .select({ planId: organizations.planId })
    .from(clinics)
    .innerJoin(organizations, eq(organizations.id, clinics.organizationId))
    .where(eq(clinics.id, clinicId))
    .limit(1);
  if (!clinic) throw new AppError("Club not found.");
  const [planRows, own, usage] = await Promise.all([
    clinic.planId ? db.select().from(planSeatLimits).where(eq(planSeatLimits.planId, clinic.planId)) : Promise.resolve([]),
    db.select().from(clinicSeatLimits).where(eq(clinicSeatLimits.clinicId, clinicId)),
    db.select().from(clinicRoleUsage).where(eq(clinicRoleUsage.clinicId, clinicId)),
  ]);
  return SEAT_ROLE_KEYS.map((key) => {
    const planLimit = planRows.find((r) => r.roleKey === key)?.maxUsers ?? null;
    const mine = own.find((r) => r.roleKey === key);
    return {
      key,
      name: roleName(key),
      used: usage.find((u) => u.roleKey === key)?.activeUsers ?? 0,
      planLimit,
      mode: !mine ? "plan" : mine.maxUsers === null ? "unlimited" : "custom",
      limit: effectiveLimit(planLimit, mine),
    };
  });
}

export type ClinicSeatInput = Partial<Record<SystemRoleKey, { mode: ClinicSeat["mode"]; max?: number }>>;

/**
 * Sets a clinic's own limits. Lowering a limit below what is in use disables
 * nobody: the clinic simply cannot add more until it is back under. Returns
 * what changed, for the audit trail.
 */
export async function setClinicSeatLimits(db: Queryable, clinicId: string, input: ClinicSeatInput, operatorId: string) {
  const before = await getClinicSeats(db, clinicId);
  const changes: { role: string; from: number | null; to: number | null }[] = [];
  await db.transaction(async (tx) => {
    for (const seat of before) {
      const wanted = input[seat.key];
      if (!wanted) continue;
      if (wanted.mode === "custom" && (wanted.max === undefined || !Number.isInteger(wanted.max))) throw new AppError(`Enter the number of ${seat.name} accounts.`);
      const where = and(eq(clinicSeatLimits.clinicId, clinicId), eq(clinicSeatLimits.roleKey, seat.key));
      if (wanted.mode === "plan") {
        await tx.delete(clinicSeatLimits).where(where);
      } else {
        const maxUsers = wanted.mode === "unlimited" ? null : wanted.max!;
        await tx
          .insert(clinicSeatLimits)
          .values({ clinicId, roleKey: seat.key, maxUsers, updatedBy: operatorId })
          .onConflictDoUpdate({ target: [clinicSeatLimits.clinicId, clinicSeatLimits.roleKey], set: { maxUsers, updatedBy: operatorId, updatedAt: new Date() } });
      }
      const to = wanted.mode === "plan" ? seat.planLimit : wanted.mode === "unlimited" ? null : wanted.max!;
      if (to !== seat.limit || wanted.mode !== seat.mode) changes.push({ role: seat.key, from: seat.limit, to });
    }
  });
  return changes;
}
