import "server-only";

// Resolves a reception display link (UI-15) to its club. Null for a wrong,
// retired or malformed link, or a club that is not active.
import { eq } from "drizzle-orm";
import { withClinic } from "@/lib/db";
import { clinicSettings } from "@/lib/db/schema";
import { checkinCode, secondsLeft } from "@/lib/checkin-code";
import { displayTokenClub, displayTokenValid } from "@/lib/checkin-display";
import { getCheckinSecret, getClub, loadRules } from "@/features/clubs/club.service";

export async function resolveDisplay(token: string) {
  const clubId = displayTokenClub(token);
  if (!clubId) return null;
  try {
    return await withClinic({ clinicId: clubId }, async (tx) => {
      const secret = await getCheckinSecret(tx, clubId);
      if (!displayTokenValid(token, secret)) return null;
      const club = await getClub(tx, clubId);
      if (club.status !== "active") return null;
      const rules = await loadRules(tx, clubId);
      const [row] = await tx.select({ logo: clinicSettings.logoDataUrl }).from(clinicSettings).where(eq(clinicSettings.clinicId, clubId)).limit(1);
      const logo = row?.logo && /^data:image\/(png|jpeg|webp);base64,/.test(row.logo) ? row.logo : null;
      return { club, logo, secret, window: rules["checkin.codeSeconds"], required: rules["checkin.requireCode"] };
    });
  } catch {
    return null;
  }
}

/** The code state the display shows (same shape as /api/club/checkin-code). */
export function displayState(d: { secret: string; window: number; required: boolean }, now = Date.now()) {
  return { code: checkinCode(d.secret, d.window, now), secondsLeft: secondsLeft(d.window, now), window: d.window, required: d.required };
}
