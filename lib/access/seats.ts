// Staff account limits per role ("seats"): how many active accounts a clinic
// may have for each role. A plan sets the defaults (e.g. Basic: 1 doctor,
// 1 nurse, 1 receptionist); the platform can set a clinic's own limit for any
// role when the clinic buys more. Only active accounts count: disabling one
// frees its place. A person with two roles takes a place in each.
//
// No secrets and no database here: shared by both panels and the browser.
import { SYSTEM_ROLES, type SystemRoleKey } from "./roles";

export const SEAT_ROLE_KEYS = Object.keys(SYSTEM_ROLES) as SystemRoleKey[];

/** The most a limit can be set to. */
export const MAX_SEATS = 10_000;

/** Per role: a number, or null for no limit. A role not listed has no limit. */
export type SeatLimits = Partial<Record<string, number | null>>;

export type SeatUsage = {
  key: SystemRoleKey;
  name: string;
  used: number;
  /** null: no limit. */
  limit: number | null;
};

export function roleName(key: string): string {
  return SYSTEM_ROLES[key as SystemRoleKey]?.name ?? key;
}

/** Each role's places in use against its limit, in the usual role order. */
export function seatUsage(limits: SeatLimits, used: Partial<Record<string, number>>): SeatUsage[] {
  return SEAT_ROLE_KEYS.map((key) => ({ key, name: roleName(key), used: used[key] ?? 0, limit: limits[key] ?? null }));
}

export const isFull = (s: Pick<SeatUsage, "used" | "limit">) => s.limit !== null && s.used >= s.limit;
export const isOver = (s: Pick<SeatUsage, "used" | "limit">) => s.limit !== null && s.used > s.limit;

/** "1 of 1", "0 of 3", "4 (no limit)". */
export function seatText(s: Pick<SeatUsage, "used" | "limit">): string {
  return s.limit === null ? `${s.used} (no limit)` : `${s.used} of ${s.limit}`;
}

/**
 * Why `adding` more people cannot take these roles, or null. `used` counts the
 * active accounts already holding each role, without the person being added.
 */
export function seatProblem(limits: SeatLimits, used: Partial<Record<string, number>>, roleKeys: readonly string[]): string | null {
  const full = roleKeys.filter((key) => {
    const limit = limits[key];
    return limit !== undefined && limit !== null && (used[key] ?? 0) + 1 > limit;
  });
  if (full.length === 0) return null;
  const none = full.filter((key) => limits[key] === 0);
  const taken = full.filter((key) => limits[key] !== 0);
  const sentences: string[] = [];
  if (none.length > 0) sentences.push(`Your plan does not include ${none.map(roleName).join(" or ")} accounts.`);
  if (taken.length > 0) {
    const parts = taken.map((key) => `${limits[key]} ${roleName(key)} account${limits[key] === 1 ? "" : "s"}`);
    const verb = taken.length === 1 && limits[taken[0]] === 1 ? "it is" : "they are";
    sentences.push(`Your plan allows ${parts.join(" and ")}, and ${verb} in use. Disable an account that is no longer needed, or contact NuvaLyf to add more.`);
  } else {
    sentences.push("Contact NuvaLyf to add them.");
  }
  return sentences.join(" ");
}

/** Why a role cannot be given to one more person, for a disabled role choice; undefined if it can. */
export function fullReason(s: Pick<SeatUsage, "used" | "limit"> | undefined): string | undefined {
  if (!s || !isFull(s)) return undefined;
  return s.limit === 0 ? "Not included in your plan. Contact NuvaLyf to add it." : `Plan limit reached: ${seatText(s)} in use. Disable an account you no longer need, or contact NuvaLyf to add more.`;
}

/** The limit a clinic works to: its own if the platform set one, otherwise its plan's. */
export function effectiveLimit(planLimit: number | null | undefined, clinicLimit: { maxUsers: number | null } | undefined): number | null {
  if (clinicLimit) return clinicLimit.maxUsers;
  return planLimit ?? null;
}
