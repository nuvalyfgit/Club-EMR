// Page layout primitives shared by every panel. Colours come from the
// nearest data-accent ancestor (see globals.css), so these never hard-code
// a panel's palette.
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const WIDTHS = {
  narrow: "max-w-3xl",
  default: "max-w-5xl",
  wide: "max-w-7xl",
} as const;

export function PageShell({
  children,
  width = "wide",
  className,
}: {
  children: React.ReactNode;
  width?: keyof typeof WIDTHS;
  className?: string;
}) {
  return (
    <div className={cn("accent-page min-h-full p-4 sm:p-6 lg:px-10 lg:py-8", className)}>
      <div className={cn("mx-auto space-y-6", WIDTHS[width])}>{children}</div>
    </div>
  );
}

/**
 * The page title. Quiet on purpose: the work on the page is the point, so the
 * title is small and the description is one short line at most. `icon` is
 * kept for callers but not drawn (an icon tile on every page read as a
 * template). `eyebrow` is for context the sidebar does not already show,
 * such as a member ID or a link back to a list.
 */
export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
  leading,
}: {
  /** Something before the title, such as a member's initials. */
  leading?: React.ReactNode;
  icon?: LucideIcon;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  eyebrow?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div className="flex min-w-0 items-center gap-4">
        {leading}
        <div className="min-w-0">
          {eyebrow && <div className="mb-1 text-sm text-zinc-500 dark:text-zinc-400">{eyebrow}</div>}
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-[1.75rem] dark:text-white">{title}</h1>
          {description && <div className="mt-1 max-w-2xl text-sm text-zinc-600 sm:text-[15px] dark:text-zinc-400">{description}</div>}
        </div>
      </div>
      {actions && <div className="flex flex-shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** The main white card surface. */
export function Panel({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
  flush = false,
}: {
  /** No body padding: for tables and lists that run edge to edge. */
  flush?: boolean;
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section
      className={cn(
        "overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-[0_1px_2px_rgb(0_0_0/0.04)]",
        "dark:border-zinc-800 dark:bg-zinc-900",
        className,
      )}
    >
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 px-5 py-4 lg:px-6 dark:border-zinc-800">
          <div className="min-w-0 flex-1">
            {title && <h2 className="text-base font-semibold text-zinc-900 dark:text-white">{title}</h2>}
            {description && <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">{description}</p>}
          </div>
          {actions && <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn(flush ? "py-1" : "p-5 lg:p-6", bodyClassName)}>{children}</div>
    </section>
  );
}

/**
 * A number with its label. `lead` marks the one number a page is about (at
 * the desk: who is inside); it is larger and tinted, the others stay quiet,
 * so the eye knows where to go. `icon` is kept for callers but not drawn.
 */
export function StatCard({
  label,
  value,
  hint,
  lead = false,
}: {
  label: string;
  value: React.ReactNode;
  icon?: LucideIcon;
  hint?: React.ReactNode;
  lead?: boolean;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-2xl border p-3.5 sm:p-5",
        lead
          ? "border-(--accent-soft-border) bg-(--accent-soft)"
          : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900",
      )}
    >
      <p className={cn("text-[13px] leading-snug sm:text-sm", lead ? "font-medium text-(--accent-text)" : "text-zinc-500 dark:text-zinc-400")}>{label}</p>
      <p
        className={cn(
          "mt-1 font-semibold tabular-nums tracking-tight text-zinc-900 dark:text-zinc-50",
          lead ? "text-3xl sm:text-4xl" : "text-2xl sm:text-[1.75rem]",
        )}
      >
        {value}
      </p>
      {hint && <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{hint}</div>}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
      <Icon className="mb-3 h-7 w-7 text-zinc-300 dark:text-zinc-600" strokeWidth={1.5} aria-hidden />
      <p className="text-base font-medium text-zinc-800 dark:text-zinc-200">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-zinc-500">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Two-column label/value list used on detail pages. */
export function DetailList({ items }: { items: { label: string; value: React.ReactNode }[] }) {
  return (
    <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
      {items.map((item) => (
        <div key={item.label}>
          <dt className="text-xs font-medium text-zinc-500">{item.label}</dt>
          <dd className="mt-1 text-sm text-zinc-900 dark:text-zinc-100">{item.value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
