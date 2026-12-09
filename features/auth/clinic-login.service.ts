import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { withAppConnection, withClinic } from "@/lib/db";
import { clinicSettings, clinics, organizations, users } from "@/lib/db/schema";
import { recordAudit } from "@/lib/audit";
import { burnPasswordCheck, verifyPassword } from "@/lib/auth/passwords";
import type { TrustSubject, TwoStepOutcome } from "@/lib/auth/two-step-trust";
import { clearRateLimit, rateLimit } from "@/lib/rate-limit";
import type { RequestMeta } from "@/lib/request";
import { checkSecondFactor } from "./mfa";

export type ClinicLoginResult =
  | {
      ok: true;
      user: { id: string; clinicId: string; sessionVersion: number; email: string; name: string };
      twoStep: TwoStepOutcome;
      /** Set when two-step is on: what a "remember today" token is bound to. */
      trustSubject: TrustSubject | null;
      timezone: string;
    }
  | { ok: false; reason: "invalid" | "rate_limited" | "clinic_suspended" | "account_disabled" | "mfa_required" | "mfa_invalid" };

const WINDOW = 15 * 60 * 1000;

export async function verifyClinicLogin(input: {
  clinicCode: string;
  email: string;
  password: string;
  /** The authenticator or recovery code, once the password has been accepted. */
  code?: string;
  /** True when this browser already passed two-step today for this person (see two-step-trust.ts). */
  rememberedToday?: (subject: TrustSubject) => boolean;
  meta: RequestMeta;
}): Promise<ClinicLoginResult> {
  const clinicCode = input.clinicCode.trim().toLowerCase();
  const email = input.email.trim().toLowerCase();
  const accountKey = `login:clinic:${clinicCode}:${email}`;

  const limited = await withAppConnection(async (db) => {
    const byAccount = await rateLimit(db, accountKey, { limit: 10, windowMs: WINDOW });
    const byIp = await rateLimit(db, `login:ip:${input.meta.ipAddress ?? "unknown"}`, { limit: 50, windowMs: WINDOW });
    return !byAccount.allowed || !byIp.allowed;
  });
  if (limited) return { ok: false, reason: "rate_limited" };

  const [clinic] = await withAppConnection((db) =>
    db
      .select({ id: clinics.id, status: clinics.status, orgStatus: organizations.status })
      .from(clinics)
      .innerJoin(organizations, eq(organizations.id, clinics.organizationId))
      .where(eq(clinics.code, clinicCode))
      .limit(1),
  );

  if (!clinic) {
    await burnPasswordCheck(input.password);
    return { ok: false, reason: "invalid" };
  }

  return withClinic({ clinicId: clinic.id }, async (tx) => {
    const [user] = await tx
      .select()
      .from(users)
      .where(and(eq(users.clinicId, clinic.id), sql`lower(${users.email}) = ${email}`))
      .limit(1);

    const valid = user ? await verifyPassword(user.passwordHash, input.password) : false;
    if (!user) await burnPasswordCheck(input.password);

    if (!user || !valid) {
      await recordAudit(tx, {
        clinicId: clinic.id,
        actorUserId: user?.id ?? null,
        action: "LOGIN_FAILED",
        targetType: "user",
        targetId: user?.id ?? null,
        outcome: "denied",
        severity: "warning",
        details: { email },
        meta: input.meta,
      });
      return { ok: false, reason: "invalid" } as const;
    }

    // Only reveal suspension/deactivation to someone who knows the password.
    const refusal =
      clinic.status !== "active" || clinic.orgStatus !== "active" ? "clinic_suspended" : user.status !== "active" ? "account_disabled" : null;
    if (refusal) {
      await recordAudit(tx, {
        clinicId: clinic.id,
        actorUserId: user.id,
        action: "LOGIN_REFUSED",
        targetType: "user",
        targetId: user.id,
        outcome: "denied",
        severity: "warning",
        details: { reason: refusal },
        meta: input.meta,
      });
      return { ok: false, reason: refusal } as const;
    }

    // Two-step sign-in: the password alone is not enough, unless this browser
    // already passed the code for this person today.
    let twoStep: TwoStepOutcome = "off";
    const trustSubject: TrustSubject | null = user.mfaEnabledAt
      ? { id: user.id, mfaEnabledAt: user.mfaEnabledAt, sessionVersion: user.sessionVersion }
      : null;
    if (trustSubject && input.rememberedToday?.(trustSubject)) {
      twoStep = "remembered";
    } else if (trustSubject) {
      twoStep = "code";
      if (!input.code?.trim()) return { ok: false, reason: "mfa_required" } as const;
      const factor = checkSecondFactor(user, input.code, new Date());
      if (!factor.ok) {
        await recordAudit(tx, {
          clinicId: clinic.id,
          actorUserId: user.id,
          action: "LOGIN_FAILED",
          targetType: "user",
          targetId: user.id,
          outcome: "denied",
          severity: "warning",
          details: { email, step: "two-step code" },
          meta: input.meta,
        });
        return { ok: false, reason: "mfa_invalid" } as const;
      }
      await tx.update(users).set(factor.update).where(eq(users.id, user.id));
      if (factor.method === "recovery") {
        await recordAudit(tx, { clinicId: clinic.id, actorUserId: user.id, action: "MFA_RECOVERY_CODE_USED", targetType: "user", targetId: user.id, severity: "warning", details: { left: factor.recoveryLeft }, meta: input.meta });
      }
    }

    await tx.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
    // Only failed attempts count towards the account limit.
    await clearRateLimit(tx, accountKey);
    await recordAudit(tx, {
      clinicId: clinic.id,
      actorUserId: user.id,
      action: "LOGIN",
      targetType: "user",
      targetId: user.id,
      details: twoStep === "off" ? undefined : { method: twoStep === "code" ? "two-step code" : "two-step remembered today" },
      meta: input.meta,
    });

    const [settings] = await tx
      .select({ timezone: clinicSettings.timezone })
      .from(clinicSettings)
      .where(eq(clinicSettings.clinicId, clinic.id))
      .limit(1);

    return {
      ok: true,
      user: {
        id: user.id,
        clinicId: clinic.id,
        sessionVersion: user.sessionVersion,
        email: user.email,
        name: `${user.firstName} ${user.lastName}`.trim(),
      },
      twoStep,
      trustSubject,
      timezone: settings?.timezone ?? "Asia/Kolkata",
    } as const;
  });
}
