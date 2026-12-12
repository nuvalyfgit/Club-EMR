// The NuvaLyf logo, from the image files in public/brand. One logo for every
// panel and page; the panels differ only by accent colour, never by logo.
// The files are small PNGs, so they are served as they are (unoptimized):
// no image resizing work on the server.
import Image from "next/image";
import logo from "@/public/brand/nuvalyf-logo.png";
import logoOnDark from "@/public/brand/nuvalyf-logo-on-dark.png";
import mark from "@/public/brand/nuvalyf-mark.png";
import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";

/** Full logo. Size it with a height class, e.g. "h-10"; the width follows. */
export function BrandLogo({ className, preload = false }: { className?: string; preload?: boolean }) {
  const img = "h-full w-auto";
  return (
    <span className={cn("inline-flex h-10", className)}>
      <Image src={logo} alt={BRAND.maker} unoptimized preload={preload} className={cn(img, "dark:hidden")} />
      <Image src={logoOnDark} alt={BRAND.maker} unoptimized preload={preload} className={cn(img, "hidden dark:block")} />
    </span>
  );
}

/** The stethoscope mark on a white tile, for the sidebar and small spaces. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-white p-1.5 shadow-sm dark:border-zinc-700",
        className,
      )}
      aria-hidden
    >
      <Image src={mark} alt="" unoptimized className="h-full w-full object-contain" />
    </div>
  );
}
