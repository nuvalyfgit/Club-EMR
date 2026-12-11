// Paging for list screens: "Showing 51–100 of 340" with Previous / Next
// links that keep the page's other query parameters. Server-component friendly.
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { buttonClass } from "./buttons";

/** Rows per page on list screens. */
export const PAGE_SIZE = 50;

/** The page's offset from `?page=` (1-based), never negative. */
export function pageOffset(page: string | undefined, size = PAGE_SIZE): number {
  const n = Number.parseInt(page ?? "1", 10);
  return Number.isFinite(n) && n > 1 ? Math.min(n - 1, 10_000) * size : 0;
}

export function Pager({
  total,
  offset,
  shown,
  basePath,
  params,
  size = PAGE_SIZE,
  noun = "rows",
}: {
  total: number;
  offset: number;
  /** Rows on this page. */
  shown: number;
  basePath: string;
  /** The page's other query parameters, kept on the links (page is replaced). */
  params: Record<string, string | undefined>;
  size?: number;
  noun?: string;
}) {
  if (total === 0) return null;
  const page = Math.floor(offset / size) + 1;
  const href = (p: number) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v && k !== "page") q.set(k, v);
    if (p > 1) q.set("page", String(p));
    const s = q.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  const hasPrev = page > 1;
  const hasNext = offset + shown < total;
  return (
    <nav aria-label="Pages" className="flex flex-col items-center justify-between gap-3 border-t border-zinc-100 px-6 py-4 text-sm sm:flex-row lg:px-8 dark:border-zinc-800">
      <p className="text-zinc-500" aria-live="polite">
        {shown === 0 ? `No ${noun} on this page` : `Showing ${offset + 1}–${offset + shown} of ${total} ${noun}`}
      </p>
      {(hasPrev || hasNext) && (
        <div className="flex gap-2">
          {hasPrev ? (
            <Link href={href(page - 1)} className={buttonClass("secondary", "sm")} rel="prev">
              <ChevronLeft className="h-4 w-4" aria-hidden /> Previous
            </Link>
          ) : (
            <span className={buttonClass("secondary", "sm", "pointer-events-none opacity-40")} aria-disabled="true">
              <ChevronLeft className="h-4 w-4" aria-hidden /> Previous
            </span>
          )}
          {hasNext ? (
            <Link href={href(page + 1)} className={buttonClass("secondary", "sm")} rel="next">
              Next <ChevronRight className="h-4 w-4" aria-hidden />
            </Link>
          ) : (
            <span className={buttonClass("secondary", "sm", "pointer-events-none opacity-40")} aria-disabled="true">
              Next <ChevronRight className="h-4 w-4" aria-hidden />
            </span>
          )}
        </div>
      )}
    </nav>
  );
}
