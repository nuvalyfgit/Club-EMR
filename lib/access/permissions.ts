// Permission catalogue for the club panel. Code checks permissions, never role names.
//
// `module`     - the permission only takes effect if the organisation's plan has that module
// `adjustable` - an Admin may grant/revoke it on a club's roles; non-adjustable
//                permissions are fixed to the system role defaults
import type { ModuleKey } from "./modules";

type PermissionDef = {
  label: string;
  group: string;
  module?: ModuleKey;
  adjustable: boolean;
};

export const PERMISSIONS = {
  // Members
  "members:read": { label: "View members", group: "Members", adjustable: true },
  "members:write": { label: "Add and edit members", group: "Members", adjustable: true },
  "members:body": { label: "Update a member's age, height and weight", group: "Members", adjustable: true },
  "members:status": { label: "Block, deactivate or merge members", group: "Members", adjustable: true },
  "members:privacy": { label: "Erase a member's personal data or download it", group: "Members", adjustable: true },
  "registrations:review": { label: "Approve, reject or return registration requests", group: "Members", adjustable: true },

  // Attendance
  "attendance:read": { label: "View who is in the club and visit history", group: "Attendance", adjustable: true },
  "attendance:manage": { label: "Check members in and out", group: "Attendance", adjustable: true },
  "attendance:free_trial": { label: "Give free trial visits (within the club's limit)", group: "Attendance", adjustable: true },
  "attendance:override": { label: "Undo late check-ins and reverse closed visits", group: "Attendance", adjustable: true },
  "checkin:display": { label: "Show the check-in code screen", group: "Attendance", adjustable: true },

  // Billing
  "billing:read": { label: "View packages, invoices and payments", group: "Billing", adjustable: true },
  "billing:manage": { label: "Sell packages, raise invoices and take payments", group: "Billing", adjustable: true },
  "billing:discount": { label: "Give discounts above the club limit", group: "Billing", adjustable: true },
  "billing:void": { label: "Void invoices and record refunds", group: "Billing", adjustable: true },
  "packages:adjust": { label: "Adjust visits, put on hold, extend, cancel or change packages", group: "Billing", adjustable: true },

  // Nutrition
  "nutrition:read": { label: "View nutrition assessments and reports", group: "Nutrition", module: "nutrition", adjustable: true },
  "nutrition:write": { label: "Record and correct assessments", group: "Nutrition", module: "nutrition", adjustable: true },
  "nutrition:share": { label: "Share nutrition reports with members", group: "Nutrition", module: "nutrition", adjustable: true },

  // Club management
  "reports:read": { label: "View club reports and forecast", group: "Club", module: "reports", adjustable: true },
  "audit:read": { label: "Read the club audit trail", group: "Club", adjustable: false },
} as const satisfies Record<string, PermissionDef>;

export type Permission = keyof typeof PERMISSIONS;

export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as Permission[];

export function isPermission(value: string): value is Permission {
  return value in PERMISSIONS;
}

/**
 * Effective permissions: what the user's roles grant, minus anything whose
 * module the organisation does not have.
 */
export function resolvePermissions(
  granted: Iterable<string>,
  enabledModules: ReadonlySet<ModuleKey>,
): Set<Permission> {
  const result = new Set<Permission>();
  for (const value of granted) {
    if (!isPermission(value)) continue;
    const def: PermissionDef = PERMISSIONS[value];
    if (def.module && !enabledModules.has(def.module)) continue;
    result.add(value);
  }
  return result;
}
