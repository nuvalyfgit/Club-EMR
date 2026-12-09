import "server-only";

// Club-level reads used by every club feature: the club's effective rules,
// its identity, and per-club number sequences. Run inside a transaction
// scoped to the club (withClinic, or withOrg + enterClub).
import { eq, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { clinicCounters, clinicSettings, clinics, clubRules, orgSettings } from "@/lib/db/schema";
import { resolveRules, type RuleValues } from "@/lib/club-rules/registry";
import { AppError } from "@/lib/errors";
import { todayInTimeZone } from "@/lib/time";

export type ClubInfo = {
  id: string;
  organizationId: string;
  name: string;
  code: string;
  status: string;
  qrToken: string;
  displayName: string;
  addressLine: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  timezone: string;
  openingHours: string | null;
  letterheadText: string | null;
  footerText: string | null;
  currency: string;
};

export async function getClub(tx: Tx, clinicId: string): Promise<ClubInfo> {
  const [row] = await tx
    .select({
      id: clinics.id,
      organizationId: clinics.organizationId,
      name: clinics.name,
      code: clinics.code,
      status: clinics.status,
      qrToken: clinics.qrToken,
      displayName: clinicSettings.displayName,
      addressLine: clinicSettings.addressLine,
      city: clinicSettings.city,
      phone: clinicSettings.phone,
      email: clinicSettings.email,
      timezone: clinicSettings.timezone,
      openingHours: clinicSettings.openingHours,
      letterheadText: clinicSettings.letterheadText,
      footerText: clinicSettings.footerText,
      currency: clinicSettings.currency,
    })
    .from(clinics)
    .innerJoin(clinicSettings, eq(clinicSettings.clinicId, clinics.id))
    .where(eq(clinics.id, clinicId))
    .limit(1);
  if (!row) throw new AppError("Club not found.");
  return row;
}

/** The check-in code seed (decrypted). */
export async function getCheckinSecret(tx: Tx, clinicId: string): Promise<string> {
  const [row] = await tx.select({ secret: clinicSettings.checkinSecret }).from(clinicSettings).where(eq(clinicSettings.clinicId, clinicId)).limit(1);
  if (!row) throw new AppError("Club settings are missing.");
  return row.secret;
}

/** Raw stored overrides: the organisation's defaults and the club's own values. */
export async function getRuleLayers(tx: Tx, clinicId: string): Promise<{ org: Record<string, unknown>; club: Record<string, unknown> }> {
  const [club] = await tx.select({ rules: clubRules.rules }).from(clubRules).where(eq(clubRules.clinicId, clinicId)).limit(1);
  const [org] = await tx.select({ rules: orgSettings.rules }).from(orgSettings).limit(1);
  return { org: org?.rules ?? {}, club: club?.rules ?? {} };
}

/** Effective rules for the club in scope: club ?? organisation ?? default. */
export async function loadRules(tx: Tx, clinicId: string): Promise<RuleValues> {
  const layers = await getRuleLayers(tx, clinicId);
  return resolveRules(layers.org, layers.club);
}

/** Next number in a per-club sequence ("member", "invoice:2026-27"). Atomic under concurrency. */
export async function nextCounter(tx: Tx, clinicId: string, key: string): Promise<number> {
  const [row] = await tx
    .insert(clinicCounters)
    .values({ clinicId, key, value: 1 })
    .onConflictDoUpdate({ target: [clinicCounters.clinicId, clinicCounters.key], set: { value: sql`${clinicCounters.value} + 1` } })
    .returning({ value: clinicCounters.value });
  return row.value;
}

export function clubToday(club: Pick<ClubInfo, "timezone">, now = new Date()): string {
  return todayInTimeZone(club.timezone, now);
}
