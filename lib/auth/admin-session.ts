import "server-only";

import { cache } from "react";
import { and, asc, eq, ne } from "drizzle-orm";
import { forbidden, redirect } from "next/navigation";
import { adminAuth } from "@/lib/auth/admin-auth";
import { withOrg } from "@/lib/db";
import { adminClubs, admins, clinics, organizations, planModules, plans } from "@/lib/db/schema";
import { isModuleKey, type ModuleKey } from "@/lib/access/modules";
import { hasAdminPermission, resolveAdminPermissions, type AdminPermission } from "@/lib/access/admin-permissions";
import { AppError } from "@/lib/errors";

export type AdminClub = { id: string; name: string; code: string; status: string;
  /** For a suspended club: "organization" (its owner did it, and can undo it) or NuvaLyf. */
  suspendedBy: string | null };

export type AdminContext = {
  id: string;
  organizationId: string;
  orgName: string;
  orgCode: string;
  email: string;
  name: string;
  isOwner: boolean;
  allClubs: boolean;
  canViewNutrition: boolean;
  mustChangePassword: boolean;
  mfaEnabled: boolean;
  /** Clubs this admin may act on, in name order. */
  clubs: AdminClub[];
  modules: ReadonlySet<ModuleKey>;
  /** Plan limit on clubs; null = no limit. */
  maxClubs: number | null;
  /** What this admin may change (owners: everything). See lib/access/admin-permissions.ts. */
  permissions: ReadonlySet<AdminPermission>;
  /** The organisation's plan, for "Your plan" (null = no plan). */
  planName: string | null;
  /** Plan limit on admin users; null = no limit. */
  maxAdmins: number | null;
  /** The organisation's time zone (head-office dates). */
  orgTimezone: string;
};

type AdminSessionState = { status: "ok"; ctx: AdminContext } | { status: "signed_out" | "disabled" | "expired" | "suspended" };

/** The signed-in admin for this request, re-validated against the database. */
export const getAdminSession = cache(async (): Promise<AdminSessionState> => {
  const session = await adminAuth();
  if (!session?.aid || !session.org || typeof session.sv !== "number") return { status: "signed_out" };
  const adminId = session.aid;
  const organizationId = session.org;

  return withOrg({ organizationId, adminId }, async (tx) => {
    const [admin] = await tx
      .select({
        id: admins.id, email: admins.email, name: admins.name, status: admins.status, isOwner: admins.isOwner,
        allClubs: admins.allClubs, canViewNutrition: admins.canViewNutrition, mustChangePassword: admins.mustChangePassword,
        sessionVersion: admins.sessionVersion, mfaEnabledAt: admins.mfaEnabledAt, permissions: admins.permissions,
      })
      .from(admins)
      .where(eq(admins.id, adminId))
      .limit(1);
    if (!admin) return { status: "signed_out" } as const;
    if (admin.status !== "active") return { status: "disabled" } as const;
    if (admin.sessionVersion !== session.sv) return { status: "expired" } as const;

    const [org] = await tx
      .select({ name: organizations.name, code: organizations.code, status: organizations.status, planId: organizations.planId, timezone: organizations.timezone })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (!org) return { status: "signed_out" } as const;
    if (org.status !== "active") return { status: "suspended" } as const;

    const allOrgClubs = await tx
      .select({ id: clinics.id, name: clinics.name, code: clinics.code, status: clinics.status, suspendedBy: clinics.suspendedBy })
      .from(clinics)
      // A deleted (closed) club is gone from the Admin panel (AD-14).
      .where(and(eq(clinics.organizationId, organizationId), ne(clinics.status, "closed")))
      .orderBy(asc(clinics.name));
    let clubs = allOrgClubs;
    if (!admin.allClubs && !admin.isOwner) {
      const allowed = new Set((await tx.select({ id: adminClubs.clinicId }).from(adminClubs).where(eq(adminClubs.adminId, admin.id))).map((r) => r.id));
      clubs = allOrgClubs.filter((c) => allowed.has(c.id));
    }

    let modules = new Set<ModuleKey>();
    let maxClubs: number | null = null;
    let maxAdmins: number | null = null;
    let planName: string | null = null;
    if (org.planId) {
      const rows = await tx.select({ module: planModules.module }).from(planModules).where(eq(planModules.planId, org.planId));
      modules = new Set(rows.map((r) => r.module).filter(isModuleKey));
      const [plan] = await tx.select({ name: plans.name, maxClubs: plans.maxClubs, maxAdmins: plans.maxAdmins }).from(plans).where(eq(plans.id, org.planId)).limit(1);
      maxClubs = plan?.maxClubs ?? null;
      maxAdmins = plan?.maxAdmins ?? null;
      planName = plan?.name ?? null;
    }

    return {
      status: "ok",
      ctx: {
        id: admin.id,
        organizationId,
        orgName: org.name,
        orgCode: org.code,
        email: admin.email,
        name: admin.name,
        isOwner: admin.isOwner,
        allClubs: admin.allClubs || admin.isOwner,
        canViewNutrition: admin.canViewNutrition || admin.isOwner,
        mustChangePassword: admin.mustChangePassword,
        mfaEnabled: Boolean(admin.mfaEnabledAt),
        clubs,
        modules,
        maxClubs,
        permissions: resolveAdminPermissions(admin.isOwner, admin.permissions),
        planName,
        maxAdmins,
        orgTimezone: org.timezone ?? "Asia/Kolkata",
      },
    } as const;
  });
});

/** Page guard for the Admin panel. */
export async function requireAdmin(options: { ownerOnly?: boolean; allowPendingPasswordChange?: boolean; module?: ModuleKey; permission?: AdminPermission } = {}): Promise<AdminContext> {
  const state = await getAdminSession();
  if (state.status !== "ok") {
    redirect(state.status === "signed_out" ? "/admin/login" : `/admin/login?reason=${state.status}`);
  }
  const { ctx } = state;
  if (ctx.mustChangePassword && !options.allowPendingPasswordChange) redirect("/admin/account");
  if (options.ownerOnly && !ctx.isOwner) forbidden();
  if (options.module && !ctx.modules.has(options.module)) forbidden();
  if (options.permission && !hasAdminPermission(ctx, options.permission)) forbidden();
  return ctx;
}

/** Throws unless the admin holds the permission set (server-side check inside admin actions). */
export function assertAdminPermission(ctx: AdminContext, permission: AdminPermission) {
  if (!hasAdminPermission(ctx, permission)) throw new AdminPermissionError(permission);
}

export class AdminPermissionError extends AppError {
  constructor(permission: AdminPermission) {
    super(`You don't have the ${permission === "settings" ? "club settings" : permission} permission. Ask your organisation's owner.`);
  }
}

/**
 * The clubs a page or action works on: the ids asked for, limited to the
 * admin's own clubs. "all" or nothing = every club the admin may see.
 */
export function selectClubs(ctx: AdminContext, raw: string | string[] | undefined | null): AdminClub[] {
  const value = Array.isArray(raw) ? raw.join(",") : raw ?? "";
  if (!value || value === "all") return ctx.clubs;
  const wanted = new Set(value.split(",").map((s) => s.trim()).filter(Boolean));
  const picked = ctx.clubs.filter((c) => wanted.has(c.id));
  return picked.length > 0 ? picked : ctx.clubs;
}

/** Throws unless every id is one of the admin's clubs (server-side check for actions). */
export function assertClubs(ctx: AdminContext, ids: readonly string[]): AdminClub[] {
  const byId = new Map(ctx.clubs.map((c) => [c.id, c]));
  const out: AdminClub[] = [];
  for (const id of ids) {
    const club = byId.get(id);
    if (!club) throw new ClubAccessError();
    out.push(club);
  }
  return out;
}

export class ClubAccessError extends AppError {
  constructor() {
    super("You don't have access to one of those clubs.");
  }
}
