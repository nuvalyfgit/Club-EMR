// Shared nutrition report pages: public, opened from a secure link.
export default function ReportLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-accent="clinic" className="accent-page min-h-screen px-4 py-6 sm:py-12">
      <div className="mx-auto w-full max-w-3xl">{children}</div>
    </div>
  );
}
