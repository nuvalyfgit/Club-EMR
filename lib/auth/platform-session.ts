import "server-only";

import { cache } from "react";
import { eq } from "drizzle-orm";
import { forbidden, redirect } from "next/navigation";
import { PLATFORM_SESSION_SECONDS, platformAuth } from "@/lib/auth/platform-auth";
import { withPlatform } from "@/lib/db";
import { operators } from "@/lib/db/schema";
import { OPERATOR_TWO_STEP_REQUIRED } from "@/features/auth/mfa";
import { emailEnabled } from "@/lib/email/config";

export type OperatorRole = "platform_admin" | "operator";

export type OperatorContext = {
  id: string;
  email: string;
  name: string;
  role: OperatorRole;
  mustChangePassword: boolean;
  mfaEnabled: boolean;
  /** Two-step is required for operators (OPERATOR_TWO_STEP_REQUIRED) and not set up yet. */
  mustEnrollMfa: boolean;
  /** Email sending is on and this address has not been confirmed with a code yet. */
  mustVerifyEmail: boolean;
  /** When the hard one-hour session ends (ms since epoch); null if unknown. */
  sessionEndsAt?: number | null;
};

type OperatorSessionState = { status: "ok"; ctx: OperatorContext } | { status: "signed_out" | "disabled" | "expired" };

export const getOperatorSession = cache(async (): Promise<OperatorSessionState> => {
  const session = await platformAuth();
  if (!session?.oid || typeof session.sv !== "number") return { status: "signed_out" };

  const [operator] = await withPlatform((db) =>
    db
      .select({ id: operators.id, email: operators.email, name: operators.name, role: operators.role, status: operators.status, sessionVersion: operators.sessionVersion, mustChangePassword: operators.mustChangePassword, mfaEnabledAt: operators.mfaEnabledAt, emailVerifiedAt: operators.emailVerifiedAt })
      .from(operators)
      .where(eq(operators.id, session.oid!))
      .limit(1),
  );
  if (!operator) return { status: "signed_out" };
  if (operator.status !== "active") return { status: "disabled" };
  if (operator.sessionVersion !== session.sv) return { status: "expired" };

  return {
    status: "ok",
    ctx: {
      id: operator.id,
      email: operator.email,
      name: operator.name,
      role: operator.role as OperatorRole,
      mustChangePassword: operator.mustChangePassword,
      mfaEnabled: Boolean(operator.mfaEnabledAt),
      mustEnrollMfa: OPERATOR_TWO_STEP_REQUIRED && !operator.mfaEnabledAt,
      mustVerifyEmail: emailEnabled() && !operator.emailVerifiedAt,
      sessionEndsAt: typeof session.loginAt === "number" ? session.loginAt + PLATFORM_SESSION_SECONDS * 1000 : null,
    },
  };
});

/** Page guard for the operations console. */
export async function requireOperator(
  options: { role?: OperatorRole; allowPendingPasswordChange?: boolean; allowPendingMfa?: boolean; allowPendingEmail?: boolean } = {},
): Promise<OperatorContext> {
  const state = await getOperatorSession();
  if (state.status !== "ok") {
    redirect(state.status === "signed_out" ? "/platform/login" : `/platform/login?reason=${state.status}`);
  }
  const { ctx } = state;
  if (ctx.mustChangePassword && !options.allowPendingPasswordChange) {
    redirect("/platform/account/password");
  }
  if (ctx.mustVerifyEmail && !options.allowPendingEmail && !options.allowPendingPasswordChange) {
    redirect("/platform/account/verify-email");
  }
  if (ctx.mustEnrollMfa && !options.allowPendingMfa && !options.allowPendingPasswordChange && !options.allowPendingEmail) {
    redirect("/platform/account/two-step");
  }
  if (options.role === "platform_admin" && ctx.role !== "platform_admin") {
    forbidden();
  }
  return ctx;
}
