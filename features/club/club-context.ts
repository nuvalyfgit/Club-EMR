import "server-only";

// What every club screen and action needs from the club itself, read inside
// the caller's scoped transaction.
import type { Tx } from "@/lib/db";
import type { RuleValues } from "@/lib/club-rules/registry";
import { clubToday, getClub, loadRules, type ClubInfo } from "@/features/clubs/club.service";

export type ClubScope = { club: ClubInfo; rules: RuleValues; today: string };

export async function clubScope(tx: Tx, clinicId: string): Promise<ClubScope> {
  const club = await getClub(tx, clinicId);
  const rules = await loadRules(tx, clinicId);
  return { club, rules, today: clubToday(club) };
}

/** Start and end (exclusive) of a club-local day range, as instants. */
export { dayRange } from "./day-range";
