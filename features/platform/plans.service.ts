import "server-only";

import { asc, eq, sql } from "drizzle-orm";
import type { Queryable } from "@/lib/db";
import { organizations, planModules, plans } from "@/lib/db/schema";
import { validateModuleSelection } from "@/lib/access/modules";
import { AppError, isUniqueViolation } from "@/lib/errors";
import { planSeatLimitsById, replacePlanSeatLimits, type PlanSeatLimits } from "./seats.service";

export type PlanWithModules = {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  /** Most clubs an organisation on this plan may have; null = no limit. */
  maxClubs: number | null;
  modules: string[];
  /** Most active accounts per role; a role not listed has no limit. */
  seatLimits: PlanSeatLimits;
  organizationCount: number;
};

export async function listPlans(db: Queryable): Promise<PlanWithModules[]> {
  const rows = await db
    .select({
      id: plans.id,
      name: plans.name,
      description: plans.description,
      isActive: plans.isActive,
      maxClubs: plans.maxClubs,
      organizationCount: sql<number>`(select count(*)::int from ${organizations} where ${organizations.planId} = ${sql.raw('"plans"."id"')})`,
    })
    .from(plans)
    .orderBy(asc(plans.name));

  const moduleRows = await db.select().from(planModules);
  const seats = await planSeatLimitsById(db);
  return rows.map((plan) => ({
    ...plan,
    organizationCount: Number(plan.organizationCount),
    modules: moduleRows.filter((m) => m.planId === plan.id).map((m) => m.module),
    seatLimits: seats.get(plan.id) ?? {},
  }));
}

function assertValidModules(modules: string[]) {
  const problem = validateModuleSelection(modules);
  if (problem) throw new AppError(problem);
}

export async function createPlan(
  db: Queryable,
  input: { name: string; description?: string; maxClubs?: number | null; modules: string[]; seatLimits?: PlanSeatLimits },
): Promise<{ id: string }> {
  assertValidModules(input.modules);
  try {
    return await db.transaction(async (tx) => {
      const [plan] = await tx
        .insert(plans)
        .values({ name: input.name, description: input.description || null, maxClubs: input.maxClubs ?? null })
        .returning({ id: plans.id });
      if (input.modules.length > 0) {
        await tx.insert(planModules).values(input.modules.map((module) => ({ planId: plan.id, module })));
      }
      if (input.seatLimits) await replacePlanSeatLimits(tx, plan.id, input.seatLimits);
      return plan;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("A plan with this name already exists.");
    throw error;
  }
}

export async function updatePlan(
  db: Queryable,
  input: { id: string; name: string; description?: string; maxClubs?: number | null; modules: string[]; seatLimits?: PlanSeatLimits; isActive: boolean },
) {
  assertValidModules(input.modules);
  try {
    await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(plans)
        .set({ name: input.name, description: input.description || null, maxClubs: input.maxClubs ?? null, isActive: input.isActive, updatedAt: new Date() })
        .where(eq(plans.id, input.id))
        .returning({ id: plans.id });
      if (!updated) throw new AppError("Plan not found.");

      await tx.delete(planModules).where(eq(planModules.planId, input.id));
      if (input.modules.length > 0) {
        await tx.insert(planModules).values(input.modules.map((module) => ({ planId: input.id, module })));
      }
      if (input.seatLimits) await replacePlanSeatLimits(tx, input.id, input.seatLimits);
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("A plan with this name already exists.");
    throw error;
  }
}
