// Public member pages (club QR page): phone-first, no navigation chrome.
export default function MemberLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-accent="clinic" className="accent-page min-h-screen px-4 py-6 sm:py-12">
      <div className="mx-auto w-full max-w-md">{children}</div>
    </div>
  );
}
