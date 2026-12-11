// Default system roles, copied into every club when it is created.
// Each role holds only what its job needs.
import type { ModuleKey } from "./modules";
import type { Permission } from "./permissions";

export type SystemRoleKey = "club_manager" | "reception" | "coach";

type RoleTemplate = {
  name: string;
  description: string;
  /** Page the role lands on after sign-in. */
  home: string;
  /** The home only exists with this module; otherwise the role lands on /dashboard. */
  homeModule?: ModuleKey;
  permissions: Permission[];
};

export const SYSTEM_ROLES: Record<SystemRoleKey, RoleTemplate> = {
  club_manager: {
    name: "Club Manager",
    description: "Runs the club day to day: everything in the club panel.",
    home: "/dashboard",
    permissions: [
      "members:read",
      "members:write",
      "members:body",
      "members:status",
      "members:privacy",
      "registrations:review",
      "attendance:read",
      "attendance:manage",
      "attendance:free_trial",
      "attendance:override",
      "checkin:display",
      "billing:read",
      "billing:manage",
      "billing:discount",
      "billing:void",
      "packages:adjust",
      "nutrition:read",
      "nutrition:write",
      "nutrition:share",
      "reports:read",
      "audit:read",
    ],
  },
  reception: {
    name: "Reception",
    description: "Approves registrations, checks members in and out, sells packages and takes payment.",
    home: "/dashboard",
    permissions: [
      "members:read",
      "members:write",
      "registrations:review",
      "attendance:read",
      "attendance:manage",
      "attendance:free_trial",
      "checkin:display",
      "billing:read",
      "billing:manage",
    ],
  },
  coach: {
    name: "Nutrition Coach",
    description: "Records nutrition assessments and shares reports. No billing.",
    home: "/nutrition",
    homeModule: "nutrition",
    permissions: ["members:read", "members:body", "attendance:read", "nutrition:read", "nutrition:write", "nutrition:share"],
  },
};

export const SYSTEM_ROLE_KEYS = Object.keys(SYSTEM_ROLES) as SystemRoleKey[];

export function isSystemRoleKey(value: string): value is SystemRoleKey {
  return value in SYSTEM_ROLES;
}

/** Landing page for a user holding these roles (first match in priority order). */
export function homeForRoles(roleKeys: readonly string[], modules: ReadonlySet<ModuleKey> = new Set()): string {
  const priority: SystemRoleKey[] = ["club_manager", "reception", "coach"];
  for (const key of priority) {
    if (!roleKeys.includes(key)) continue;
    const role = SYSTEM_ROLES[key];
    return role.homeModule && !modules.has(role.homeModule) ? "/dashboard" : role.home;
  }
  return "/dashboard";
}
