import "server-only";

import { eq, sql } from "drizzle-orm";
import { withPlatform } from "@/lib/db";
import { operators } from "@/lib/db/schema";
import { recordPlatformAudit } from "@/lib/audit";
import { burnPasswordCheck, verifyPassword } from "@/lib/auth/passwords";
import { clearRateLimit, rateLimit } from "@/lib/rate-limit";
import type { RequestMeta } from "@/lib/request";
import { checkSecondFactor } from "@/features/auth/mfa";
import type { TrustSubject, TwoStepOutcome } from "@/lib/auth/two-step-trust";

export type OperatorLoginResult =
  | { ok: true; operator: { id: string; sessionVersion: number; email: string; name: string }; twoStep: TwoStepOutcome; trustSubject: TrustSubject | null }
  | { ok: false; reason: "invalid" | "rate_limited" | "account_disabled" | "mfa_required" | "mfa_invalid" };

const WINDOW = 15 * 60 * 1000;

export async function verifyOperatorLogin(input: {
  email: string;
  password: string;
  code?: string;
  /** True when this browser already passed two-step today for this operator (see two-step-trust.ts). */
  rememberedToday?: (subject: TrustSubject) => boolean;
  meta: RequestMeta;
}): Promise<OperatorLoginResult> {
  const email = input.email.trim().toLowerCase();

  return withPlatform(async (db) => {
    const byAccount = await rateLimit(db, `platform-login:${email}`, { limit: 5, windowMs: WINDOW });
    const byIp = await rateLimit(db, `platform-login-ip:${input.meta.ipAddress ?? "unknown"}`, { limit: 20, windowMs: WINDOW });
    if (!byAccount.allowed || !byIp.allowed) return { ok: false, reason: "rate_limited" } as const;

    const [operator] = await db
      .select()
      .from(operators)
      .where(sql`lower(${operators.email}) = ${email}`)
      .limit(1);

    const valid = operator ? await verifyPassword(operator.passwordHash, input.password) : false;
    if (!operator) await burnPasswordCheck(input.password);

    if (!operator || !valid) {
      await recordPlatformAudit(db, {
        operatorId: operator?.id ?? null,
        action: "OPERATOR_LOGIN_FAILED",
        outcome: "denied",
        details: { email },
        meta: input.meta,
      });
      return { ok: false, reason: "invalid" } as const;
    }

    if (operator.status !== "active") {
      await recordPlatformAudit(db, {
        operatorId: operator.id,
        action: "OPERATOR_LOGIN_REFUSED",
        outcome: "denied",
        details: { reason: "disabled" },
        meta: input.meta,
      });
      return { ok: false, reason: "account_disabled" } as const;
    }

    let twoStep: TwoStepOutcome = "off";
    const trustSubject: TrustSubject | null = operator.mfaEnabledAt
      ? { id: operator.id, mfaEnabledAt: operator.mfaEnabledAt, sessionVersion: operator.sessionVersion }
      : null;
    if (trustSubject && input.rememberedToday?.(trustSubject)) {
      twoStep = "remembered";
    } else if (trustSubject) {
      twoStep = "code";
      if (!input.code?.trim()) return { ok: false, reason: "mfa_required" } as const;
      const factor = checkSecondFactor(operator, input.code, new Date());
      if (!factor.ok) {
        await recordPlatformAudit(db, { operatorId: operator.id, action: "OPERATOR_LOGIN_FAILED", outcome: "denied", details: { email, step: "two-step code" }, meta: input.meta });
        return { ok: false, reason: "mfa_invalid" } as const;
      }
      await db.update(operators).set(factor.update).where(eq(operators.id, operator.id));
      if (factor.method === "recovery") {
        await recordPlatformAudit(db, { operatorId: operator.id, action: "MFA_RECOVERY_CODE_USED", details: { left: factor.recoveryLeft }, meta: input.meta });
      }
    }

    await db.update(operators).set({ lastLoginAt: new Date() }).where(eq(operators.id, operator.id));
    // Only failed attempts count towards the account limit.
    await clearRateLimit(db, `platform-login:${email}`);
    await recordPlatformAudit(db, {
      operatorId: operator.id,
      action: "OPERATOR_LOGIN",
      details: twoStep === "off" ? undefined : { method: twoStep === "code" ? "two-step code" : "two-step remembered today" },
      meta: input.meta,
    });

    return {
      ok: true,
      operator: {
        id: operator.id,
        sessionVersion: operator.sessionVersion,
        email: operator.email,
        name: operator.name,
      },
      twoStep,
      trustSubject,
    } as const;
  });
}
