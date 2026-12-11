import "server-only";

// Every server action is built with clinicAction(), adminAction() or platformAction().
// The wrapper, not each action, guarantees:
//   1. a live, re-validated session (suspension / deactivation apply instantly)
//   2. the required permission and module, with refusals audited as critical
//   3. validated input (zod), and errors that never leak internals
// Next.js documents that proxy-level checks do not cover Server Functions,
// so this is the authoritative check.
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { fail, formDataToObject, fromZodError, ok, type ActionResult } from "@/lib/action-result";
import { AppError, errorToResult } from "@/lib/errors";
import { organizations } from "@/lib/db/schema";
import { withClinic, withOrg, withPlatform, type Tx } from "@/lib/db";
import { recordAudit, recordOrgAudit, recordPlatformAudit, type ClinicAuditEvent, type OrgAuditEvent, type PlatformAuditEvent } from "@/lib/audit";
import { getAdminSession, type AdminContext } from "@/lib/auth/admin-session";
import { getRequestMeta, type RequestMeta } from "@/lib/request";
import type { ModuleKey } from "@/lib/access/modules";
import type { Permission } from "@/lib/access/permissions";
import { can, getClinicSession, recordDenied, type ClinicContext } from "@/lib/auth/clinic-session";
import { getOperatorSession, type OperatorContext, type OperatorRole } from "@/lib/auth/platform-session";

type RawInput = FormData | Record<string, unknown> | undefined;

function parseInput<S extends z.ZodType>(schema: S, raw: RawInput) {
  const value = raw instanceof FormData ? formDataToObject(raw) : (raw ?? {});
  return schema.safeParse(value);
}

/** Shown when NuvaLyf has put the organisation in read-only mode (before a suspension). */
export const READ_ONLY_MESSAGE =
  "Your organisation's account is read-only: you can view and export, but not change anything. Ask your organisation's owner to contact NuvaLyf.";

/**
 * Refuses a change while the organisation is read-only. Runs inside the
 * action's own transaction scope, after input validation. Signing in, changing
 * a password and two-step setup stay open (they use allowPending*), as does
 * any action marked allowReadOnly.
 */
async function assertWritable(tx: Tx, organizationId: string) {
  const [org] = await tx.select({ readOnly: organizations.readOnly }).from(organizations).where(eq(organizations.id, organizationId)).limit(1);
  if (org?.readOnly) throw new AppError(READ_ONLY_MESSAGE);
}

// ---------------------------------------------------------------------------
// Clinic actions
// ---------------------------------------------------------------------------

export type ClinicActionContext = {
  session: ClinicContext;
  meta: RequestMeta;
  /** Runs `fn` in a transaction scoped (RLS) to the session's clinic. */
  db: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
  /** Records an audit event for this user inside `tx`. */
  audit: (tx: Tx, event: Omit<ClinicAuditEvent, "clinicId" | "actorUserId" | "meta">) => Promise<void>;
};

type ClinicActionConfig<S extends z.ZodType> = {
  /** Stable name used in audit records and the permission matrix. */
  name: string;
  /** All listed permissions are required. `null` = any signed-in user. */
  permission: Permission | readonly Permission[] | null;
  module?: ModuleKey;
  schema: S;
  allowPendingPasswordChange?: boolean;
  /** Two-step setup itself must work while setup is pending. */
  allowPendingMfa?: boolean;
  /** Confirming the email address must work while it is pending. */
  allowPendingEmail?: boolean;
  /** Still allowed while NuvaLyf has made the organisation read-only (reads, exports). */
  allowReadOnly?: boolean;
};

export type ActionMeta = {
  kind: "clinic" | "admin" | "platform";
  ownerOnly?: boolean;
  name: string;
  permission?: Permission | readonly Permission[] | null;
  module?: ModuleKey;
  role?: OperatorRole;
};

export function clinicAction<S extends z.ZodType, R>(
  config: ClinicActionConfig<S>,
  handler: (ctx: ClinicActionContext, input: z.output<S>) => Promise<R>,
) {
  const action = async (raw?: RawInput): Promise<ActionResult<R>> => {
    const state = await getClinicSession();
    if (state.status !== "ok") return fail("Your session has ended. Please sign in again.");
    const session = state.ctx;

    if (session.mustChangePassword && !config.allowPendingPasswordChange) {
      return fail("Please change your password before continuing.");
    }
    if (session.mustVerifyEmail && !config.allowPendingEmail && !config.allowPendingPasswordChange) {
      return fail("Confirm your email address before continuing.");
    }
    if (session.mustEnrollMfa && !config.allowPendingMfa && !config.allowPendingPasswordChange && !config.allowPendingEmail) {
      return fail("Set up two-step sign-in before continuing.");
    }
    if (config.module && !session.modules.has(config.module)) {
      return fail("This feature is not included in your plan.");
    }
    if (config.permission && !can(session, config.permission)) {
      await recordDenied(session, "ACTION_DENIED", { action: config.name, required: config.permission });
      return fail("You don't have permission to do that.");
    }

    const parsed = parseInput(config.schema, raw);
    if (!parsed.success) return fromZodError(parsed.error);

    const meta = await getRequestMeta();
    const scope = { clinicId: session.clinicId, userId: session.userId };
    const checkWritable = !config.allowReadOnly && !config.allowPendingPasswordChange && !config.allowPendingMfa && !config.allowPendingEmail;

    try {
      if (checkWritable) await withClinic(scope, (tx) => assertWritable(tx, session.organizationId));
      const data = await handler(
        {
          session,
          meta,
          db: (fn) => withClinic(scope, fn),
          audit: (tx, event) =>
            recordAudit(tx, { ...event, clinicId: session.clinicId, actorUserId: session.userId, meta }),
        },
        parsed.data,
      );
      return ok(data);
    } catch (error) {
      return errorToResult(error);
    }
  };

  const meta: ActionMeta = { kind: "clinic", name: config.name, permission: config.permission, module: config.module };
  return Object.assign(action, { meta });
}

// ---------------------------------------------------------------------------
// Admin panel actions (the client's head office, across clubs)
// ---------------------------------------------------------------------------

export type AdminActionContext = {
  admin: AdminContext;
  meta: RequestMeta;
  /**
   * Runs `fn` in one transaction scoped to the admin's organisation. Call
   * `enterClub(id)` before touching a club's tables; switching clubs inside
   * the same transaction keeps a change to several clubs all-or-nothing.
   */
  db: <T>(fn: (tx: Tx, enterClub: (clinicId: string) => Promise<void>) => Promise<T>) => Promise<T>;
  /** Organisation audit record (org.audit_events). */
  audit: (tx: Tx, event: Omit<OrgAuditEvent, "organizationId" | "adminId" | "meta">) => Promise<void>;
  /** Club audit record, written as the admin (call after enterClub). */
  clubAudit: (tx: Tx, clinicId: string, event: Omit<ClinicAuditEvent, "clinicId" | "actorUserId" | "actorType" | "meta">) => Promise<void>;
};

type AdminActionConfig<S extends z.ZodType> = {
  name: string;
  /** Only the organisation's owner admin. */
  ownerOnly?: boolean;
  module?: ModuleKey;
  schema: S;
  allowPendingPasswordChange?: boolean;
  /** Still allowed while NuvaLyf has made the organisation read-only (reads, exports, own account). */
  allowReadOnly?: boolean;
};

export function adminAction<S extends z.ZodType, R>(
  config: AdminActionConfig<S>,
  handler: (ctx: AdminActionContext, input: z.output<S>) => Promise<R>,
) {
  const action = async (raw?: RawInput): Promise<ActionResult<R>> => {
    const state = await getAdminSession();
    if (state.status !== "ok") return fail("Your session has ended. Please sign in again.");
    const admin = state.ctx;
    const meta = await getRequestMeta();
    const scope = { organizationId: admin.organizationId, adminId: admin.id };

    if (admin.mustChangePassword && !config.allowPendingPasswordChange) {
      return fail("Please change your password before continuing.");
    }
    if (config.module && !admin.modules.has(config.module)) {
      return fail("This feature is not included in your plan.");
    }
    if (config.ownerOnly && !admin.isOwner) {
      await withOrg(scope, (tx) =>
        recordOrgAudit(tx, { organizationId: admin.organizationId, adminId: admin.id, action: "ACTION_DENIED", outcome: "denied", details: { action: config.name }, meta }),
      );
      return fail("Only the organisation owner can do that.");
    }

    const parsed = parseInput(config.schema, raw);
    if (!parsed.success) return fromZodError(parsed.error);

    try {
      if (!config.allowReadOnly && !config.allowPendingPasswordChange) await withOrg(scope, (tx) => assertWritable(tx, admin.organizationId));
      const data = await handler(
        {
          admin,
          meta,
          db: (fn) => withOrg(scope, fn),
          audit: (tx, event) => recordOrgAudit(tx, { ...event, organizationId: admin.organizationId, adminId: admin.id, meta }),
          clubAudit: (tx, clinicId, event) => recordAudit(tx, { ...event, clinicId, actorType: "admin", actorUserId: admin.id, meta }),
        },
        parsed.data,
      );
      return ok(data);
    } catch (error) {
      return errorToResult(error);
    }
  };

  const meta: ActionMeta = { kind: "admin", name: config.name, ownerOnly: config.ownerOnly, module: config.module };
  return Object.assign(action, { meta });
}

// ---------------------------------------------------------------------------
// Platform (operations console) actions
// ---------------------------------------------------------------------------

export type PlatformActionContext = {
  operator: OperatorContext;
  meta: RequestMeta;
  /** Runs `fn` in a platform-role transaction. */
  db: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
  audit: (tx: Tx, event: Omit<PlatformAuditEvent, "operatorId" | "meta">) => Promise<void>;
};

type PlatformActionConfig<S extends z.ZodType> = {
  name: string;
  /** Restrict to Platform Admins; default allows any active operator. */
  role?: OperatorRole;
  schema: S;
  allowPendingPasswordChange?: boolean;
  allowPendingMfa?: boolean;
  allowPendingEmail?: boolean;
};

export function platformAction<S extends z.ZodType, R>(
  config: PlatformActionConfig<S>,
  handler: (ctx: PlatformActionContext, input: z.output<S>) => Promise<R>,
) {
  const action = async (raw?: RawInput): Promise<ActionResult<R>> => {
    const state = await getOperatorSession();
    if (state.status !== "ok") return fail("Your console session has ended. Please sign in again.");
    const operator = state.ctx;
    const meta = await getRequestMeta();

    if (operator.mustChangePassword && !config.allowPendingPasswordChange) {
      return fail("Please change your password before continuing.");
    }
    if (operator.mustVerifyEmail && !config.allowPendingEmail && !config.allowPendingPasswordChange) {
      return fail("Confirm your email address before continuing.");
    }
    if (operator.mustEnrollMfa && !config.allowPendingMfa && !config.allowPendingPasswordChange && !config.allowPendingEmail) {
      return fail("Set up two-step sign-in before continuing.");
    }
    if (config.role === "platform_admin" && operator.role !== "platform_admin") {
      await withPlatform((db) =>
        recordPlatformAudit(db, {
          operatorId: operator.id,
          action: "ACTION_DENIED",
          outcome: "denied",
          details: { action: config.name },
          meta,
        }),
      );
      return fail("Only a Platform Admin can do that.");
    }

    const parsed = parseInput(config.schema, raw);
    if (!parsed.success) return fromZodError(parsed.error);

    try {
      const data = await handler(
        {
          operator,
          meta,
          db: (fn) => withPlatform((pool) => pool.transaction(fn)),
          audit: (db, event) => recordPlatformAudit(db, { ...event, operatorId: operator.id, meta }),
        },
        parsed.data,
      );
      return ok(data);
    } catch (error) {
      return errorToResult(error);
    }
  };

  const meta: ActionMeta = { kind: "platform", name: config.name, role: config.role };
  return Object.assign(action, { meta });
}
