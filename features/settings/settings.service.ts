import "server-only";

import { eq } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { clinicSettings } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";

export type ClubIdentityInput = {
  displayName: string;
  addressLine?: string;
  city?: string;
  phone?: string;
  email?: string;
  timezone: string;
  openingHours?: string;
  letterheadText?: string;
  footerText?: string;
};

export async function getClinicSettings(tx: Tx, clinicId: string) {
  const [row] = await tx.select().from(clinicSettings).where(eq(clinicSettings.clinicId, clinicId)).limit(1);
  if (!row) throw new AppError("Club settings are missing.");
  return row;
}

export async function updateClubIdentity(tx: Tx, clinicId: string, input: ClubIdentityInput, actorId: string) {
  await tx
    .update(clinicSettings)
    .set({
      displayName: input.displayName,
      addressLine: input.addressLine ?? null,
      city: input.city ?? null,
      phone: input.phone ?? null,
      email: input.email ?? null,
      timezone: input.timezone,
      openingHours: input.openingHours ?? null,
      letterheadText: input.letterheadText ?? null,
      footerText: input.footerText ?? null,
      updatedBy: actorId,
      updatedAt: new Date(),
    })
    .where(eq(clinicSettings.clinicId, clinicId));
}

/** Club logo (a checked data: URL, see features/settings/logo.ts), or null to remove it. */
export async function updateClubLogo(tx: Tx, clinicId: string, dataUrl: string | null, actorId: string) {
  await tx.update(clinicSettings).set({ logoDataUrl: dataUrl, updatedBy: actorId, updatedAt: new Date() }).where(eq(clinicSettings.clinicId, clinicId));
}
