// What a non-owner Admin panel user may change. Every admin can see the
// clubs they have access to; these sets decide what they may change there.
// Owners hold every set. Stored in org.admins.permissions (jsonb string[]).

export const ADMIN_PERMISSIONS = ["finance", "packages", "settings", "staff"] as const;
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

export const ADMIN_PERMISSION_INFO: Record<AdminPermission, { label: string; description: string }> = {
  finance: { label: "Finance", description: "Refunds, voids, write-offs and collecting dues. Large refunds still need the owner (club rule)." },
  packages: { label: "Packages", description: "Package prices and visits, and a member's package: adjust visits, hold, extend, move start, cancel." },
  settings: { label: "Club settings", description: "Club details, logo, rules (except GST), check-in QR code and nutrition ranges." },
  staff: { label: "Staff", description: "Add club staff, change their roles, disable them, issue passwords and reset two-step sign-in." },
};

/** Club rules only an owner may change: tax and invoice numbering. */
export const OWNER_ONLY_RULES: readonly string[] = ["billing.taxEnabled", "billing.taxRate", "billing.taxInclusive", "billing.gstin", "billing.sacCode", "billing.invoicePrefix", "billing.refundOwnerAbove"];

export function isAdminPermission(value: unknown): value is AdminPermission {
  return typeof value === "string" && (ADMIN_PERMISSIONS as readonly string[]).includes(value);
}

/** The sets an admin holds: everything for an owner, else the stored ones that are known. */
export function resolveAdminPermissions(isOwner: boolean, stored: unknown): ReadonlySet<AdminPermission> {
  if (isOwner) return new Set(ADMIN_PERMISSIONS);
  return new Set(Array.isArray(stored) ? stored.filter(isAdminPermission) : []);
}

/** Cleans a submitted list into the stored form (known values, no duplicates, fixed order). */
export function cleanAdminPermissions(values: readonly unknown[]): AdminPermission[] {
  const wanted = new Set(values.filter(isAdminPermission));
  return ADMIN_PERMISSIONS.filter((p) => wanted.has(p));
}

export function hasAdminPermission(ctx: { isOwner: boolean; permissions?: ReadonlySet<AdminPermission> }, permission: AdminPermission): boolean {
  return ctx.isOwner || Boolean(ctx.permissions?.has(permission));
}

/** Rule keys in a change that only an owner may make. */
export function ownerOnlyRuleKeys(keys: readonly string[]): string[] {
  return keys.filter((k) => OWNER_ONLY_RULES.includes(k));
}
