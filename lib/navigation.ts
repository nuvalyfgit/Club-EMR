import "server-only";

// Sidebar entries per panel. An entry shows only if the user holds its
// permission(s) and the plan has its module. Hiding is cosmetic: every page
// and action enforces the same rule on the server.
import type { NavItem } from "@/components/app/app-shell";
import type { ModuleKey } from "@/lib/access/modules";
import type { Permission } from "@/lib/access/permissions";
import type { ClinicContext } from "@/features/auth/clinic-context.service";
import type { AdminContext } from "@/lib/auth/admin-session";

type NavDef = NavItem & {
  /** All required. */
  permission?: Permission | Permission[];
  /** At least one required. */
  anyOf?: Permission[];
  module?: ModuleKey;
};

const CLUB_NAV: NavDef[] = [
  { label: "Dashboard", href: "/dashboard", icon: "gauge", exact: true, anyOf: ["attendance:read", "registrations:review"] },
  { label: "Requests", href: "/requests", icon: "inbox", permission: "registrations:review" },
  { label: "Members", href: "/members", icon: "users", permission: "members:read" },
  { label: "Renewals", href: "/renewals", icon: "alarm", permission: "members:read" },
  { label: "Attendance", href: "/attendance", icon: "door", permission: "attendance:read" },
  { label: "Billing", href: "/billing", icon: "billing", permission: "billing:read" },
  { label: "Nutrition", href: "/nutrition", icon: "apple", permission: "nutrition:read", module: "nutrition" },
  { label: "Reports", href: "/reports", icon: "chart", permission: "reports:read", module: "reports" },
  { section: "Club", label: "Check-in code", href: "/checkin-code", icon: "qr", permission: "checkin:display" },
  { section: "Club", label: "Audit trail", href: "/audit", icon: "shield", permission: "audit:read" },
  { section: "Account", label: "My account", href: "/account", icon: "key" },
];

export function clinicNav(ctx: ClinicContext): NavItem[] {
  return CLUB_NAV.filter((item) => {
    if (item.module && !ctx.modules.has(item.module)) return false;
    const required = item.permission === undefined ? [] : Array.isArray(item.permission) ? item.permission : [item.permission];
    if (!required.every((p) => ctx.permissions.has(p))) return false;
    if (item.anyOf && !item.anyOf.some((p) => ctx.permissions.has(p))) return false;
    return true;
  }).map(({ label, href, icon, section, exact }) => ({ label, href, icon, section, exact }));
}

export function adminNav(ctx: AdminContext): NavItem[] {
  const items: (NavItem & { module?: ModuleKey; ownerOnly?: boolean })[] = [
    // Daily work first, then setup (BP-13).
    { label: "Dashboard", href: "/admin", icon: "gauge", exact: true },
    { label: "Members", href: "/admin/members", icon: "users" },
    { label: "Finance", href: "/admin/finance", icon: "billing" },
    { label: "Reports", href: "/admin/reports", icon: "chart", module: "reports" },
    { section: "Setup", label: "Clubs", href: "/admin/clubs", icon: "building" },
    { section: "Setup", label: "Packages", href: "/admin/packages", icon: "ticket" },
    { section: "Setup", label: "Staff", href: "/admin/staff", icon: "staff" },
    { section: "Setup", label: "Settings", href: "/admin/settings", icon: "sliders" },
    { section: "Setup", label: "Nutrition ranges", href: "/admin/nutrition", icon: "scale", module: "nutrition" },
    { section: "Setup", label: "QR posters", href: "/admin/qr-sheet", icon: "qr" },
    { section: "Organisation", label: "Admin users", href: "/admin/admins", icon: "shield", ownerOnly: true },
    { section: "Organisation", label: "Audit trail", href: "/admin/audit", icon: "history" },
    { section: "Account", label: "My account", href: "/admin/account", icon: "key" },
  ];
  return items
    .filter((i) => (!i.module || ctx.modules.has(i.module)) && (!i.ownerOnly || ctx.isOwner))
    .map(({ label, href, icon, section, exact }) => ({ label, href, icon, section, exact }));
}

export const PLATFORM_NAV: NavItem[] = [
  { label: "Overview", href: "/platform", icon: "gauge", exact: true },
  { label: "Organisations", href: "/platform/organizations", icon: "building" },
  { label: "Plans", href: "/platform/plans", icon: "layers" },
  { label: "Operators", href: "/platform/operators", icon: "staff" },
  { label: "My password", href: "/platform/account/password", icon: "key", section: "Account" },
  { label: "Two-step sign-in", href: "/platform/account/two-step", icon: "key", section: "Account" },
];
