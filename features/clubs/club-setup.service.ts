import "server-only";

// Creates a club with everything it needs to open: its row, settings, the
// check-in secret, the default roles and the three trial packages. Runs on the
// provisioner connection (onboarding in the Super Admin console, "Add club" in
// the Admin panel), inside the caller's transaction.
import { randomBytes } from "crypto";
import type { Tx } from "@/lib/db";
import { clinicSettings, clinics, clubRules, membershipPlans, nutritionReferenceRanges, rolePermissions, roles } from "@/lib/db/schema";
import { DEFAULT_RANGES } from "@/features/nutrition/default-ranges";
import { SYSTEM_ROLES, SYSTEM_ROLE_KEYS } from "@/lib/access/roles";
import { AppError, isUniqueViolation } from "@/lib/errors";

export const CLUB_CODE_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

/** The trial packages from the client's workflow (validity to be confirmed by the client). */
export const STARTER_PACKAGES = [
  { name: "Single visit", price: "250.00", paidVisits: 1, freeVisits: 0, validityDays: 1, assessmentsIncluded: 0, sortOrder: 1 },
  { name: "6-day", price: "1500.00", paidVisits: 6, freeVisits: 0, validityDays: 30, assessmentsIncluded: 1, sortOrder: 2 },
  { name: "10-day", price: "2500.00", paidVisits: 7, freeVisits: 3, validityDays: 45, assessmentsIncluded: 2, sortOrder: 3 },
] as const;

export function newQrToken(): string {
  return randomBytes(18).toString("base64url");
}

export type NewClub = {
  organizationId: string;
  name: string;
  code: string;
  timezone: string;
  city?: string | null;
  addressLine?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  createdBy: string | null;
  /** Package template keys to share across clubs created together. */
  packageTemplates?: Map<string, string>;
};

export async function createClub(tx: Tx, input: NewClub): Promise<{ clinicId: string; qrToken: string }> {
  const code = input.code.trim().toLowerCase();
  if (!CLUB_CODE_PATTERN.test(code)) {
    throw new AppError("Club code: 3–40 lowercase letters, digits or dashes, not starting or ending with a dash.");
  }
  const qrToken = newQrToken();
  let clinicId: string;
  try {
    const [club] = await tx
      .insert(clinics)
      .values({
        organizationId: input.organizationId,
        name: input.name.trim(),
        code,
        qrToken,
        contactName: input.contactName || null,
        contactEmail: input.contactEmail || null,
        contactPhone: input.contactPhone || null,
        createdBy: input.createdBy,
      })
      .returning({ id: clinics.id });
    clinicId = club.id;
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError(`The club code "${code}" is already in use.`);
    throw error;
  }

  await tx.insert(clinicSettings).values({
    clinicId,
    displayName: input.name.trim(),
    timezone: input.timezone,
    city: input.city || null,
    addressLine: input.addressLine || null,
    phone: input.contactPhone || null,
    email: input.contactEmail || null,
    checkinSecret: randomBytes(20).toString("base64url"),
  });
  await tx.insert(clubRules).values({ clinicId, rules: {} });

  for (const key of SYSTEM_ROLE_KEYS) {
    const template = SYSTEM_ROLES[key];
    const [role] = await tx
      .insert(roles)
      .values({ clinicId, key, name: template.name, description: template.description, isSystem: true })
      .returning({ id: roles.id });
    if (template.permissions.length > 0) {
      await tx.insert(rolePermissions).values(template.permissions.map((permission) => ({ clinicId, roleId: role.id, permission })));
    }
  }

  const templates = input.packageTemplates ?? new Map<string, string>();
  for (const pkg of STARTER_PACKAGES) {
    let templateKey = templates.get(pkg.name);
    if (!templateKey) {
      templateKey = crypto.randomUUID();
      templates.set(pkg.name, templateKey);
    }
    await tx.insert(membershipPlans).values({ clinicId, templateKey, ...pkg });
  }

  await tx.insert(nutritionReferenceRanges).values(DEFAULT_RANGES.map((r) => ({ clinicId, ...r })));

  return { clinicId, qrToken };
}
