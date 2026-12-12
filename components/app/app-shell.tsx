"use client";

// The frame shared by all three panels: sidebar (collapsible on desktop, a
// drawer on mobile) and a top bar. Panels differ only by `accent`.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useTransition } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, KeyRound, Loader2, LogOut, Menu } from "lucide-react";
import { BrandMark } from "./brand";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";
import { ICONS, type IconName } from "./icons";

export type Accent = "clinic" | "admin" | "platform";

export type NavItem = {
  label: string;
  href: string;
  icon: IconName;
  section?: string;
  /** Match only the exact path (for section home links). */
  exact?: boolean;
  /** Something waiting there (e.g. registration requests); shown as a badge. */
  count?: number;
};

type Props = {
  accent: Accent;
  panelLabel: string;
  title: string;
  nav: NavItem[];
  /** subtitle: the person's role ("Club Manager"); email goes in the account menu. */
  user: { name: string; subtitle?: string; email?: string; accountHref?: string };
  signOut: () => Promise<void>;
  headerSlot?: React.ReactNode;
  /** Small icon buttons beside the theme switch (e.g. the new-request bell). */
  headerActions?: React.ReactNode;
  children: React.ReactNode;
};

function matches(pathname: string, item: NavItem) {
  if (item.exact) return pathname === item.href;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

/** The most specific matching entry, so /pharmacy/stock lights "Stock", not "Pharmacy" too. */
function activeHref(pathname: string, nav: NavItem[]) {
  return nav.filter((item) => matches(pathname, item)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
}

function groupBySection(nav: NavItem[]) {
  const groups: { section?: string; items: NavItem[] }[] = [];
  for (const item of nav) {
    const last = groups[groups.length - 1];
    if (last && last.section === item.section) last.items.push(item);
    else groups.push({ section: item.section, items: [item] });
  }
  return groups;
}

function NavLinks({
  nav,
  pathname,
  collapsed = false,
  onNavigate,
}: {
  nav: NavItem[];
  pathname: string;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const current = activeHref(pathname, nav);
  return (
    <div className="space-y-5">
      {groupBySection(nav).map((group, index) => (
        <div key={group.section ?? `group-${index}`} className="space-y-1">
          {group.section && !collapsed && (
            <p className="px-4 pb-1 text-xs font-medium text-zinc-400">{group.section}</p>
          )}
          {group.items.map((item) => {
            const Icon = ICONS[item.icon];
            const active = item.href === current;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                title={collapsed ? (item.count ? `${item.label} (${item.count})` : item.label) : undefined}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group flex items-center gap-3 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors",
                  collapsed && "justify-center px-0",
                  active
                    ? "bg-(--accent-soft) text-(--accent-text) ring-1 ring-(--accent-soft-border)"
                    : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-white",
                )}
              >
                <span className="relative flex-shrink-0">
                  <Icon className="h-[18px] w-[18px]" aria-hidden />
                  {collapsed && item.count ? <span className="absolute -right-1.5 -top-1.5 h-2.5 w-2.5 rounded-full bg-(--accent-solid) ring-2 ring-white dark:ring-zinc-950" aria-hidden /> : null}
                </span>
                {!collapsed && <span className="truncate">{item.label}</span>}
                {!collapsed && item.count ? (
                  <span className="ml-auto rounded-full bg-(--accent-solid) px-2 py-0.5 text-[11px] font-semibold text-white tabular-nums">
                    {item.count > 99 ? "99+" : item.count}
                    <span className="sr-only"> waiting</span>
                  </span>
                ) : null}
              </Link>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function Brand({ panelLabel, title, collapsed = false }: { panelLabel: string; title: string; collapsed?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <BrandMark />
      {!collapsed && (
        <div className="min-w-0">
          <p className="truncate text-base font-semibold tracking-tight text-zinc-900 dark:text-white">{title}</p>
          <p className="truncate text-xs font-medium text-zinc-500 dark:text-zinc-400">{panelLabel}</p>
        </div>
      )}
    </div>
  );
}

/**
 * The person in the top bar: initial, name and role; the menu holds their
 * email, My account and Sign out. Signing out is an everyday action, so it is
 * neutral, not red, and lives here rather than at the foot of the sidebar.
 */
function AccountMenu({ user, signOut }: { user: Props["user"]; signOut: () => Promise<void> }) {
  const [leaving, start] = useTransition();
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-2.5 rounded-xl py-1 pl-1 pr-2 text-left hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--accent-solid) dark:hover:bg-zinc-900"
          aria-label={`Account: ${user.name}`}
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-(--accent-solid) text-sm font-semibold text-white">
            {user.name.trim().charAt(0).toUpperCase() || "?"}
          </span>
          <span className="hidden min-w-0 sm:block">
            <span className="block max-w-44 truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">{user.name}</span>
            {user.subtitle && <span className="block max-w-44 truncate text-xs text-zinc-500">{user.subtitle}</span>}
          </span>
          <ChevronDown className="hidden h-4 w-4 text-zinc-400 sm:block" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 rounded-xl p-1.5">
        <DropdownMenuLabel className="px-3 py-2 font-normal">
          <span className="block truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">{user.name}</span>
          {user.email && <span className="block truncate text-xs text-zinc-500">{user.email}</span>}
          {user.subtitle && !user.email && <span className="block truncate text-xs text-zinc-500">{user.subtitle}</span>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {user.accountHref && (
          <DropdownMenuItem asChild className="rounded-lg px-3 py-2">
            <Link href={user.accountHref}>
              <KeyRound className="h-4 w-4" aria-hidden /> My account
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          className="rounded-lg px-3 py-2"
          disabled={leaving}
          onSelect={(e) => {
            e.preventDefault();
            start(() => signOut());
          }}
        >
          {leaving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <LogOut className="h-4 w-4" aria-hidden />} Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AppShell({ accent, panelLabel, title, nav, user, signOut, headerSlot, headerActions, children }: Props) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div data-accent={accent} className="flex h-screen overflow-hidden bg-background">
      {/* Desktop sidebar */}
      <aside
        className={cn(
          "hidden flex-shrink-0 flex-col border-r border-zinc-200 bg-white/95 transition-[width] duration-200 md:flex dark:border-zinc-800 dark:bg-zinc-950/95",
          collapsed ? "w-20" : "w-68",
        )}
      >
        <div className={cn("flex items-center gap-2 border-b border-zinc-100 px-5 py-5 dark:border-zinc-800", collapsed && "justify-center px-0")}>
          <Brand panelLabel={panelLabel} title={title} collapsed={collapsed} />
        </div>
        <nav className="flex-1 overflow-y-auto p-3" aria-label="Main">
          <NavLinks nav={nav} pathname={pathname} collapsed={collapsed} />
        </nav>
        <div className="border-t border-zinc-100 p-3 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className={cn(
              "flex w-full items-center gap-3 rounded-xl px-4 py-2.5 text-sm text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900",
              collapsed && "justify-center px-0",
            )}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronRight className="h-[18px] w-[18px]" /> : <ChevronLeft className="h-[18px] w-[18px]" />}
            {!collapsed && "Collapse"}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top bar */}
        <header className="flex h-14 flex-shrink-0 items-center gap-3 border-b border-zinc-200 bg-white px-3 md:px-6 dark:border-zinc-800 dark:bg-zinc-950">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <button
                type="button"
                className="rounded-lg p-2 text-zinc-600 hover:bg-zinc-100 md:hidden dark:text-zinc-300 dark:hover:bg-zinc-900"
                aria-label="Open navigation"
              >
                <Menu className="h-5 w-5" />
              </button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 p-0" data-accent={accent}>
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <SheetDescription className="sr-only">Main navigation</SheetDescription>
              <div className="border-b border-zinc-100 px-5 py-5 dark:border-zinc-800">
                <Brand panelLabel={panelLabel} title={title} />
              </div>
              <nav className="p-3" aria-label="Main">
                <NavLinks nav={nav} pathname={pathname} onNavigate={() => setMobileOpen(false)} />
              </nav>
            </SheetContent>
          </Sheet>

          <div className="min-w-0 flex-1">{headerSlot}</div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {headerActions}
            <ThemeToggle />
            <AccountMenu user={user} signOut={signOut} />
          </div>
        </header>

        <main className="flex-1 overflow-auto">{children}</main>
      </div>
    </div>
  );
}
