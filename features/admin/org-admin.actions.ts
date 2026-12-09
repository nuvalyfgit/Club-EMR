"use server";

// Admin panel actions across clubs: club details, adding a club, staff,
// packages, and settings (organisation defaults and bulk club values).
// Every multi-club write runs in one transaction: all clubs change or none.
import { z } from "zod";
import { inArray, eq, and } from "drizzle-orm";
import { adminAction } from "@/lib/auth/actions";
import { assertClubs } from "@/lib/auth/admin-session";
import { withProvisioner } from "@/lib/db";
import { clinics, membershipPlans, subscriptions } from "@/lib/db/schema";
import { adjustVisits } from "@/features/billing/subscriptions.service";
import { refundPayment, voidInvoice } from "@/features/billing/billing.service";
import { activeRanges, retireRange, upsertRange } from "@/features/nutrition/nutrition.service";
import { MEASUREMENT_KEYS, MEASUREMENTS, type MeasurementKey } from "@/features/nutrition/nutrition-rules";
import { AppError } from "@/lib/errors";
import { RULES, type RuleKey } from "@/lib/club-rules/registry";
import { SYSTEM_ROLE_KEYS } from "@/lib/access/roles";
import {
  clinicCodeField, emailField, idField, optionalEmail, optionalPhone, optionalText, requiredText, stringList, timezoneField,
} from "@/lib/validation";
import { createClub, STARTER_PACKAGES } from "@/features/clubs/club-setup.service";
import { resetStaffMfa } from "@/features/auth/mfa.service";
import { createStaff, reissuePassword, setStaffStatus, updateStaff } from "@/features/staff/staff.service";
import {
  applyChange, checkChange, clubRuleOverrides, deactivateClubPackage, orgRuleDefaults, problemsFor, regenerateQr,
  saveClubOverrides, saveOrgDefaults, updateClubDetails, upsertClubPackage,
} from "./org-admin.service";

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
  assertClubs(admin, [input.clubId]);
  const { clubId, ...fields } = input;
  await db(async (tx, enterClub) => {
    await enterClub(clubId);
    await updateClubDetails(tx, clubId, fields, admin.id);
    await clubAudit(tx, clubId, { action: "CLUB_DETAILS_UPDATED", targetType: "club", targetId: clubId, details: { name: fields.name } });
  });
});

export const regenerateQrAction = adminAction({ name: "admin.clubs.regenerate_qr", schema: z.object({ clubId: idField }) }, async ({ admin, db, clubAudit }, input) => {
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
    const existing = await tx.select({ id: clinics.id }).from(clinics).where(eq(clinics.organizationId, admin.organizationId));
    if (admin.maxClubs !== null && existing.length >= admin.maxClubs) {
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
    assertClubs(admin, [input.clubId]);
    await db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      await setStaffStatus(tx, input.userId, input.status);
      await clubAudit(tx, input.clubId, { action: input.status === "active" ? "STAFF_ENABLED" : "STAFF_DISABLED", targetType: "user", targetId: input.userId, severity: "warning" });
    });
  },
);

export const reissueStaffPasswordAction = adminAction({ name: "admin.staff.reissue_password", schema: z.object({ clubId: idField, userId: idField }) }, async ({ admin, db, clubAudit }, input) => {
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
  })
  .refine((v) => v.paidVisits + v.freeVisits >= 1, { message: "A package needs at least one visit", path: ["paidVisits"] });

export const savePackageAction = adminAction({ name: "admin.packages.save", schema: packageSchema }, async ({ admin, db, clubAudit }, input) => {
  assertClubs(admin, input.clubs.map((c) => c.clubId));
  const priceErrors: Record<string, string> = {};
  for (const c of input.clubs) if (c.offered && !money.safeParse(c.price).success) priceErrors[`price.${c.clubId}`] = "Enter a price";
  if (Object.keys(priceErrors).length > 0) throw new AppError("Enter a price for every club that offers the package.", priceErrors);
  if (!input.templateKey && !input.clubs.some((c) => c.offered)) throw new AppError("Choose at least one club to offer the package.");

  const templateKey = input.templateKey ?? crypto.randomUUID();
  const { clubs, templateKey: _ignored, ...fields } = input;
  void _ignored;
  await db(async (tx, enterClub) => {
    for (const c of clubs) {
      await enterClub(c.clubId);
      if (c.offered) {
        const outcome = await upsertClubPackage(tx, c.clubId, templateKey, { ...fields, price: c.price.trim(), isActive: c.isActive });
        await clubAudit(tx, c.clubId, { action: outcome === "created" ? "PACKAGE_CREATED" : "PACKAGE_UPDATED", targetType: "package", targetId: templateKey, details: { name: fields.name, price: c.price, active: c.isActive } });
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
  await db(async (tx, enterClub) => {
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
    await audit(tx, { action: "ORG_RULES_UPDATED", targetType: "organization", targetId: admin.organizationId, details: { changed: labels(Object.keys(change.set)), reset: labels(change.reset) } });
  });
});

/** Bulk: the same change to every chosen club, all or nothing. */
export const saveClubRulesAction = adminAction(
  { name: "admin.settings.clubs", schema: changeSchema.extend({ clubIds: z.array(idField).min(1).max(200) }) },
  async ({ admin, db, clubAudit }, input) => {
    const clubs = assertClubs(admin, input.clubIds);
    const change = checkChange(input);
    await db(async (tx, enterClub) => {
      const org = await orgRuleDefaults(tx);
      const problems: string[] = [];
      const writes: { clubId: string; next: ReturnType<typeof applyChange> }[] = [];
      for (const club of clubs) {
        await enterClub(club.id);
        const next = applyChange(await clubRuleOverrides(tx), change);
        for (const p of problemsFor(org, next)) problems.push(`${club.name}: ${p}`);
        writes.push({ clubId: club.id, next });
      }
      if (problems.length > 0) throw new AppError(`Nothing was saved. ${problems.slice(0, 5).join(" ")}`);
      for (const w of writes) {
        await enterClub(w.clubId);
        await saveClubOverrides(tx, w.clubId, w.next, admin.id);
        await clubAudit(tx, w.clubId, { action: "CLUB_RULES_UPDATED", targetType: "club", targetId: w.clubId, details: { changed: labels(Object.keys(change.set)), reset: labels(change.reset), bulk: clubs.length > 1 } });
      }
    });
    return { clubs: clubs.length };
  },
);

export const resetStaffMfaAction = adminAction({ name: "admin.staff.reset_mfa", schema: z.object({ clubId: idField, userId: idField }) }, async ({ admin, db, clubAudit }, input) => {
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
    }),
  },
  async ({ admin, db, clubAudit }, input) => {
    assertClubs(admin, [input.clubId]);
    await db(async (tx, enterClub) => {
      await enterClub(input.clubId);
      const invoice = await refundPayment(tx, { invoiceId: input.invoiceId, amount: input.amount, method: input.method, reason: input.reason, actor: { type: "admin", id: admin.id } });
      await clubAudit(tx, input.clubId, { action: "REFUND_RECORDED", targetType: "invoice", targetId: invoice.id, memberId: invoice.memberId, severity: "warning", details: { number: invoice.number, amount: input.amount, method: input.method } });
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
