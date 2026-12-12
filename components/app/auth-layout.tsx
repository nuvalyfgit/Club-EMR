// Shared frame for sign-in and password screens (club, admin and console).
import { ShieldCheck } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { BrandLogo } from "./brand";
import type { Accent } from "./app-shell";

export function AuthLayout({
  accent,
  badge,
  heading,
  subheading,
  footnote,
  title,
  description,
  children,
}: {
  accent: Accent;
  badge: string;
  heading: React.ReactNode;
  subheading: string;
  footnote?: React.ReactNode;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div data-accent={accent} className="accent-page relative flex min-h-screen items-center justify-center overflow-hidden p-4">
      <div className="relative grid w-full max-w-6xl items-center gap-8 lg:grid-cols-12">
        <div className="hidden flex-col justify-between p-10 lg:col-span-7 lg:flex lg:min-h-[600px]">
          <div>
            <div>
              <BrandLogo className="h-14" preload />
              <p className="mt-3 pl-1 text-sm text-zinc-500 dark:text-zinc-400">{BRAND.name} · {BRAND.tagline}</p>
            </div>

            <div className="mt-20 max-w-lg">
              <p className="mb-4 inline-flex items-center gap-2 text-sm text-zinc-500 dark:text-zinc-400">
                <ShieldCheck className="h-4 w-4 text-(--accent-text)" aria-hidden />
                {badge}
              </p>
              <h2 className="text-4xl font-semibold leading-tight tracking-tight text-zinc-900 dark:text-white">{heading}</h2>
              <p className="mt-4 max-w-md text-base text-zinc-600 dark:text-zinc-400">{subheading}</p>
            </div>
          </div>
          {footnote && <div className="text-sm text-zinc-500 dark:text-zinc-400">{footnote}</div>}
        </div>

        <div className="flex justify-center lg:col-span-5">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-7 shadow-sm sm:p-9 dark:border-zinc-800 dark:bg-zinc-900">
            <div className="mb-8 space-y-2 text-center">
              <div className="mb-6 flex justify-center lg:hidden">
                <BrandLogo className="h-10" />
              </div>
              <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-white">{title}</h1>
              {description && <p className="text-sm text-zinc-600 dark:text-zinc-400">{description}</p>}
            </div>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

export function Notice({ tone = "warning", children }: { tone?: "warning" | "info"; children: React.ReactNode }) {
  const styles =
    tone === "warning"
      ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
      : "border-(--accent-soft-border) bg-(--accent-soft) text-(--accent-text)";
  return <div className={`mb-6 rounded-xl border px-4 py-3 text-sm ${styles}`}>{children}</div>;
}
