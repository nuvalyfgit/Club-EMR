import "server-only";

import { asc, eq, sql } from "drizzle-orm";
import type { Queryable } from "@/lib/db";
import { organizationUsage, organizations, planModules, plans } from "@/lib/db/schema";
import { validateModuleSelection } from "@/lib/access/modules";
import { AppError, isUniqueViolation } from "@/lib/errors";
import { planSeatLimitsById, replacePlanSeatLimits, type PlanSeatLimits } from "./seats.service";
import { organizationsOverLimits, type BillingCycle } from "./subscription-rules";

export type PlanWithModules = {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  /** Most clubs an organisation on this plan may have; null = no limit. */
  maxClubs: number | null;
  /** Most active admin users; null = no limit. */
  maxAdmins: number | null;
  /** NuvaLyf's price per billing cycle (decimal string); null = not priced. */
  price: string | null;
  billingCycle: BillingCycle | null;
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
      maxAdmins: plans.maxAdmins,
      price: plans.price,
      billingCycle: plans.billingCycle,
      organizationCount: sql<number>`(select count(*)::int from ${organizations} where ${organizations.planId} = ${sql.raw('"plans"."id"')})`,
    })
    .from(plans)
    .orderBy(asc(plans.name));

  const moduleRows = await db.select().from(planModules);
  const seats = await planSeatLimitsById(db);
  return rows.map((plan) => ({
    ...plan,
    billingCycle: (plan.billingCycle as BillingCycle | null) ?? null,
    organizationCount: Number(plan.organizationCount),
    modules: moduleRows.filter((m) => m.planId === plan.id).map((m) => m.module),
    seatLimits: seats.get(plan.id) ?? {},
  }));
}

function assertValidModules(modules: string[]) {
  const problem = validateModuleSelection(modules);
  if (problem) throw new AppError(problem);
}

export type PlanInput = {
  name: string;
  description?: string;
  maxClubs?: number | null;
  maxAdmins?: number | null;
  price?: string | null;
  billingCycle?: BillingCycle | null;
  modules: string[];
  seatLimits?: PlanSeatLimits;
};

function pricing(input: PlanInput) {
  if (input.price && !input.billingCycle) throw new AppError("Choose how often the price is billed.", { billingCycle: "Required with a price" });
  return { price: input.price || null, billingCycle: input.billingCycle ?? null };
}

export async function createPlan(db: Queryable, input: PlanInput): Promise<{ id: string }> {
  assertValidModules(input.modules);
  const money = pricing(input);
  try {
    return await db.transaction(async (tx) => {
      const [plan] = await tx
        .insert(plans)
        .values({ name: input.name, description: input.description || null, maxClubs: input.maxClubs ?? null, maxAdmins: input.maxAdmins ?? null, ...money })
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

/**
 * Saves a plan. Lowering its club or admin limit below what an organisation
 * on it already has is refused (`activeAdmins` per organisation comes from the
 * caller; without it the view's count of every admin account is used).
 */
export async function updatePlan(db: Queryable, input: PlanInput & { id: string; isActive: boolean }, activeAdmins?: Map<string, number>) {
  assertValidModules(input.modules);
  const money = pricing(input);
  try {
    await db.transaction(async (tx) => {
      const onPlan = await tx
        .select({ id: organizations.id, name: organizations.name, clubs: organizationUsage.clubsTotal, admins: organizationUsage.adminsTotal })
        .from(organizations)
        .leftJoin(organizationUsage, eq(organizationUsage.organizationId, organizations.id))
        .where(eq(organizations.planId, input.id));
      const over = organizationsOverLimits(
        { maxClubs: input.maxClubs ?? null, maxAdmins: input.maxAdmins ?? null },
        onPlan.map((o) => ({ name: o.name, clubs: o.clubs ?? 0, admins: activeAdmins ? (activeAdmins.get(o.id) ?? 0) : (o.admins ?? 0) })),
      );
      if (over.length) {
        throw new AppError(`These organisations already have more than the new limits allow: ${over.slice(0, 5).join(" · ")}${over.length > 5 ? ` and ${over.length - 5} more` : ""}. Move them to another plan first, or keep the higher limit.`);
      }
      const [updated] = await tx
        .update(plans)
        .set({ name: input.name, description: input.description || null, maxClubs: input.maxClubs ?? null, maxAdmins: input.maxAdmins ?? null, ...money, isActive: input.isActive, updatedAt: new Date() })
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

/** A copy of a plan (modules, limits, price) under a new name, ready to edit. */
export async function clonePlan(db: Queryable, input: { id: string; name: string }): Promise<{ id: string }> {
  const [source] = await db.select().from(plans).where(eq(plans.id, input.id)).limit(1);
  if (!source) throw new AppError("Plan not found.");
  const modules = (await db.select({ module: planModules.module }).from(planModules).where(eq(planModules.planId, source.id))).map((m) => m.module);
  const seatLimits = (await planSeatLimitsById(db)).get(source.id) ?? {};
  return createPlan(db, {
    name: input.name,
    description: source.description ?? undefined,
    maxClubs: source.maxClubs,
    maxAdmins: source.maxAdmins,
    price: source.price,
    billingCycle: (source.billingCycle as BillingCycle | null) ?? null,
    modules,
    seatLimits,
  });
}
