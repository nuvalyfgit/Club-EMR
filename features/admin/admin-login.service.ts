import "server-only";

import { eq, sql } from "drizzle-orm";
import { withAppConnection, withOrg } from "@/lib/db";
import { admins, organizations } from "@/lib/db/schema";
import { recordOrgAudit } from "@/lib/audit";
import { burnPasswordCheck, verifyPassword } from "@/lib/auth/passwords";
import { clearRateLimit, rateLimit } from "@/lib/rate-limit";
import type { RequestMeta } from "@/lib/request";
import { checkSecondFactor } from "@/features/auth/mfa";
import type { TrustSubject, TwoStepOutcome } from "@/lib/auth/two-step-trust";

export type AdminLoginResult =
  | { ok: true; admin: { id: string; organizationId: string; sessionVersion: number; email: string; name: string }; twoStep: TwoStepOutcome; trustSubject: TrustSubject | null }
  | { ok: false; reason: "invalid" | "rate_limited" | "account_disabled" | "org_suspended" | "mfa_required" | "mfa_invalid" };

const WINDOW = 15 * 60 * 1000;

export async function verifyAdminLogin(input: {
  email: string;
  password: string;
  code?: string;
  rememberedToday?: (subject: TrustSubject) => boolean;
  meta: RequestMeta;
}): Promise<AdminLoginResult> {
  const email = input.email.trim().toLowerCase();
  const accountKey = `admin-login:${email}`;

  const found = await withAppConnection(async (db) => {
    const byAccount = await rateLimit(db, accountKey, { limit: 8, windowMs: WINDOW });
    const byIp = await rateLimit(db, `admin-login-ip:${input.meta.ipAddress ?? "unknown"}`, { limit: 30, windowMs: WINDOW });
    if (!byAccount.allowed || !byIp.allowed) return "limited" as const;
    const rows = await db.execute<{ admin_id: string; organization_id: string }>(sql`select * from org.find_admin_for_login(${email})`);
    return rows[0] ?? null;
  });
  if (found === "limited") return { ok: false, reason: "rate_limited" };
  if (!found) {
    await burnPasswordCheck(input.password);
    return { ok: false, reason: "invalid" };
  }

  return withOrg({ organizationId: found.organization_id }, async (tx) => {
    const [admin] = await tx.select().from(admins).where(eq(admins.id, found.admin_id)).limit(1);
    const valid = admin ? await verifyPassword(admin.passwordHash, input.password) : false;
    if (!admin) await burnPasswordCheck(input.password);
    if (!admin || !valid) {
      await recordOrgAudit(tx, { organizationId: found.organization_id, adminId: admin?.id ?? null, action: "ADMIN_LOGIN_FAILED", outcome: "denied", details: { email }, meta: input.meta });
      return { ok: false, reason: "invalid" } as const;
    }

    const [org] = await tx.select({ status: organizations.status }).from(organizations).where(eq(organizations.id, admin.organizationId)).limit(1);
    const refusal = org?.status !== "active" ? "org_suspended" : admin.status !== "active" ? "account_disabled" : null;
    if (refusal) {
      await recordOrgAudit(tx, { organizationId: admin.organizationId, adminId: admin.id, action: "ADMIN_LOGIN_REFUSED", outcome: "denied", details: { reason: refusal }, meta: input.meta });
      return { ok: false, reason: refusal } as const;
    }

    let twoStep: TwoStepOutcome = "off";
    const trustSubject: TrustSubject | null = admin.mfaEnabledAt ? { id: admin.id, mfaEnabledAt: admin.mfaEnabledAt, sessionVersion: admin.sessionVersion } : null;
    if (trustSubject && input.rememberedToday?.(trustSubject)) {
      twoStep = "remembered";
    } else if (trustSubject) {
      twoStep = "code";
      if (!input.code?.trim()) return { ok: false, reason: "mfa_required" } as const;
      const factor = checkSecondFactor(admin, input.code, new Date());
      if (!factor.ok) {
        await recordOrgAudit(tx, { organizationId: admin.organizationId, adminId: admin.id, action: "ADMIN_LOGIN_FAILED", outcome: "denied", details: { email, step: "two-step code" }, meta: input.meta });
        return { ok: false, reason: "mfa_invalid" } as const;
      }
      await tx.update(admins).set(factor.update).where(eq(admins.id, admin.id));
    }

    await tx.update(admins).set({ lastLoginAt: new Date() }).where(eq(admins.id, admin.id));
    await clearRateLimit(tx, accountKey);
    await recordOrgAudit(tx, { organizationId: admin.organizationId, adminId: admin.id, action: "ADMIN_LOGIN", meta: input.meta });

    return {
      ok: true,
      admin: { id: admin.id, organizationId: admin.organizationId, sessionVersion: admin.sessionVersion, email: admin.email, name: admin.name },
      twoStep,
      trustSubject,
    } as const;
  });
}
