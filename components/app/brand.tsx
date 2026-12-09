// The NUVA CLUB wordmark and mark: drawn in code (no image files), coloured
// by the panel's accent so each panel keeps its own look.
import { Leaf } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";

/** Full wordmark. Size it with a text/height class, e.g. "h-10". */
export function BrandLogo({ className }: { className?: string; priority?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-3", className)} aria-label={BRAND.name}>
      <BrandMark className="h-[1em] w-[1em] rounded-[0.28em] text-[2.4rem]" />
      <span className="text-2xl font-bold tracking-[0.18em] text-zinc-900 dark:text-white" aria-hidden>
        NUVA<span className="text-(--accent-solid)"> CLUB</span>
      </span>
    </span>
  );
}

/** The leaf mark on an accent tile, for the sidebar. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <div className={cn("accent-gradient flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl text-white shadow-sm", className)} aria-hidden>
      <Leaf className="h-[55%] w-[55%]" strokeWidth={2.2} />
    </div>
  );
}
