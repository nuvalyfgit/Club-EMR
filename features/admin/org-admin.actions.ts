"use server";

// Admin panel actions across clubs: club details, adding a club, staff,
// packages, and settings (organisation defaults and bulk club values).
// Every multi-club write runs in one transaction: all clubs change or none.
import { z } from "zod";
import { inArray, eq, and } from "drizzle-orm";
import { adminAction } from "@/lib/auth/actions";
import { assertAdminPermission, assertClubs as assertClubAccess, type AdminContext } from "@/lib/auth/admin-session";
import { ownerOnlyRuleKeys } from "@/lib/access/admin-permissions";
import { RULES as RULE_DEFS } from "@/lib/club-rules/registry";
import { withProvisioner, type Tx } from "@/lib/db";
import { clinics, membershipPlans, subscriptions } from "@/lib/db/schema";
import { adjustVisits, changePackageStart, endFreeze, extendPackage, freezePackage } from "@/features/billing/subscriptions.service";
import { cancelPackage, cancellationQuote, refundPayment, voidInvoice, writeOffBalance } from "@/features/billing/billing.service";
import { clubScope } from "@/features/club/club-context";
import { anonymiseMember, CONSENT_PURPOSES, purgeRejectedRequests, withdrawConsent } from "@/features/members/privacy.service";
import { checkLogoDataUrl } from "@/features/settings/logo";
import { updateClubLogo } from "@/features/settings/settings.service";
import { toMinor } from "@/lib/money";
import { formatDate } from "@/lib/format";
import { activeRanges, retireRange, upsertRange } from "@/features/nutrition/nutrition.service";
import { MEASUREMENT_KEYS, MEASUREMENTS, type MeasurementKey } from "@/features/nutrition/nutrition-rules";
import { AppError } from "@/lib/errors";
import { supportSentence } from "@/features/platform/support-contact";
import { RULES, resolveRules, type RuleKey } from "@/lib/club-rules/registry";
import { ruleChangeDetails, ruleChanges, ruleWarnings } from "./rule-history";
import { SYSTEM_ROLE_KEYS } from "@/lib/access/roles";
import {
  clinicCodeField, emailField, idField, optionalEmail, optionalPhone, optionalText, requiredText, stringList, timezoneField,
} from "@/lib/validation";
import { createClub, STARTER_PACKAGES } from "@/features/clubs/club-setup.service";
import { changeClubLifecycle } from "./club-lifecycle.service";
import { resetStaffMfa } from "@/features/auth/mfa.service";
import { createStaff, reissuePassword, setStaffStatus, updateStaff } from "@/features/staff/staff.service";
import {
  applyChange, checkChange, clubRuleOverrides, deactivateClubPackage, orgRuleDefaults, problemsFor, regenerateQr,
  saveClubOverrides, saveOrgDefaults, templateClubs, updateClubDetails, updateTemplateFields, upsertClubPackage,
} from "./org-admin.service";

/**
 * The admin's own clubs, refusing a suspended club (AD-18): it can be seen in
 * the Admin panel but not changed until it is active again.
 */
function assertClubs(admin: AdminContext, ids: readonly string[]) {
  const clubs = assertClubAccess(admin, ids);
  const suspended = clubs.find((c) => c.status !== "active");
  if (suspended?.suspendedBy === "organization") throw new AppError(`${suspended.name} is suspended. Restore it on its club page first.`);
  if (suspended) throw new AppError(`${suspended.name} is suspended by NuvaLyf, so it can't be changed. ${supportSentence()}`);
  return clubs;
}

// ---------------------------------------------------------------------------
// Clubs
// ---------------------------------------------------------------------------

const clubDetailsSchema = z.object({
  clubId: idField,
  name: requiredText(200, "Club name"),
  displayName: requiredText(200, "Name on receipts"),
  addressLine: optionalText(300),
  city: optionalText(100),
  phone: optionalPhone,
  email: optionalEmail,
  timezone: timezoneField,
  openingHours: optionalText(200),
  letterheadText: optionalText(500),
  footerText: optionalText(500),
  contactName: optionalText(200),
  contactEmail: optionalEmail,
  contactPhone: optionalPhone,
});

export const updateClubAction = adminAction({ name: "admin.clubs.update", schema: clubDetailsSchema }, async ({ admin, db, clubAudit }, input) => {
  assertAdminPermission(admin, "settings");
  assertClubs(admin, [input.clubId]);
  const { clubId, ...fields } = input;
  await db(async (tx, enterClub) => {
    await enterClub(clubId);
    await updateClubDetails(tx, clubId, fields, admin.id);
    await clubAudit(tx, clubId, { action: "CLUB_DETAILS_UPDATED", targetType: "club", targetId: clubId, details: { name: fields.name } });
  });
});

export const regenerateQrAction = adminAction({ name: "admin.clubs.regenerate_qr", schema: z.object({ clubId: idField }) }, async ({ admin, db, clubAudit }, input) => {
  assertAdminPermission(admin, "settings");
  assertClubs(admin, [input.clubId]);
  await db(async (tx, enterClub) => {
    await enterClub(input.clubId);
    await regenerateQr(tx, input.clubId);
    await clubAudit(tx, input.clubId, { action: "CLUB_QR_REGENERATED", targetType: "club", targetId: input.clubId, severity: "warning" });
  });
});

const newClubSchema = z.object({
  name: requiredText(200, "Club name"),
  code: clinicCodeField,
  timezone: timezoneField,
  city: optionalText(100),
  addressLine: optionalText(300),
  contactName: optionalText(200),
  contactEmail: optionalEmail,
  contactPhone: optionalPhone,
});

export const addClubAction = adminAction({ name: "admin.clubs.create", ownerOnly: true, schema: newClubSchema }, async ({ admin, db, audit }, input) => {
  const created = await withProvisioner(async (tx) => {
    // The provisioner sees every organisation: filter explicitly.
    const existing = await tx.select({ id: clinics.id, status: clinics.status }).from(clinics).where(eq(clinics.organizationId, admin.organizationId));
    // A deleted (closed) club no longer counts against the plan.
    if (admin.maxClubs !== null && existing.filter((c) => c.status !== "closed").length >= admin.maxClubs) {
      throw new AppError(`Your plan allows ${admin.maxClubs} club${admin.maxClubs === 1 ? "" : "s"}. Contact NuvaLyf to add more.`);
    }
    // Starter packages share template keys with the organisation's existing clubs.
    const templates = new Map<string, string>();
    if (existing.length > 0) {
      const plans = await tx
        .select({ name: membershipPlans.name, templateKey: membershipPlans.templateKey })
        .from(membershipPlans)
        .where(and(inArray(membershipPlans.clinicId, existing.map((c) => c.id)), inArray(membershipPlans.name, STARTER_PACKAGES.map((p) => p.name))));
      for (const p of plans) if (p.templateKey && !templates.has(p.name)) templates.set(p.name, p.templateKey);
    }
    return createClub(tx, { organizationId: admin.organizationId, ...input, createdBy: admin.id, packageTemplates: templates });
  });
  await db(async (tx) => {
    await audit(tx, { action: "CLUB_CREATED", targetType: "club", targetId: created.clinicId, details: { code: input.code, name: input.name } });
  });
  return { clubId: created.clinicId };
});

// Suspend, restore and delete a club (AD-14). Owners only, like adding one.
const lifecycleReason = requiredText(500, "Reason");

export const suspendClubAction = adminAction(
  { name: "admin.clubs.suspend", ownerOnly: true, schema: z.object({ clubId: idField, reason: lifecycleReason }) },
  async ({ admin, db, audit }, input) => {
    assertClubAccess(admin, [input.clubId]);
    const club = await withProvisioner((tx) => changeClubLifecycle(tx, { organizationId: admin.organizationId, clinicId: input.clubId, adminId: admin.id, change: { to: "suspend", reason: input.reason } }));
    await db((tx) => audit(tx, { action: "CLUB_SUSPENDED", targetType: "club", targetId: club.id, details: { code: club.code, name: club.name, reason: input.reason } }));
    return { ok: true };
  },
);

export const restoreClubAction = adminAction(
  { name: "admin.clubs.restore", ownerOnly: true, schema: z.object({ clubId: idField }) },
  async ({ admin, db, audit }, input) => {
    assertClubAccess(admin, [input.clubId]);
    const club = await withProvisioner((tx) => changeClubLifecycle(tx, { organizationId: admin.organizationId, clinicId: input.clubId, adminId: admin.id, change: { to: "restore" } }));
    await db((tx) => audit(tx, { action: "CLUB_RESTORED", targetType: "club", targetId: club.id, details: { code: club.code, name: club.name } }));
    return { ok: true };
  },
);

export const deleteClubAction = adminAction(
  { name: "admin.clubs.delete", ownerOnly: true, schema: z.object({ clubId: idField, reason: lifecycleReason, confirmCode: requiredText(40, "Club code") }) },
  async ({ admin, db, audit }, input) => {
    assertClubAccess(admin, [input.clubId]);
    const club = await withProvisioner((tx) =>
      changeClubLifecycle(tx, { organizationId: admin.organizationId, clinicId: input.clubId, adminId: admin.id, change: { to: "close", reason: input.reason, confirmCode: input.confirmCode } }),
    );
    await db((tx) => audit(tx, { action: "CLUB_DELETED", targetType: "club", targetId: club.id, details: { code: club.code, name: club.name, reason: input.reason, previousStatus: club.previousStatus } }));
    return { ok: true };
  },
);

// ---------------------------------------------------------------------------
// Staff (in one club)
// ---------------------------------------------------------------------------

const staffSchema = z.object({
  clubId: idField,
  firstName: requiredText(100, "First name"),
  lastName: requiredText(100, "Last name"),
  email: emailField,
  phone: optionalPhone,
  title: optionalText(100),
  roleKeys: stringList.refine((v) => v.length > 0, "Choose at least one role"),
});

function checkRoles(keys: string[]) {
  if (keys.some((k) => !(SYSTEM_ROLE_KEYS as string[]).includes(k))) throw new AppError("Unknown role.");
}

// Club logins are standalone, so a person who works at several clubs gets one
// account per club, each with its own first password. All are created in one
// transaction: if any club refuses (the email is already used there), none is.
const createStaffSchema = staffSchema.omit({ clubId: true }).extend({
  clubIds: stringList.pipe(z.array(idField).min(1, "Choose at least one club").max(100)),
});

export const createStaffAction = adminAction({ name: "admin.staff.create", schema: createStaffSchema }, async ({ admin, db, clubAudit }, input) => {
  assertAdminPermission(admin, "staff");
  const { clubIds: raw, ...fields } = input;
  const clubIds = [...new Set(raw)];
  assertClubs(admin, clubIds);
  checkRoles(fields.roleKeys);
  return db(async (tx, enterClub) => {
    const accounts: { clubId: string; oneTimePassword: string }[] = [];
    for (const clubId of clubIds) {
      await enterClub(clubId);
      const [club] = await tx.select({ name: clinics.name }).from(clinics).where(eq(clinics.id, clubId)).limit(1);
      const created = await createStaff(tx, clubId, fields, admin.id).catch((error: unknown) => {
        if (error instanceof AppError && clubIds.length > 1) throw new AppError(`${club?.name ?? "One club"}: ${error.message} Nothing was created.`);
        throw error;
      });
      await clubAudit(tx, clubId, { action: "STAFF_CREATED", targetType: "user", targetId: created.id, details: { roles: fields.roleKeys } });
      accounts.push({ clubId, oneTimePassword: created.oneTimePassword });
    }
    return { email: fields.email, accounts };
  });
});

export const updateStaffAction = adminAction({ name: "admin.staff.update", schema: staffSchema.extend({ userId: idField }) }, async ({ admin, db, clubAudit }, input) => {
  assertAdminPermission(admin, "staff");
  assertClubs(admin, [input.clubId]);
  checkRoles(input.roleKeys);
  const { clubId, userId, ...fields } = input;
  await db(async (tx, enterClub) => {
    await enterClub(clubId);
    const { rolesChanged } = await updateStaff(tx, clubId, userId, fields);
    await clubAudit(tx, clubId, { action: rolesChanged ? "STAFF_ROLES_CHANGED" : "STAFF_UPDATED", targetType: "user", targetId: userId, details: { roles: fields.roleKeys }, severity: rolesChanged ? "warning" : "info" });
  });
});

export const setStaffStatusAction = adminAction(
  { name: "admin.staff.status", schema: z.object({ clubId: idField, userId: idField, status: z.enum(["active", "disabled"]) }) },
  async ({ admin, db, clubAudit }, input) => {
    assertAdminPermission(admin, "staff");
    assertClubs(admin, [input.clubId]);
    await db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      await setStaffStatus(tx, input.userId, input.status);
      await clubAudit(tx, input.clubId, { action: input.status === "active" ? "STAFF_ENABLED" : "STAFF_DISABLED", targetType: "user", targetId: input.userId, severity: "warning" });
    });
  },
);

export const reissueStaffPasswordAction = adminAction({ name: "admin.staff.reissue_password", schema: z.object({ clubId: idField, userId: idField }) }, async ({ admin, db, clubAudit }, input) => {
  assertAdminPermission(admin, "staff");
  assertClubs(admin, [input.clubId]);
  return db(async (tx, enterClub) => {
    await enterClub(input.clubId);
    const result = await reissuePassword(tx, input.userId);
    await clubAudit(tx, input.clubId, { action: "STAFF_PASSWORD_REISSUED", targetType: "user", targetId: input.userId, severity: "warning" });
    return result;
  });
});

// ---------------------------------------------------------------------------
// Packages
// ---------------------------------------------------------------------------

const money = z.string().trim().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter an amount like 1500 or 1500.50");
const int = (min: number, max: number, label: string) => z.coerce.number({ message: `${label} must be a number` }).int(`${label} must be a whole number`).min(min, `${label}: at least ${min}`).max(max, `${label}: at most ${max}`);

const packageSchema = z
  .object({
    templateKey: z.uuid().optional(),
    name: requiredText(120, "Name"),
    description: optionalText(500),
    paidVisits: int(0, 1000, "Paid visits"),
    freeVisits: int(0, 1000, "Free visits"),
    validityDays: int(1, 3660, "Valid for"),
    assessmentsIncluded: int(0, 100, "Assessments"),
    sortOrder: int(0, 1000, "Order"),
    clubs: z.array(z.object({ clubId: idField, offered: z.boolean(), price: z.string(), isActive: z.boolean() })).min(1).max(200),
    /** Clubs that also sell this package but are not in the form: "apply" the name, visits and validity there too, or "keep" theirs. */
    otherClubs: z.enum(["apply", "keep"]).optional(),
  })
  .refine((v) => v.paidVisits + v.freeVisits >= 1, { message: "A package needs at least one visit", path: ["paidVisits"] });

export const savePackageAction = adminAction({ name: "admin.packages.save", schema: packageSchema }, async ({ admin, db, clubAudit }, input) => {
  assertAdminPermission(admin, "packages");
  assertClubs(admin, input.clubs.map((c) => c.clubId));
  const priceErrors: Record<string, string> = {};
  for (const c of input.clubs) if (c.offered && !money.safeParse(c.price).success) priceErrors[`price.${c.clubId}`] = "Enter a price";
  if (Object.keys(priceErrors).length > 0) throw new AppError("Enter a price for every club that offers the package.", priceErrors);
  if (!input.templateKey && !input.clubs.some((c) => c.offered)) throw new AppError("Choose at least one club to offer the package.");

  const templateKey = input.templateKey ?? crypto.randomUUID();
  const { clubs, templateKey: _ignored, otherClubs, ...fields } = input;
  void _ignored;
  await db(async (tx, enterClub) => {
    // The same package sold at clubs not in the form (AD-1): never changed silently.
    const inForm = new Set(clubs.map((c) => c.clubId));
    const elsewhere = input.templateKey ? (await templateClubs(tx, enterClub, admin.clubs, templateKey)).filter((c) => !inForm.has(c.id)) : [];
    if (elsewhere.length > 0 && !otherClubs) {
      throw new AppError(`This package is also sold at ${elsewhere.map((c) => c.name).join(", ")}. Choose whether the changes apply there too.`, { otherClubs: "Choose one" });
    }
    if (otherClubs === "apply") {
      for (const c of elsewhere) {
        await enterClub(c.id);
        await updateTemplateFields(tx, templateKey, fields);
        await clubAudit(tx, c.id, { action: "PACKAGE_UPDATED", targetType: "package", targetId: templateKey, details: { name: fields.name, priceKept: true } });
      }
    }
    for (const c of clubs) {
      await enterClub(c.clubId);
      if (c.offered) {
        const outcome = await upsertClubPackage(tx, c.clubId, templateKey, { ...fields, price: c.price.trim(), isActive: c.isActive });
        await clubAudit(tx, c.clubId, { action: outcome.kind === "created" ? "PACKAGE_CREATED" : "PACKAGE_UPDATED", targetType: "package", targetId: templateKey, details: { name: fields.name, price: c.price, previousPrice: outcome.previousPrice, active: c.isActive } });
      } else if (input.templateKey) {
        await deactivateClubPackage(tx, templateKey);
      }
    }
  });
  return { templateKey };
});

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const changeSchema = z.object({
  set: z.record(z.string(), z.unknown()).default({}),
  reset: z.array(z.string()).max(200).default([]),
});

function labels(keys: string[]): string[] {
  return keys.map((k) => (k in RULES ? RULES[k as RuleKey].label : k));
}

/** Organisation defaults: apply to every club that has no value of its own. */
export const saveOrgRulesAction = adminAction({ name: "admin.settings.org", ownerOnly: true, schema: changeSchema }, async ({ admin, db, audit }, input) => {
  const change = checkChange(input);
  return db(async (tx, enterClub) => {
    const current = await orgRuleDefaults(tx);
    const next = applyChange(current, change);
    // Every club must still have a consistent set of values.
    const problems = new Set<string>();
    for (const club of admin.clubs) {
      await enterClub(club.id);
      for (const p of problemsFor(next, await clubRuleOverrides(tx))) problems.add(`${club.name}: ${p}`);
    }
    if (problems.size > 0) throw new AppError([...problems].slice(0, 5).join(" "));
    await saveOrgDefaults(tx, admin.organizationId, next, admin.id);
    const changes = ruleChanges(current, next);
    await audit(tx, { action: "ORG_RULES_UPDATED", targetType: "organization", targetId: admin.organizationId, details: { changed: labels(Object.keys(change.set)), reset: labels(change.reset), ...ruleChangeDetails(changes) } });
    return { warnings: ruleWarnings(resolveRules(next, {}), resolveRules(current, {})) };
  });
});

/** Bulk: the same change to every chosen club, all or nothing. */
export const saveClubRulesAction = adminAction(
  { name: "admin.settings.clubs", schema: changeSchema.extend({ clubIds: z.array(idField).min(1).max(200) }) },
  async ({ admin, db, clubAudit }, input) => {
    assertAdminPermission(admin, "settings");
    const clubs = assertClubs(admin, input.clubIds);
    const change = checkChange(input);
    const ownerOnly = ownerOnlyRuleKeys([...Object.keys(change.set), ...change.reset]);
    if (ownerOnly.length > 0 && !admin.isOwner) {
      throw new AppError(`Only the organisation owner can change ${ownerOnly.map((k) => (k in RULE_DEFS ? RULE_DEFS[k as RuleKey].label : k)).join(", ")}.`);
    }
    return db(async (tx, enterClub) => {
      const org = await orgRuleDefaults(tx);
      const problems: string[] = [];
      const writes: { clubId: string; name: string; before: ReturnType<typeof applyChange>; next: ReturnType<typeof applyChange> }[] = [];
      for (const club of clubs) {
        await enterClub(club.id);
        const before = await clubRuleOverrides(tx);
        const next = applyChange(before, change);
        for (const p of problemsFor(org, next)) problems.push(`${club.name}: ${p}`);
        writes.push({ clubId: club.id, name: club.name, before, next });
      }
      if (problems.length > 0) throw new AppError(`Nothing was saved. ${problems.slice(0, 5).join(" ")}`);
      const warnings = new Set<string>();
      for (const w of writes) {
        await enterClub(w.clubId);
        await saveClubOverrides(tx, w.clubId, w.next, admin.id);
        await clubAudit(tx, w.clubId, { action: "CLUB_RULES_UPDATED", targetType: "club", targetId: w.clubId, details: { changed: labels(Object.keys(change.set)), reset: labels(change.reset), bulk: clubs.length > 1, ...ruleChangeDetails(ruleChanges(w.before, w.next)) } });
        for (const warning of ruleWarnings(resolveRules(org, w.next), resolveRules(org, w.before))) warnings.add(clubs.length > 1 ? `${w.name}: ${warning}` : warning);
      }
      return { clubs: clubs.length, warnings: [...warnings].slice(0, 8) };
    });
  },
);

export const resetStaffMfaAction = adminAction({ name: "admin.staff.reset_mfa", schema: z.object({ clubId: idField, userId: idField }) }, async ({ admin, db, clubAudit }, input) => {
  assertAdminPermission(admin, "staff");
  assertClubs(admin, [input.clubId]);
  await db(async (tx, enterClub) => {
    await enterClub(input.clubId);
    await resetStaffMfa(tx, input.userId, admin.id);
    await clubAudit(tx, input.clubId, { action: "STAFF_MFA_RESET", targetType: "user", targetId: input.userId, severity: "warning" });
  });
});

// ---------------------------------------------------------------------------
// Members and finance (one club per action)
// ---------------------------------------------------------------------------

export const adjustVisitsAction = adminAction(
  {
    name: "admin.members.adjust_visits",
    schema: z.object({
      clubId: idField,
      subscriptionId: idField,
      delta: z.coerce.number({ message: "Enter a number" }).int("Whole visits only").min(-100, "At most 100 at a time").max(100, "At most 100 at a time").refine((n) => n !== 0, "Enter a number other than 0"),
      reason: requiredText(300, "Reason"),
    }),
  },
  async ({ admin, db, clubAudit }, input) => {
    assertAdminPermission(admin, "packages");
    assertClubs(admin, [input.clubId]);
    await db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      const result = await adjustVisits(tx, input.subscriptionId, input.delta, input.reason, admin.id);
      const [sub] = await tx.select({ memberId: subscriptions.memberId }).from(subscriptions).where(eq(subscriptions.id, input.subscriptionId)).limit(1);
      await clubAudit(tx, input.clubId, { action: "VISITS_ADJUSTED", targetType: "subscription", targetId: input.subscriptionId, memberId: sub?.memberId, severity: "warning", details: { ...result, delta: input.delta, reason: input.reason } });
    });
  },
);

export const adminVoidInvoiceAction = adminAction(
  { name: "admin.finance.void", schema: z.object({ clubId: idField, invoiceId: idField, reason: requiredText(300, "Reason") }) },
  async ({ admin, db, clubAudit }, input) => {
    assertAdminPermission(admin, "finance");
    assertClubs(admin, [input.clubId]);
    await db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      const invoice = await voidInvoice(tx, { invoiceId: input.invoiceId, reason: input.reason, actor: { type: "admin", id: admin.id } });
      await clubAudit(tx, input.clubId, { action: "INVOICE_VOIDED", targetType: "invoice", targetId: invoice.id, memberId: invoice.memberId, severity: "warning", details: { number: invoice.number, total: invoice.total, reason: input.reason } });
    });
  },
);

export const adminRefundAction = adminAction(
  {
    name: "admin.finance.refund",
    schema: z.object({
      clubId: idField,
      invoiceId: idField,
      amount: z.string({ message: "Enter an amount" }).trim().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter an amount like 120 or 120.50"),
      method: z.enum(["cash", "upi", "card", "bank_transfer", "other"]),
      reason: requiredText(300, "Reason"),
      afterwards: z.enum(["close", "owed"]).default("close"),
    }),
  },
  async ({ admin, db, clubAudit }, input) => {
    assertAdminPermission(admin, "finance");
    assertClubs(admin, [input.clubId]);
    await db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      const { rules } = await clubScope(tx, input.clubId);
      assertRefundWithinLimit(admin, input.amount, rules["billing.refundOwnerAbove"]);
      const invoice = await refundPayment(tx, { invoiceId: input.invoiceId, amount: input.amount, method: input.method, reason: input.reason, actor: { type: "admin", id: admin.id }, writeOff: input.afterwards === "close" });
      await clubAudit(tx, input.clubId, { action: "REFUND_RECORDED", targetType: "invoice", targetId: invoice.id, memberId: invoice.memberId, severity: "warning", details: { number: invoice.number, amount: input.amount, method: input.method, reason: input.reason, afterwards: input.afterwards } });
    });
  },
);

// ---------------------------------------------------------------------------
// Nutrition reference ranges (bulk across clubs)
// ---------------------------------------------------------------------------

const decimal = z
  .union([z.literal(""), z.string().trim().regex(/^\d{1,5}(\.\d{1,2})?$/, "Enter a number like 18.5")])
  .optional()
  .transform((v) => (v ? v : null));

const rangeSchema = z
  .object({
    clubIds: z.array(idField).min(1).max(200),
    measurement: z.enum(MEASUREMENT_KEYS as [MeasurementKey, ...MeasurementKey[]]),
    sex: z.enum(["any", "male", "female"]),
    ageMin: z.coerce.number().int().min(0, "0 or more").max(150),
    ageMax: z.coerce.number().int().min(0).max(150, "150 or less"),
    low: decimal,
    high: decimal,
    veryHigh: decimal,
    source: optionalText(200),
  })
  .refine((v) => v.ageMin <= v.ageMax, { message: "Must be at least the lowest age", path: ["ageMax"] })
  .refine((v) => v.low !== null || v.high !== null, { message: "Enter at least one boundary", path: ["low"] })
  .refine((v) => v.low === null || v.high === null || Number(v.low) <= Number(v.high), { message: "Must be at least the low boundary", path: ["high"] })
  .refine((v) => v.high === null || v.veryHigh === null || Number(v.high) <= Number(v.veryHigh), { message: "Must be at least the high boundary", path: ["veryHigh"] });

export const saveRangeAction = adminAction({ name: "admin.nutrition.range_save", module: "nutrition", schema: rangeSchema }, async ({ admin, db, clubAudit }, input) => {
  assertAdminPermission(admin, "settings");
  const clubs = assertClubs(admin, input.clubIds);
  const { clubIds: _c, ...range } = input;
  void _c;
  await db(async (tx, enterClub) => {
    for (const club of clubs) {
      await enterClub(club.id);
      await upsertRange(tx, club.id, { ...range, unit: MEASUREMENTS[range.measurement].unit }, admin.id);
      await clubAudit(tx, club.id, { action: "NUTRITION_RANGE_SAVED", targetType: "nutrition_range", details: { measurement: range.measurement, sex: range.sex, ages: `${range.ageMin}-${range.ageMax}`, low: range.low, high: range.high, veryHigh: range.veryHigh, bulk: clubs.length > 1 } });
    }
  });
  return { clubs: clubs.length };
});

export const retireRangeBandAction = adminAction(
  { name: "admin.nutrition.range_retire", module: "nutrition", schema: z.object({ clubIds: z.array(idField).min(1).max(200), measurement: z.string().max(40), sex: z.enum(["any", "male", "female"]), ageMin: z.coerce.number().int(), ageMax: z.coerce.number().int() }) },
  async ({ admin, db, clubAudit }, input) => {
    assertAdminPermission(admin, "settings");
    const clubs = assertClubs(admin, input.clubIds);
    await db(async (tx, enterClub) => {
      for (const club of clubs) {
        await enterClub(club.id);
        const match = (await activeRanges(tx)).find((r) => r.measurement === input.measurement && r.sex === input.sex && r.ageMin === input.ageMin && r.ageMax === input.ageMax);
        if (!match) continue;
        await retireRange(tx, match.id);
        await clubAudit(tx, club.id, { action: "NUTRITION_RANGE_RETIRED", targetType: "nutrition_range", targetId: match.id, details: { measurement: input.measurement, sex: input.sex, ages: `${input.ageMin}-${input.ageMax}` } });
      }
    });
  },
);

// ---------------------------------------------------------------------------
// Owner limit on refunds (club rule billing.refundOwnerAbove; 0 = no limit)
// ---------------------------------------------------------------------------

function assertRefundWithinLimit(admin: { isOwner: boolean }, amount: string, limit: number) {
  if (admin.isOwner || limit <= 0) return;
  if (toMinor(amount) > Math.round(limit * 100)) {
    throw new AppError(`Refunds above ${limit} need the organisation owner.`, { amount: `At most ${limit} without the owner` });
  }
}

// ---------------------------------------------------------------------------
// A member's package (head office): hold, extend, move start, cancel
// ---------------------------------------------------------------------------

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");
const subRef = { clubId: idField, subscriptionId: idField };

async function subscriptionMember(tx: Tx, subscriptionId: string) {
  const [sub] = await tx.select({ memberId: subscriptions.memberId }).from(subscriptions).where(eq(subscriptions.id, subscriptionId)).limit(1);
  return sub?.memberId;
}

export const adminFreezePackageAction = adminAction(
  { name: "admin.members.freeze", schema: z.object({ ...subRef, from: isoDate, until: isoDate, reason: requiredText(300, "Reason") }) },
  async ({ admin, db, clubAudit }, input) => {
    assertAdminPermission(admin, "packages");
    assertClubs(admin, [input.clubId]);
    return db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      const { today } = await clubScope(tx, input.clubId);
      const result = await freezePackage(tx, { subscriptionId: input.subscriptionId, from: input.from, until: input.until, today });
      await clubAudit(tx, input.clubId, { action: "PACKAGE_FROZEN", targetType: "subscription", targetId: input.subscriptionId, memberId: await subscriptionMember(tx, input.subscriptionId), severity: "warning", details: { ...result, from: input.from, until: input.until, reason: input.reason } });
      return result;
    });
  },
);

export const adminEndFreezeAction = adminAction(
  { name: "admin.members.end_freeze", schema: z.object(subRef) },
  async ({ admin, db, clubAudit }, input) => {
    assertAdminPermission(admin, "packages");
    assertClubs(admin, [input.clubId]);
    return db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      const { today } = await clubScope(tx, input.clubId);
      const result = await endFreeze(tx, { subscriptionId: input.subscriptionId, today });
      await clubAudit(tx, input.clubId, { action: "PACKAGE_FREEZE_ENDED", targetType: "subscription", targetId: input.subscriptionId, memberId: await subscriptionMember(tx, input.subscriptionId), details: result });
      return result;
    });
  },
);

export const adminExtendPackageAction = adminAction(
  {
    name: "admin.members.extend",
    schema: z.object({ ...subRef, days: z.coerce.number({ message: "Enter a number of days" }).int("Whole days only").min(1, "At least 1 day").max(180, "At most 180 days"), reason: requiredText(300, "Reason") }),
  },
  async ({ admin, db, clubAudit }, input) => {
    assertAdminPermission(admin, "packages");
    assertClubs(admin, [input.clubId]);
    return db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      const { today } = await clubScope(tx, input.clubId);
      const result = await extendPackage(tx, { subscriptionId: input.subscriptionId, days: input.days, today });
      await clubAudit(tx, input.clubId, { action: "PACKAGE_EXTENDED", targetType: "subscription", targetId: input.subscriptionId, memberId: await subscriptionMember(tx, input.subscriptionId), severity: "warning", details: { ...result, days: input.days, reason: input.reason } });
      return result;
    });
  },
);

export const adminChangeStartAction = adminAction(
  { name: "admin.members.change_start", schema: z.object({ ...subRef, startsOn: isoDate, reason: requiredText(300, "Reason") }) },
  async ({ admin, db, clubAudit }, input) => {
    assertAdminPermission(admin, "packages");
    assertClubs(admin, [input.clubId]);
    return db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      const { today, rules } = await clubScope(tx, input.clubId);
      const result = await changePackageStart(tx, { subscriptionId: input.subscriptionId, startsOn: input.startsOn, today, rules });
      if (!result.ok) {
        const r = result.refusal;
        const message =
          r.reason === "too_far" ? `Choose a start date up to ${formatDate(r.latest, "UTC")}.`
          : r.reason === "ended" ? `Starting then, this package would have ended on ${formatDate(r.endsOn, "UTC")}. Choose a later date.`
          : `This member already has a package from ${formatDate(r.other.startsOn, "UTC")} to ${formatDate(r.other.endsOn, "UTC")}. Choose a date after it.`;
        throw new AppError(message, { startsOn: message });
      }
      await clubAudit(tx, input.clubId, { action: "PACKAGE_START_CHANGED", targetType: "subscription", targetId: input.subscriptionId, memberId: await subscriptionMember(tx, input.subscriptionId), severity: "warning", details: { before: result.before, startsOn: result.startsOn, endsOn: result.endsOn, reason: input.reason } });
      return { startsOn: result.startsOn, endsOn: result.endsOn };
    });
  },
);

const money2 = z.string().trim().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter an amount like 120 or 120.50");

export const adminCancelPackageAction = adminAction(
  {
    name: "admin.members.cancel_package",
    schema: z.object({
      ...subRef,
      reason: requiredText(300, "Reason"),
      refundAmount: z.union([z.literal(""), money2]).optional(),
      refundMethod: z.enum(["cash", "upi", "card", "bank_transfer", "other"]).optional(),
    }),
  },
  async ({ admin, db, clubAudit }, input) => {
    assertAdminPermission(admin, "packages");
    assertClubs(admin, [input.clubId]);
    const refund = input.refundAmount && toMinor(input.refundAmount) > 0 ? { amount: input.refundAmount, method: input.refundMethod ?? "cash" } : undefined;
    if (refund) assertAdminPermission(admin, "finance");
    return db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      if (refund) {
        const { rules } = await clubScope(tx, input.clubId);
        assertRefundWithinLimit(admin, refund.amount, rules["billing.refundOwnerAbove"]);
      }
      const result = await cancelPackage(tx, { subscriptionId: input.subscriptionId, reason: input.reason, refund, actor: { type: "admin", id: admin.id } });
      await clubAudit(tx, input.clubId, {
        action: "PACKAGE_CANCELLED",
        targetType: "subscription",
        targetId: input.subscriptionId,
        memberId: result.sub.memberId,
        severity: "warning",
        details: { reason: input.reason, remainingVisits: result.remainingVisits, refunded: result.refunded, writtenOff: result.writtenOff, invoice: result.invoice?.number ?? null },
      });
      return { refunded: result.refunded, writtenOff: result.writtenOff, remainingVisits: result.remainingVisits };
    });
  },
);

/** Pro-rata suggestion shown in the cancel dialog before anything changes. */
export const adminCancellationQuoteAction = adminAction(
  { name: "admin.members.cancel_quote", allowReadOnly: true, schema: z.object(subRef) },
  async ({ admin, db }, input) => {
    assertAdminPermission(admin, "packages");
    assertClubs(admin, [input.clubId]);
    return db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      return cancellationQuote(tx, input.subscriptionId);
    });
  },
);

export const adminWriteOffAction = adminAction(
  { name: "admin.finance.write_off", schema: z.object({ clubId: idField, invoiceId: idField, reason: requiredText(300, "Reason") }) },
  async ({ admin, db, clubAudit }, input) => {
    assertAdminPermission(admin, "finance");
    assertClubs(admin, [input.clubId]);
    return db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      const { invoice, amount } = await writeOffBalance(tx, { invoiceId: input.invoiceId, reason: input.reason });
      await clubAudit(tx, input.clubId, { action: "INVOICE_WRITTEN_OFF", targetType: "invoice", targetId: invoice.id, memberId: invoice.memberId, severity: "warning", details: { number: invoice.number, amount, reason: input.reason } });
      return { amount };
    });
  },
);

// ---------------------------------------------------------------------------
// Member privacy (India DPDP Act)
// ---------------------------------------------------------------------------

export const adminAnonymiseMemberAction = adminAction(
  { name: "admin.members.anonymise", ownerOnly: true, schema: z.object({ clubId: idField, memberId: idField, confirm: z.literal("ERASE", { message: "Type ERASE to confirm" }) }) },
  async ({ admin, db, clubAudit }, input) => {
    assertClubs(admin, [input.clubId]);
    return db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      const result = await anonymiseMember(tx, { memberId: input.memberId, actorId: admin.id });
      await clubAudit(tx, input.clubId, { action: "MEMBER_ANONYMISED", targetType: "member", targetId: input.memberId, memberId: input.memberId, severity: "critical", details: result });
      return result;
    });
  },
);

export const adminWithdrawConsentAction = adminAction(
  { name: "admin.members.withdraw_consent", schema: z.object({ clubId: idField, memberId: idField, purpose: z.enum(CONSENT_PURPOSES) }) },
  async ({ admin, db, clubAudit }, input) => {
    assertAdminPermission(admin, "settings");
    assertClubs(admin, [input.clubId]);
    return db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      const result = await withdrawConsent(tx, { memberId: input.memberId, purpose: input.purpose, recordedBy: admin.id });
      await clubAudit(tx, input.clubId, { action: "CONSENT_WITHDRAWN", targetType: "member", targetId: input.memberId, memberId: input.memberId, severity: "warning", details: { purpose: input.purpose, revokedLinks: result.revokedLinks } });
      return { revokedLinks: result.revokedLinks };
    });
  },
);

/** Deletes rejected registration requests older than each club's rule. */
export const purgeRejectedRequestsAction = adminAction(
  { name: "admin.privacy.purge_rejected", schema: z.object({ clubIds: z.array(idField).min(1).max(200) }) },
  async ({ admin, db, clubAudit }, input) => {
    assertAdminPermission(admin, "settings");
    const clubs = assertClubs(admin, input.clubIds);
    return db(async (tx, enterClub) => {
      let total = 0;
      for (const club of clubs) {
        await enterClub(club.id);
        const { rules } = await clubScope(tx, club.id);
        const days = rules["registration.purgeRejectedDays"];
        const n = await purgeRejectedRequests(tx, { days });
        if (n > 0) await clubAudit(tx, club.id, { action: "REJECTED_REQUESTS_PURGED", targetType: "registration_request", details: { count: n, olderThanDays: days } });
        total += n;
      }
      return { deleted: total };
    });
  },
);

// ---------------------------------------------------------------------------
// Club logo
// ---------------------------------------------------------------------------

export const updateClubLogoAction = adminAction(
  { name: "admin.clubs.logo", schema: z.object({ clubId: idField, logo: z.string().max(400_000, "The image is too large.").optional() }) },
  async ({ admin, db, clubAudit }, input) => {
    assertAdminPermission(admin, "settings");
    assertClubs(admin, [input.clubId]);
    let dataUrl: string | null = null;
    if (input.logo) {
      const checked = checkLogoDataUrl(input.logo);
      if (!checked.ok) throw new AppError(checked.error, { logo: checked.error });
      dataUrl = checked.dataUrl;
    }
    await db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      await updateClubLogo(tx, input.clubId, dataUrl, admin.id);
      await clubAudit(tx, input.clubId, { action: dataUrl ? "CLUB_LOGO_UPDATED" : "CLUB_LOGO_REMOVED", targetType: "club", targetId: input.clubId });
    });
  },
);
