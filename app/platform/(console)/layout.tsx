import { AppShell, type NavItem } from "@/components/app/app-shell";
import { BRAND } from "@/lib/brand";
import { requireOperator } from "@/lib/auth/platform-session";
import { PLATFORM_NAV } from "@/lib/navigation";
import { operatorSignOutAction } from "@/features/platform/platform.actions";
import { SessionExpiryNotice } from "./SessionExpiryNotice";

const AUDIT_ITEM: NavItem = { label: "Audit trail", href: "/platform/audit", icon: "history" };

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const operator = await requireOperator();
  const base = operator.role === "platform_admin" ? PLATFORM_NAV : PLATFORM_NAV.filter((item) => item.href !== "/platform/operators");
  // The audit trail sits with the work pages, before the Account section.
  const firstAccount = base.findIndex((item) => item.section === "Account");
  const nav = firstAccount === -1 ? [...base, AUDIT_ITEM] : [...base.slice(0, firstAccount), AUDIT_ITEM, ...base.slice(firstAccount)];

  return (
    <AppShell
      accent="platform"
      title={BRAND.name}
      panelLabel="Super Admin"
      nav={nav}
      user={{ name: operator.name, subtitle: operator.role === "platform_admin" ? "Platform Admin" : "Operator", accountHref: "/platform/account/password" }}
      signOut={operatorSignOutAction}
    >
      {children}
      {operator.sessionEndsAt ? <SessionExpiryNotice endsAt={operator.sessionEndsAt} /> : null}
    </AppShell>
  );
}
