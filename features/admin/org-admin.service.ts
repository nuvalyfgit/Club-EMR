import "server-only";

// Admin panel writes that span clubs: club details, packages shared by
// template, and rule settings (organisation defaults and club values).
import { and, asc, count, eq, ne } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { clinics, clubRules, membershipPlans, members, orgSettings, roles, users } from "@/lib/db/schema";
import { AppError, isUniqueViolation } from "@/lib/errors";
import {
  checkRuleSet, checkRuleValue, cleanOverrides, isRuleKey, resolveRules,
  type RuleKey, type RuleOverrides, type RuleValues,
} from "@/lib/club-rules/registry";
import { newQrToken } from "@/features/clubs/club-setup.service";
import { updateClubIdentity, type ClubIdentityInput } from "@/features/settings/settings.service";

// ---------------------------------------------------------------------------
// Clubs
// ---------------------------------------------------------------------------

/** Counts for the club in scope. */
export async function clubCounts(tx: Tx): Promise<{ members: number; staff: number }> {
  const [m] = await tx.select({ n: count() }).from(members).where(eq(members.status, "active"));
  const [s] = await tx.select({ n: count() }).from(users).where(eq(users.status, "active"));
  return { members: Number(m?.n ?? 0), staff: Number(s?.n ?? 0) };
}

export type ClubDetailsInput = ClubIdentityInput & { name: string; contactName?: string; contactEmail?: string; contactPhone?: string };

/** Club in scope: its name and contacts (platform row) and identity (settings). */
export async function updateClubDetails(tx: Tx, clinicId: string, input: ClubDetailsInput, actorId: string) {
  await tx
    .update(clinics)
    .set({ name: input.name, contactName: input.contactName ?? null, contactEmail: input.contactEmail ?? null, contactPhone: input.contactPhone ?? null, updatedAt: new Date() })
    .where(eq(clinics.id, clinicId));
  await updateClubIdentity(tx, clinicId, input, actorId);
}

/** New QR token: printed posters stop working. */
export async function regenerateQr(tx: Tx, clinicId: string): Promise<string> {
  const token = newQrToken();
  await tx.update(clinics).set({ qrToken: token, updatedAt: new Date() }).where(eq(clinics.id, clinicId));
  return token;
}

export async function clubRoles(tx: Tx): Promise<{ key: string; name: string; description: string | null }[]> {
  return tx.select({ key: roles.key, name: roles.name, description: roles.description }).from(roles).orderBy(asc(roles.name));
}

// ---------------------------------------------------------------------------
// Packages: one template (shared key) across clubs, price and status per club
// ---------------------------------------------------------------------------

export type PackageRow = typeof membershipPlans.$inferSelect;

export async function clubPackages(tx: Tx): Promise<PackageRow[]> {
  return tx.select().from(membershipPlans).orderBy(asc(membershipPlans.sortOrder), asc(membershipPlans.name));
}

export type PackageTemplateInput = {
  name: string;
  description?: string;
  paidVisits: number;
  freeVisits: number;
  validityDays: number;
  assessmentsIncluded: number;
  sortOrder: number;
};

/** Club in scope: creates or updates the club's plan for a template key. */
export async function upsertClubPackage(tx: Tx, clinicId: string, templateKey: string, input: PackageTemplateInput & { price: string; isActive: boolean }) {
  const values = {
    name: input.name,
    description: input.description || null,
    price: input.price,
    paidVisits: input.paidVisits,
    freeVisits: input.freeVisits,
    validityDays: input.validityDays,
    assessmentsIncluded: input.assessmentsIncluded,
    sortOrder: input.sortOrder,
    isActive: input.isActive,
  };
  try {
    const [existing] = await tx.select({ id: membershipPlans.id, price: membershipPlans.price }).from(membershipPlans).where(eq(membershipPlans.templateKey, templateKey)).limit(1);
    if (existing) {
      await tx.update(membershipPlans).set({ ...values, updatedAt: new Date() }).where(eq(membershipPlans.id, existing.id));
      return { kind: "updated" as const, previousPrice: existing.price };
    }
    await tx.insert(membershipPlans).values({ clinicId, templateKey, ...values });
    return { kind: "created" as const, previousPrice: null };
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError(`A different package called "${input.name}" already exists at one of the clubs.`);
    throw error;
  }
}

/** The admin's clubs that have a plan for this template (enters each club in turn). */
export async function templateClubs(tx: Tx, enterClub: (id: string) => Promise<void>, clubs: { id: string; name: string }[], templateKey: string) {
  const out: { id: string; name: string }[] = [];
  for (const club of clubs) {
    await enterClub(club.id);
    const [row] = await tx.select({ id: membershipPlans.id }).from(membershipPlans).where(eq(membershipPlans.templateKey, templateKey)).limit(1);
    if (row) out.push(club);
  }
  return out;
}

/** Club in scope: the template's shared fields (not price or on-sale), for clubs kept out of the form. */
export async function updateTemplateFields(tx: Tx, templateKey: string, input: PackageTemplateInput) {
  await tx
    .update(membershipPlans)
    .set({
      name: input.name,
      description: input.description || null,
      paidVisits: input.paidVisits,
      freeVisits: input.freeVisits,
      validityDays: input.validityDays,
      assessmentsIncluded: input.assessmentsIncluded,
      sortOrder: input.sortOrder,
      updatedAt: new Date(),
    })
    .where(eq(membershipPlans.templateKey, templateKey));
}

/** Club in scope: stop selling the template's plan (sold packages are unaffected). */
export async function deactivateClubPackage(tx: Tx, templateKey: string) {
  await tx.update(membershipPlans).set({ isActive: false, updatedAt: new Date() }).where(eq(membershipPlans.templateKey, templateKey));
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

export async function orgRuleDefaults(tx: Tx): Promise<RuleOverrides> {
  const [row] = await tx.select({ rules: orgSettings.rules }).from(orgSettings).limit(1);
  return cleanOverrides(row?.rules ?? {});
}

/** Club in scope: its own values. */
export async function clubRuleOverrides(tx: Tx): Promise<RuleOverrides> {
  const [row] = await tx.select({ rules: clubRules.rules }).from(clubRules).limit(1);
  return cleanOverrides(row?.rules ?? {});
}

export type RuleChange = { set: Record<string, unknown>; reset: string[] };

/** Validates a change set; returns clean values. Throws with every problem. */
export function checkChange(change: RuleChange): { set: RuleOverrides; reset: RuleKey[] } {
  const set: RuleOverrides = {};
  const fieldErrors: Record<string, string> = {};
  for (const [key, value] of Object.entries(change.set)) {
    if (!isRuleKey(key)) throw new AppError("Unknown setting.");
    const checked = checkRuleValue(key, value);
    if (checked.ok) set[key] = checked.value;
    else fieldErrors[key] = checked.error;
  }
  const reset = change.reset.filter(isRuleKey);
  if (reset.length !== change.reset.length) throw new AppError("Unknown setting.");
  if (Object.keys(fieldErrors).length > 0) throw new AppError("Some values are not valid.", fieldErrors);
  if (Object.keys(set).length === 0 && reset.length === 0) throw new AppError("Nothing to change.");
  return { set, reset };
}

export function applyChange(current: RuleOverrides, change: { set: RuleOverrides; reset: RuleKey[] }): RuleOverrides {
  const next: RuleOverrides = { ...current, ...change.set };
  for (const key of change.reset) delete next[key];
  return next;
}

export function problemsFor(org: RuleOverrides, club: RuleOverrides): string[] {
  return checkRuleSet(resolveRules(org, club) as RuleValues);
}

export async function saveOrgDefaults(tx: Tx, organizationId: string, rules: RuleOverrides, actorId: string) {
  await tx
    .insert(orgSettings)
    .values({ organizationId, rules: rules as Record<string, unknown>, updatedBy: actorId })
    .onConflictDoUpdate({ target: orgSettings.organizationId, set: { rules: rules as Record<string, unknown>, updatedBy: actorId, updatedAt: new Date() } });
}

/** Club in scope. */
export async function saveClubOverrides(tx: Tx, clinicId: string, rules: RuleOverrides, actorId: string) {
  await tx
    .insert(clubRules)
    .values({ clinicId, rules: rules as Record<string, unknown>, updatedBy: actorId })
    .onConflictDoUpdate({ target: clubRules.clinicId, set: { rules: rules as Record<string, unknown>, updatedBy: actorId, updatedAt: new Date() } });
}

/** Number of clubs the organisation has (for the plan limit; deleted clubs don't count). Org scope. */
export async function orgClubCount(tx: Tx, organizationId: string): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(clinics).where(and(eq(clinics.organizationId, organizationId), ne(clinics.status, "closed")));
  return Number(row?.n ?? 0);
}

