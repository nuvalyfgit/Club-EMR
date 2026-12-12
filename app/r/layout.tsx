// Shared nutrition report pages: public, opened from a secure link.
import type { Viewport } from "next";

// The phone's browser bar takes the page's colour instead of plain white.
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafaf7" },
    { media: "(prefers-color-scheme: dark)", color: "#09090b" },
  ],
};

export default function ReportLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-accent="clinic" className="accent-page min-h-screen px-4 pb-8 pt-5 sm:py-12">
      <div className="mx-auto w-full max-w-3xl">{children}</div>
    </div>
  );
}
