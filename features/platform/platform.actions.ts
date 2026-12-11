"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { AuthError, CredentialsSignin } from "next-auth";
import { platformSignIn, platformSignOut, updatePlatformSession } from "@/lib/auth/platform-auth";
import { sessionProof } from "@/lib/auth/session-proof";
import { rateLimit } from "@/lib/rate-limit";
import { platformAction } from "@/lib/auth/actions";
import { fail, ok, type ActionResult } from "@/lib/action-result";
import { isProvisionerConfigured, withPlatform, withProvisioner } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { OPERATOR_PASSWORD_MIN } from "@/lib/auth/passwords";
import {
  checkbox,
  clinicCodeField,
  emailField,
  idField,
  optionalEmail,
  optionalInt,
  optionalPhone,
  optionalText,
  passwordChangeSchema,
  requiredText,
  stringList,
  timezoneField,
} from "@/lib/validation";
import { eq } from "drizzle-orm";
import { organizationUsage, organizations, plans } from "@/lib/db/schema";
import { recordPlatformAudit } from "@/lib/audit";
import { appUrl } from "@/lib/app-url";
import { emailEnabled } from "@/lib/email/config";
import { sendEmail } from "@/lib/email/mailer";
import { addDaysToDateString, isValidDateString, todayInTimeZone } from "@/lib/time";
import { activeAdminCounts, addOwnerAdmin, appointOwner, changeAdminEmail, listOrgAdmins, onboardOrganization, rescueOrgAdmin } from "./onboarding.service";
import { beginOperatorMfaSetup, finishOperatorMfaSetup, newOperatorRecoveryCodes, resetOperatorMfa, turnOffOperatorMfa } from "./operator-mfa.service";
import { confirmOperatorEmailCode, sendOperatorEmailCode } from "./operator-email.service";
import { recordOrganizationPayment, setClubStatus, setOrganizationPlan, setOrganizationStatus, updateOrganizationAccount, updateOrganizationContact } from "./organizations.service";
import { clonePlan, createPlan, updatePlan } from "./plans.service";
import { adminInviteEmail } from "./invite-email";
import { supportContact } from "./support-contact";
import { PAYMENT_METHODS, type OrgPaymentMethod } from "./subscription-rules";
import { setClinicSeatLimits, type ClinicSeatInput, type PlanSeatLimits } from "./seats.service";
import { MAX_SEATS, roleName, SEAT_ROLE_KEYS } from "@/lib/access/seats";
import type { SystemRoleKey } from "@/lib/access/roles";
import {
  changeOperatorPassword,
  createOperator,
  resetOperatorPassword,
  updateOperator,
} from "./operators.service";

const PROVISIONER_OFF =
  "Onboarding and admin rescue are switched off: PROVISIONER_DATABASE_URL is not configured on this server.";

const dateField = (label: string) => z.string({ message: `Enter the ${label}` }).trim().refine(isValidDateString, `Enter a valid ${label}`);
const optionalDate = z
  .union([z.literal(""), z.string().trim().refine(isValidDateString, "Enter a valid date")])
  .optional()
  .transform((v) => (v ? v : null));
const moneyField = z.string({ message: "Enter the amount" }).trim().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter an amount like 4999 or 4999.50");
const billingCycleField = z
  .union([z.literal(""), z.enum(["monthly", "quarterly", "yearly"])])
  .optional()
  .transform((v) => (v ? v : null));

/**
 * Active admin users of each organisation. The console role cannot read admin
 * accounts, so this goes through the provisioner; without it, the usage
 * view's count of every admin account (disabled ones too) stands in.
 */
async function adminCountsFor(organizationIds: string[]): Promise<Map<string, number>> {
  if (organizationIds.length === 0) return new Map();
  if (isProvisionerConfigured()) return withProvisioner((tx) => activeAdminCounts(tx, organizationIds));
  const rows = await withPlatform((db) => db.select({ id: organizationUsage.organizationId, n: organizationUsage.adminsTotal }).from(organizationUsage));
  const wanted = new Set(organizationIds);
  return new Map(rows.filter((r) => wanted.has(r.id)).map((r) => [r.id, r.n]));
}

/** Sends the owner the sign-in address (never the password). False when email is off or sending failed. */
async function sendInvite(input: { to: string; name: string; organizationName: string; operatorId: string; organizationId: string }): Promise<boolean> {
  if (!emailEnabled()) return false;
  const signInUrl = await appUrl("/admin/login");
  try {
    await sendEmail({ to: input.to, ...adminInviteEmail({ name: input.name, email: input.to, organizationName: input.organizationName, signInUrl, support: supportContact() }) });
  } catch {
    return false;
  }
  await withPlatform((db) => recordPlatformAudit(db, { operatorId: input.operatorId, action: "ADMIN_INVITE_SENT", targetType: "organization", targetId: input.organizationId, details: { email: input.to } }));
  return true;
}

// ---------------------------------------------------------------------------
// Sign in / out
// ---------------------------------------------------------------------------

const signInSchema = z.object({
  email: z.string().trim().min(1, "Enter your email"),
  password: z.string().min(1, "Enter your password"),
  // Without these the two-step code never reached Auth.js, so an operator with
  // two-step on could not sign in.
  code: z.string().trim().max(20).optional(),
  remember: z.literal("on").optional(),
});

export async function operatorSignInAction(formData: FormData): Promise<ActionResult> {
  const parsed = signInSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail("Enter your email and password.");

  try {
    await platformSignIn("operator", { ...parsed.data, redirect: false });
  } catch (error) {
    if (error instanceof CredentialsSignin) {
      if (error.code === "mfa_required") return fail("Enter the 6-digit code from your authenticator app.", { code: "Enter the 6-digit code from your authenticator app." });
      if (error.code === "mfa_invalid") return fail("That code is not right. Enter the newest code, or one of your recovery codes.", { code: "That code is not right." });
      if (error.code === "rate_limited") return fail("Too many attempts. Wait 15 minutes and try again.");
      if (error.code === "account_disabled") return fail("This operator account is disabled.");
      return fail("Incorrect email or password.");
    }
    if (error instanceof AuthError) return fail("Incorrect email or password.");
    throw error;
  }
  return ok();
}

export async function operatorSignOutAction() {
  await platformSignOut({ redirect: false });
  redirect("/platform/login");
}

export const changeOperatorPasswordAction = platformAction(
  {
    name: "platform.changeOwnPassword",
    schema: passwordChangeSchema(OPERATOR_PASSWORD_MIN),
    allowPendingPasswordChange: true,
  },
  async ({ operator, db, audit }, input) => {
    // Counted outside the transaction: a wrong password rolls that back.
    const { allowed } = await withPlatform((conn) => rateLimit(conn, `password-change:operator:${operator.id}`, { limit: 5, windowMs: 15 * 60_000 }));
    if (!allowed) throw new AppError("Too many attempts. Wait 15 minutes and try again.");
    const sessionVersion = await db((d) =>
      changeOperatorPassword(d, { id: operator.id, currentPassword: input.currentPassword, newPassword: input.newPassword }),
    );
    await db((d) => audit(d, { action: "OPERATOR_PASSWORD_CHANGED", targetType: "operator", targetId: operator.id }));
    // Other sessions end; this one continues on the new version.
    await updatePlatformSession({ sv: sessionVersion, proof: sessionProof(process.env.PLATFORM_AUTH_SECRET, operator.id, sessionVersion) });
  },
);

// ---------------------------------------------------------------------------
// Organisations and clubs. Onboarding, suspension, plan changes and rescue are
// for Platform Admins only; operators can read and edit contact details.
// ---------------------------------------------------------------------------

const clubLine = z.object({ name: requiredText(200, "Club name"), code: clinicCodeField, city: optionalText(100) });

const onboardSchema = z.object({
  name: requiredText(200, "Organisation name"),
  code: clinicCodeField,
  planId: z.uuid("Choose a plan"),
  timezone: timezoneField,
  trialDays: optionalInt(0, 365, "Trial days"),
  contactName: optionalText(200),
  contactEmail: optionalEmail,
  contactPhone: optionalPhone,
  ownerName: requiredText(200, "Owner name"),
  ownerEmail: emailField,
  club1Name: requiredText(200, "First club name"),
  club1Code: clinicCodeField,
  club1City: optionalText(100),
  club2Name: optionalText(200),
  club2Code: z.union([z.literal(""), clinicCodeField]).optional(),
  club2City: optionalText(100),
});

export const onboardOrganizationAction = platformAction(
  { name: "platform.onboardOrganization", role: "platform_admin", schema: onboardSchema },
  async ({ operator, meta }, input) => {
    if (!isProvisionerConfigured()) throw new AppError(PROVISIONER_OFF);
    const clubs = [clubLine.parse({ name: input.club1Name, code: input.club1Code, city: input.club1City })];
    if (input.club2Name || input.club2Code) {
      const second = clubLine.safeParse({ name: input.club2Name, code: input.club2Code, city: input.club2City });
      if (!second.success) throw new AppError("Second club: give both a name and a code, or leave both blank.");
      if (second.data.code === clubs[0].code) throw new AppError("The two clubs need different codes.");
      clubs.push(second.data);
    }
    const trialEndsOn = input.trialDays ? addDaysToDateString(todayInTimeZone(input.timezone), input.trialDays) : null;
    const created = await withProvisioner(async (tx) => {
      const [plan] = await tx.select({ maxClubs: plans.maxClubs, isActive: plans.isActive }).from(plans).where(eq(plans.id, input.planId));
      if (!plan || !plan.isActive) throw new AppError("Choose an active plan.", { planId: "Choose an active plan" });
      if (plan.maxClubs !== null && clubs.length > plan.maxClubs) throw new AppError(`That plan allows ${plan.maxClubs} club(s).`);
      return onboardOrganization(
        tx,
        {
          name: input.name,
          code: input.code,
          planId: input.planId,
          timezone: input.timezone,
          trialEndsOn,
          contactName: input.contactName,
          contactEmail: input.contactEmail,
          contactPhone: input.contactPhone,
          owner: { name: input.ownerName, email: input.ownerEmail },
          clubs,
        },
        operator.id,
        meta,
      );
    });
    const invited = await sendInvite({ to: created.ownerEmail, name: input.ownerName, organizationName: input.name, operatorId: operator.id, organizationId: created.organizationId });
    return { ...created, adminUrl: await appUrl("/admin/login"), invited, trialEndsOn };
  },
);

/** Emails an admin the sign-in address again (never a password). */
export const sendAdminInviteAction = platformAction(
  { name: "platform.sendAdminInvite", role: "platform_admin", schema: z.object({ organizationId: idField, adminId: idField }) },
  async ({ operator }, input) => {
    if (!isProvisionerConfigured()) throw new AppError(PROVISIONER_OFF);
    if (!emailEnabled()) throw new AppError("Email is not set up on this server. Give the admin the address by phone or message.");
    const target = (await withProvisioner((tx) => listOrgAdmins(tx, input.organizationId))).find((a) => a.id === input.adminId);
    if (!target) throw new AppError("That account is not an admin of this organisation.");
    if (target.status !== "active") throw new AppError("This account is disabled. Rescue it first.");
    const [org] = await withPlatform((db) => db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, input.organizationId)).limit(1));
    if (!org) throw new AppError("Organisation not found.");
    const sent = await sendInvite({ to: target.email, name: target.name, organizationName: org.name, operatorId: operator.id, organizationId: input.organizationId });
    if (!sent) throw new AppError("The email could not be sent. Try again in a few minutes.");
    return { email: target.email };
  },
);

export const setOrganizationStatusAction = platformAction(
  {
    name: "platform.setOrganizationStatus",
    role: "platform_admin",
    schema: z.object({ organizationId: idField, status: z.enum(["active", "suspended"]), reason: optionalText(500) }),
  },
  async ({ db, audit }, input) => {
    if (input.status === "suspended" && !input.reason) {
      throw new AppError("Give a reason for the suspension; it is recorded in the audit trail.");
    }
    await db(async (d) => {
      const org = await setOrganizationStatus(d, input);
      await audit(d, {
        action: input.status === "suspended" ? "ORGANISATION_SUSPENDED" : "ORGANISATION_RESTORED",
        targetType: "organization",
        targetId: org.id,
        details: { code: org.code, reason: input.reason },
      });
    });
  },
);

export const setOrganizationPlanAction = platformAction(
  { name: "platform.setOrganizationPlan", role: "platform_admin", schema: z.object({ organizationId: idField, planId: z.uuid("Choose a plan") }) },
  async ({ db, audit }, input) => {
    const activeAdmins = (await adminCountsFor([input.organizationId])).get(input.organizationId) ?? 0;
    await db(async (d) => {
      const change = await setOrganizationPlan(d, { ...input, activeAdmins });
      if (change.from.id === change.to.id) return;
      await audit(d, {
        action: "ORGANISATION_PLAN_CHANGED",
        targetType: "organization",
        targetId: input.organizationId,
        details: { fromPlanId: change.from.id, fromPlan: change.from.name, toPlanId: change.to.id, toPlan: change.to.name },
      });
    });
  },
);

/** Notice to the organisation's admins, read-only mode, time zone and trial end. */
export const updateOrganizationAccountAction = platformAction(
  {
    name: "platform.updateOrganizationAccount",
    role: "platform_admin",
    schema: z.object({
      organizationId: idField,
      notice: optionalText(1000),
      readOnly: checkbox,
      timezone: timezoneField,
      trialEndsOn: optionalDate,
    }),
  },
  async ({ db, audit }, input) =>
    db(async (d) => {
      const { changes } = await updateOrganizationAccount(d, {
        organizationId: input.organizationId,
        notice: input.notice || null,
        readOnly: input.readOnly,
        timezone: input.timezone,
        trialEndsOn: input.trialEndsOn,
      });
      if (changes.length === 0) return { changed: 0 };
      const readOnlyChange = changes.find((c) => c.key === "readOnly");
      await audit(d, {
        action: readOnlyChange ? (input.readOnly ? "ORGANISATION_READ_ONLY_ON" : "ORGANISATION_READ_ONLY_OFF") : "ORGANISATION_ACCOUNT_UPDATED",
        targetType: "organization",
        targetId: input.organizationId,
        details: { changes },
      });
      return { changed: changes.length };
    }),
);

/** A payment from the organisation to NuvaLyf; moves its paid-up date forward. */
export const recordOrganizationPaymentAction = platformAction(
  {
    name: "platform.recordOrganizationPayment",
    role: "platform_admin",
    schema: z.object({
      organizationId: idField,
      amount: moneyField,
      periodFrom: dateField("first day"),
      periodTo: dateField("last day"),
      method: z.enum(PAYMENT_METHODS.map((m) => m.value) as [OrgPaymentMethod, ...OrgPaymentMethod[]], { message: "Choose how it was paid" }),
      reference: optionalText(120),
      note: optionalText(300),
      liftReadOnly: checkbox,
    }),
  },
  async ({ operator, db, audit }, input) => {
    if (Number(input.amount) <= 0) throw new AppError("Enter an amount above zero.", { amount: "Above zero" });
    return db(async (d) => {
      const result = await recordOrganizationPayment(d, { ...input, recordedBy: operator.id });
      await audit(d, {
        action: "ORGANISATION_PAYMENT_RECORDED",
        targetType: "organization",
        targetId: input.organizationId,
        details: { paymentId: result.paymentId, amount: input.amount, periodFrom: input.periodFrom, periodTo: input.periodTo, method: input.method, reference: input.reference, paidUntilBefore: result.paidUntilBefore, paidUntil: result.paidUntil },
      });
      if (result.readOnlyLifted) {
        await audit(d, { action: "ORGANISATION_READ_ONLY_OFF", targetType: "organization", targetId: input.organizationId, details: { reason: "payment recorded" } });
      }
      return { paidUntil: result.paidUntil };
    });
  },
);

export const updateOrganizationContactAction = platformAction(
  {
    name: "platform.updateOrganizationContact",
    schema: z.object({
      organizationId: idField,
      name: requiredText(200, "Organisation name"),
      contactName: optionalText(200),
      contactEmail: optionalEmail,
      contactPhone: optionalPhone,
    }),
  },
  async ({ db, audit }, input) => {
    await db(async (d) => {
      await updateOrganizationContact(d, input);
      await audit(d, { action: "ORGANISATION_UPDATED", targetType: "organization", targetId: input.organizationId });
    });
  },
);

export const setClubStatusAction = platformAction(
  {
    name: "platform.setClubStatus",
    role: "platform_admin",
    schema: z.object({ clinicId: idField, status: z.enum(["active", "suspended"]), reason: optionalText(500) }),
  },
  async ({ db, audit }, input) => {
    if (input.status === "suspended" && !input.reason) {
      throw new AppError("Give a reason for the suspension; it is recorded in the audit trail.");
    }
    await db(async (d) => {
      const club = await setClubStatus(d, input);
      await audit(d, {
        action: input.status === "suspended" ? "CLUB_SUSPENDED" : "CLUB_RESTORED",
        targetType: "club",
        targetId: club.id,
        details: { code: club.code, organizationId: club.organizationId, reason: input.reason },
      });
    });
  },
);

/** A new owner admin for an organisation whose owner left. */
export const addOwnerAdminAction = platformAction(
  {
    name: "platform.addOwnerAdmin",
    role: "platform_admin",
    schema: z.object({ organizationId: idField, name: requiredText(200, "Name"), email: emailField }),
  },
  async ({ operator, meta }, input) => {
    if (!isProvisionerConfigured()) throw new AppError(PROVISIONER_OFF);
    const [org] = await withPlatform((db) =>
      db.select({ name: organizations.name, maxAdmins: plans.maxAdmins }).from(organizations).leftJoin(plans, eq(plans.id, organizations.planId)).where(eq(organizations.id, input.organizationId)).limit(1),
    );
    if (!org) throw new AppError("Organisation not found.");
    const created = await withProvisioner((tx) => addOwnerAdmin(tx, { ...input, maxAdmins: org.maxAdmins }, operator.id, meta));
    const invited = await sendInvite({ to: created.email, name: input.name, organizationName: org.name, operatorId: operator.id, organizationId: input.organizationId });
    return { ...created, invited };
  },
);

/** Corrects an admin's sign-in email. */
export const changeAdminEmailAction = platformAction(
  { name: "platform.changeAdminEmail", role: "platform_admin", schema: z.object({ organizationId: idField, adminId: idField, email: emailField }) },
  async ({ operator, meta }, input) => {
    if (!isProvisionerConfigured()) throw new AppError(PROVISIONER_OFF);
    return withProvisioner((tx) => changeAdminEmail(tx, input, operator.id, meta));
  },
);

/** Makes an admin an owner, optionally removing owner rights from the others. */
export const appointOwnerAction = platformAction(
  { name: "platform.appointOwner", role: "platform_admin", schema: z.object({ organizationId: idField, adminId: idField, demoteOthers: checkbox }) },
  async ({ operator, meta }, input) => {
    if (!isProvisionerConfigured()) throw new AppError(PROVISIONER_OFF);
    return withProvisioner((tx) => appointOwner(tx, input, operator.id, meta));
  },
);

export const rescueOrgAdminAction = platformAction(
  {
    name: "platform.rescueOrgAdmin",
    role: "platform_admin",
    schema: z.object({ organizationId: idField, adminId: idField }),
  },
  async ({ operator, meta }, input) => {
    if (!isProvisionerConfigured()) throw new AppError(PROVISIONER_OFF);
    return withProvisioner((tx) => rescueOrgAdmin(tx, input, operator.id, meta));
  },
);

// ---------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------

// One field per role, "seat_doctor" and so on: blank for no limit.
const seatCount = (role: string, min: number) =>
  z
    .union([z.literal(""), z.coerce.number({ message: `Enter a number for ${roleName(role)}` }).int(`Whole numbers only for ${roleName(role)}`).min(min, min === 1 ? `A club needs at least 1 ${roleName(role)}` : "Cannot be negative").max(MAX_SEATS)])
    .optional()
    .transform((v) => (v === "" || v === undefined ? undefined : v));
type SeatCount = ReturnType<typeof seatCount>;
const seatFields = Object.fromEntries(SEAT_ROLE_KEYS.map((key) => [`seat_${key}`, seatCount(key, 0)])) as { [K in `seat_${SystemRoleKey}`]: SeatCount };
const clinicSeatFields = Object.fromEntries(
  SEAT_ROLE_KEYS.flatMap((key) => [
    [`mode_${key}`, z.enum(["plan", "custom", "unlimited"]).default("plan")],
    [`max_${key}`, seatCount(key, 0)],
  ]),
) as { [K in `mode_${SystemRoleKey}`]: z.ZodDefault<z.ZodEnum<{ plan: "plan"; custom: "custom"; unlimited: "unlimited" }>> } & { [K in `max_${SystemRoleKey}`]: SeatCount };
const toSeatLimits = (input: object): PlanSeatLimits =>
  Object.fromEntries(SEAT_ROLE_KEYS.flatMap((key) => {
    const v = (input as Record<string, unknown>)[`seat_${key}`];
    return typeof v === "number" ? [[key, v]] : [];
  }));

const planSchema = z.object({
  name: requiredText(100, "Plan name"),
  description: optionalText(500),
  maxClubs: optionalInt(1, 10000, "Maximum clubs"),
  maxAdmins: optionalInt(1, 10000, "Maximum admin users"),
  price: z
    .union([z.literal(""), moneyField])
    .optional()
    .transform((v) => (v ? v : null)),
  billingCycle: billingCycleField,
  modules: stringList,
  ...seatFields,
});

export const createPlanAction = platformAction(
  { name: "platform.createPlan", role: "platform_admin", schema: planSchema },
  async ({ db, audit }, input) => {
    await db(async (d) => {
      const seatLimits = toSeatLimits(input);
      const plan = await createPlan(d, {
        name: input.name,
        description: input.description,
        maxClubs: input.maxClubs,
        maxAdmins: input.maxAdmins,
        price: input.price,
        billingCycle: input.billingCycle,
        modules: input.modules,
        seatLimits,
      });
      await audit(d, {
        action: "PLAN_CREATED",
        targetType: "plan",
        targetId: plan.id,
        details: { modules: input.modules, seatLimits, maxClubs: input.maxClubs, maxAdmins: input.maxAdmins, price: input.price, billingCycle: input.billingCycle },
      });
    });
  },
);

/** A copy of a plan under a new name. */
export const clonePlanAction = platformAction(
  { name: "platform.clonePlan", role: "platform_admin", schema: z.object({ id: idField, name: requiredText(100, "Plan name") }) },
  async ({ db, audit }, input) =>
    db(async (d) => {
      const plan = await clonePlan(d, input);
      await audit(d, { action: "PLAN_CLONED", targetType: "plan", targetId: plan.id, details: { from: input.id, name: input.name } });
      return { id: plan.id };
    }),
);

export const updatePlanAction = platformAction(
  {
    name: "platform.updatePlan",
    role: "platform_admin",
    schema: planSchema.extend({ id: idField, isActive: checkbox }),
  },
  async ({ db, audit }, input) => {
    // Only needed when a limit is set: organisations already over it refuse the save.
    const onPlan =
      input.maxAdmins !== null
        ? (await withPlatform((p) => p.select({ id: organizations.id }).from(organizations).where(eq(organizations.planId, input.id)))).map((o) => o.id)
        : [];
    const activeAdmins = await adminCountsFor(onPlan);
    await db(async (d) => {
      const seatLimits = toSeatLimits(input);
      await updatePlan(
        d,
        {
          id: input.id,
          name: input.name,
          description: input.description,
          maxClubs: input.maxClubs,
          maxAdmins: input.maxAdmins,
          price: input.price,
          billingCycle: input.billingCycle,
          modules: input.modules,
          isActive: input.isActive,
          seatLimits,
        },
        activeAdmins,
      );
      await audit(d, {
        action: "PLAN_UPDATED",
        targetType: "plan",
        targetId: input.id,
        details: { modules: input.modules, isActive: input.isActive, seatLimits, maxClubs: input.maxClubs, maxAdmins: input.maxAdmins, price: input.price, billingCycle: input.billingCycle },
      });
    });
  },
);

/** A club's own account limits, e.g. after it buys 2 more reception accounts. */
export const setClinicSeatLimitsAction = platformAction(
  {
    name: "platform.setClinicSeatLimits",
    role: "platform_admin",
    schema: z.object({
      clinicId: idField,
      note: optionalText(300),
      ...clinicSeatFields,
    }),
  },
  async ({ db, audit, operator }, input) => {
    const values = input as Record<string, unknown>;
    const limits: ClinicSeatInput = Object.fromEntries(
      SEAT_ROLE_KEYS.map((key) => [key, { mode: values[`mode_${key}`] as "plan" | "custom" | "unlimited", max: values[`max_${key}`] as number | undefined }]),
    );
    return db(async (d) => {
      const changes = await setClinicSeatLimits(d, input.clinicId, limits, operator.id);
      if (changes.length > 0) {
        await audit(d, { action: "CLUB_SEATS_CHANGED", targetType: "club", targetId: input.clinicId, details: { changes, note: input.note } });
      }
      return { changed: changes.length };
    });
  },
);

// ---------------------------------------------------------------------------
// Operators (Platform Admin only)
// ---------------------------------------------------------------------------

export const createOperatorAction = platformAction(
  {
    name: "platform.createOperator",
    role: "platform_admin",
    schema: z.object({
      name: requiredText(200, "Name"),
      email: emailField,
      role: z.enum(["platform_admin", "operator"]),
    }),
  },
  async ({ operator, db, audit }, input) => {
    return db(async (d) => {
      const created = await createOperator(d, { ...input, createdBy: operator.id });
      await audit(d, {
        action: "OPERATOR_CREATED",
        targetType: "operator",
        targetId: created.id,
        details: { email: input.email, role: input.role },
      });
      return { email: input.email, oneTimePassword: created.oneTimePassword };
    });
  },
);

export const updateOperatorAction = platformAction(
  {
    name: "platform.updateOperator",
    role: "platform_admin",
    schema: z.object({
      id: idField,
      role: z.enum(["platform_admin", "operator"]),
      status: z.enum(["active", "disabled"]),
    }),
  },
  async ({ operator, db, audit }, input) => {
    await db(async (d) => {
      await updateOperator(d, { ...input, actorId: operator.id });
      await audit(d, { action: "OPERATOR_UPDATED", targetType: "operator", targetId: input.id, details: input });
    });
  },
);

const codeField = z.object({ code: z.string({ message: "Enter the code" }).trim().min(6, "Enter the 6-digit code").max(20) });

export const beginOperatorMfaSetupAction = platformAction(
  { name: "platform.beginTwoStep", schema: z.object({}), allowPendingMfa: true },
  async ({ operator, db }) => db((d) => beginOperatorMfaSetup(d, operator.id)),
);

export const finishOperatorMfaSetupAction = platformAction(
  { name: "platform.finishTwoStep", schema: codeField, allowPendingMfa: true },
  async ({ operator, db, audit }, input) =>
    db(async (d) => {
      const result = await finishOperatorMfaSetup(d, operator.id, input.code);
      await audit(d, { action: "MFA_ENABLED", targetType: "operator", targetId: operator.id });
      return result;
    }),
);

export const newOperatorRecoveryCodesAction = platformAction(
  { name: "platform.newRecoveryCodes", schema: codeField },
  async ({ operator, db, audit }, input) =>
    db(async (d) => {
      const result = await newOperatorRecoveryCodes(d, operator.id, input.code);
      await audit(d, { action: "MFA_RECOVERY_CODES_RENEWED", targetType: "operator", targetId: operator.id });
      return result;
    }),
);

export const sendOperatorEmailCodeAction = platformAction(
  { name: "platform.sendEmailCode", schema: z.object({}), allowPendingEmail: true },
  async ({ operator, db, audit }) =>
    db(async (d) => {
      const result = await sendOperatorEmailCode(d, operator.id);
      if (result.status === "sent") await audit(d, { action: "EMAIL_CODE_SENT", targetType: "operator", targetId: operator.id });
      return result;
    }),
);

export const confirmOperatorEmailCodeAction = platformAction(
  { name: "platform.confirmEmail", schema: codeField, allowPendingEmail: true },
  async ({ operator, db, audit }, input) =>
    db(async (d) => {
      const result = await confirmOperatorEmailCode(d, operator.id, input.code);
      await audit(d, result.verified ? { action: "EMAIL_VERIFIED", targetType: "operator", targetId: operator.id } : { action: "EMAIL_CODE_FAILED", targetType: "operator", targetId: operator.id, outcome: "denied" });
      return result;
    }),
);

export const turnOffOperatorMfaAction = platformAction(
  { name: "platform.turnOffTwoStep", schema: codeField },
  async ({ operator, db, audit }, input) =>
    db(async (d) => {
      await turnOffOperatorMfa(d, operator.id, input.code);
      await audit(d, { action: "MFA_DISABLED", targetType: "operator", targetId: operator.id });
    }),
);

export const resetOperatorMfaAction = platformAction(
  { name: "platform.resetOperatorTwoStep", role: "platform_admin", schema: z.object({ id: idField }) },
  async ({ operator, db, audit }, input) =>
    db(async (d) => {
      const result = await resetOperatorMfa(d, input.id, operator.id);
      await audit(d, { action: "OPERATOR_MFA_RESET", targetType: "operator", targetId: input.id, details: { email: result.email } });
      return result;
    }),
);

export const resetOperatorPasswordAction = platformAction(
  { name: "platform.resetOperatorPassword", role: "platform_admin", schema: z.object({ id: idField }) },
  async ({ operator, db, audit }, input) => {
    if (input.id === operator.id) throw new AppError("Use 'Change password' for your own account.");
    return db(async (d) => {
      const result = await resetOperatorPassword(d, input.id);
      await audit(d, { action: "OPERATOR_PASSWORD_RESET", targetType: "operator", targetId: input.id });
      return result;
    });
  },
);
